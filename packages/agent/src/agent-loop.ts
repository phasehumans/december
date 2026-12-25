import util from 'util'

import {
    isContextOverflowError,
    isNetworkFailure,
    parseContextLimitFromError,
    pickCatalogModel,
    readFailure,
    rememberContextWindow,
    isNonThinkingModel,
    supportsModelThinking,
} from '@december/providers'
import {
    cleanToolImages,
    defaultReasoningLevelFor,
    describeFailure,
    failureCode,
    fitReasoningLevel,
    isModelFailure,
    isToolErrorText,
    isToolOutput,
    normalizeReasoningLevel,
    readReasoningLevels,
    isInvalidToolInput,
    parseToolInput,
    safeParseJson,
    getCleanProviderDisplayName,
} from '@december/shared'
import pRetry, { AbortError, type Options as RetryOptions } from 'p-retry'

import { Agent, TOOL_NOT_RUN_TEXT } from './agent'
import { NoopTracer } from './telemetry/noop-tracer'
import { estimateStoppedUsage, toUsageEvent, type UsageChunk } from './usage-sink'
import { withNetworkWait } from './utils/network-wait'
import { isReadOnlyBashCall } from './utils/read-only-command'
import { trimToolSchema } from './utils/schema-trimmer'
import { toolImagesForModel } from './utils/tool-images'
import { isStopCheckMessage } from './utils/verify-stop-check'

import type { GuardTurn } from './utils/file-guard'
import type {
    AgentEvent,
    AgentMessage,
    AgentStatusEvent,
    FailureSource,
    FailureSurface,
    PickableReasoningLevel,
    ReasoningLevel,
    ToolCall,
    ToolImage,
    ToolResult,
} from '@december/shared'

type ThinkingLevel = ReasoningLevel

/** The tracer records generations; skip building its payload when it is the no-op tracer */
function isTracing(agent: Agent): boolean {
    return Boolean(agent.tracer) && !(agent.tracer instanceof NoopTracer)
}

/** the reasoning levels the provider lists for the model of the session, when it lists any */
function statedReasoningLevels(agent: Agent): PickableReasoningLevel[] | undefined {
    return readReasoningLevels(
        (agent.modelOptions as { reasoningLevels?: unknown } | undefined)?.reasoningLevels
    )
}

/** Applies the per-call limits (model support, thinking turned off) to the turn's level */
function resolveThinkingLevel(agent: Agent, turnLevel: ThinkingLevel): ThinkingLevel {
    if (agent.thinkingLevel === 'off' || turnLevel === 'off') return 'off'
    // the provider's own list of levels wins over the name of the model: the level the
    // user picked goes out as it is, or as the nearest level the model has
    const stated = statedReasoningLevels(agent)
    if (stated) return fitReasoningLevel(stated, turnLevel) ?? 'off'
    const modelName = (agent.modelOptions as any)?.model
    const modelSupportsThinking = modelName ? supportsModelThinking(modelName) : true
    return modelSupportsThinking ? turnLevel : 'off'
}

export function getAdaptiveThinkingLevel(
    messages: AgentMessage[],
    configuredLevel?: string,
    model?: string,
    /** the levels the provider lists for the model, when it lists any */
    levels?: readonly string[] | null
): ThinkingLevel {
    const userMsgs = messages.filter((m) => m.role === 'user' && !m.isUI)
    if (userMsgs.length === 0) return 'off'
    const lastUserMsg = userMsgs[userMsgs.length - 1]
    if (!lastUserMsg || typeof lastUserMsg.content !== 'string') return 'off'

    const text = lastUserMsg.content.trim()
    if (!text) return 'off'

    // Slash commands do not require reasoning
    if (text.startsWith('/')) return 'off'

    // the level the user picked; the old cli speeds read as levels (fast is low, deep
    // is high). no level runs at the default of the model (medium where it has levels)
    return normalizeReasoningLevel(configuredLevel) ?? defaultReasoningLevelFor(model, levels)
}

/** a level that reasons more than the lightest one: the status reads "Thinking..." */
const isThinkingLevel = (level: ThinkingLevel) => level !== 'off' && level !== 'low'

/**
 * The most model turns of one run (ST1-B). A computer step is one click or one screenshot
 * a turn, so a browser task needs many. At the limit the run ends with TurnLimitReached
 */
export const MAX_TURNS_PER_RUN = 400

/** while a tool's input streams, its status is sent again this often (the web's sign of life) */
const TOOL_INPUT_PULSE_MS = 2_000

export function isSimpleConversationalTurn(messages: AgentMessage[]): boolean {
    const userMsgs = messages.filter((m) => m.role === 'user' && !m.isUI)
    if (userMsgs.length === 0) return true
    const lastUserMsg = userMsgs[userMsgs.length - 1]
    if (!lastUserMsg || typeof lastUserMsg.content !== 'string') return true

    const text = lastUserMsg.content.trim()
    if (!text) return true
    if (text.startsWith('/')) return true

    const lower = text.toLowerCase()
    const simpleGreetings = [
        'hi',
        'hello',
        'hey',
        'thanks',
        'thank you',
        'yes',
        'no',
        'ok',
        'okay',
        'bye',
        'who are you',
        'what can you do',
        'ping',
        'status',
        'help',
    ]

    return (
        simpleGreetings.includes(lower) ||
        (text.length < 15 && !text.includes('```') && !text.includes('\n'))
    )
}

/**
 * After a failed turn, hides its user message so the next turn does not answer it
 * again. Only when nothing answered it yet: a thinking block is signed with everything
 * before it, so hiding a message that an answer or tool result follows breaks every
 * later request in the session.
 */
export function hideUnansweredUserMessage(messages: AgentMessage[]): void {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]
        if (!m || m.isUI) continue
        if (m.role === 'assistant' || m.role === 'tool') return
        if (m.role === 'user') {
            m.isUI = true
            return
        }
    }
}

/**
 * A failed turn keeps its prompt, so the same prompt can come a second time (the user sends
 * it again, or presses Retry). The first copy is hidden: the model reads the prompt once.
 */
export function hideRepeatedPrompt(messages: AgentMessage[], content: string): void {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]
        if (!m || m.isUI) continue
        if (m.role === 'user' && m.content === content) m.isUI = true
        return
    }
}

/** the stream timed out, closed early or ended with nothing in it */
const isDroppedStream = (message: string): boolean => {
    const msg = message.toLowerCase()
    return (
        msg.includes('timed out') ||
        msg.includes('etimedout') ||
        msg.includes('connection may have closed') ||
        msg.includes('without returning any content')
    )
}

/**
 * The longest silence while a tool input is written. Some providers send a big value (the
 * content of a file) only when it is whole, so nothing arrives for minutes.
 */
export const TOOL_INPUT_TIMEOUT_MS = 5 * 60_000

/** A model that only says it is alive, and writes nothing, is given up after this long */
export const SILENT_THOUGHT_LIMIT_MS = 10 * 60_000

export function getModelStreamTimeouts(
    modelName?: string,
    thinkingLevel?: string
): { firstTokenTimeoutMs: number; interTokenTimeoutMs: number } {
    if (!modelName) return { firstTokenTimeoutMs: 20000, interTokenTimeoutMs: 15000 }
    const lower = modelName.toLowerCase()
    const isReasoningModel =
        lower.includes('reasoner') ||
        lower.includes('r1') ||
        lower.includes('o1') ||
        lower.includes('o3') ||
        lower.includes('o4') ||
        lower.includes('pro') ||
        lower.includes('opus') ||
        lower.includes('thinking') ||
        (thinkingLevel !== undefined &&
            thinkingLevel !== 'off' &&
            thinkingLevel !== 'fast' &&
            thinkingLevel !== 'low') ||
        // most new models think before they answer: a name no rule knows gets the long wait
        !isNonThinkingModel(modelName)

    // a reasoning model can think for a long time before its first word, and between
    // two summary lines of its thinking
    return isReasoningModel
        ? { firstTokenTimeoutMs: 90000, interTokenTimeoutMs: 60000 }
        : { firstTokenTimeoutMs: 20000, interTokenTimeoutMs: 15000 }
}

export function getModelStreamTimeoutMs(modelName?: string, thinkingLevel?: string): number {
    return getModelStreamTimeouts(modelName, thinkingLevel).firstTokenTimeoutMs
}

class AsyncQueue<T> {
    private queue: T[] = []
    private resolvers: ((value: IteratorResult<T>) => void)[] = []
    private isEnded = false

    push(item: T) {
        if (this.resolvers.length > 0) {
            const resolve = this.resolvers.shift()!
            resolve({ value: item, done: false })
        } else {
            this.queue.push(item)
        }
    }

    end() {
        this.isEnded = true
        while (this.resolvers.length > 0) {
            const resolve = this.resolvers.shift()!
            resolve({ value: undefined, done: true })
        }
    }

    async *[Symbol.asyncIterator]() {
        while (true) {
            if (this.queue.length > 0) {
                yield this.queue.shift()!
            } else if (this.isEnded) {
                break
            } else {
                const result = await new Promise<IteratorResult<T>>((resolve) => {
                    this.resolvers.push(resolve)
                })
                if (result.done) break
                yield result.value
            }
        }
    }
}

function formatError(e: any): string {
    if (!e) return 'Unknown error'
    if (typeof e === 'string') return e
    if (e.originalError) return formatError(e.originalError) // p-retry aborterror

    // First, check if e has a direct message or error message property before looking at cause
    const directMessage = e.error?.error?.message || e.error?.message || e.message
    if (directMessage && typeof directMessage === 'string' && directMessage.trim()) {
        try {
            const parsedMessage = safeParseJson(directMessage)
            if (parsedMessage && typeof parsedMessage === 'object') {
                if (typeof parsedMessage.error?.message === 'string')
                    return parsedMessage.error.message
                if (typeof parsedMessage.message === 'string') return parsedMessage.message
                if (typeof parsedMessage.error === 'string') return parsedMessage.error
            }
        } catch {
            // not json
        }
        return directMessage
    }

    if (e.cause && e.cause !== e) {
        const formattedCause = formatError(e.cause)
        if (
            formattedCause &&
            formattedCause !== 'Unknown error' &&
            formattedCause !== '{}' &&
            formattedCause !== '{\n}' &&
            formattedCause !== '[object Object]'
        ) {
            return formattedCause
        }
    }

    // ensure we capture the raw response data if available (axios/fetch style)
    const rawData = e.response?.data || e.error || e

    try {
        const json = JSON.stringify(rawData, null, 2)
        if (
            json &&
            json !== '{}' &&
            json !== '""' &&
            json !== '{\n  "cause": {}\n}' &&
            json !== '{"cause":{}}'
        )
            return json
    } catch {
        // Fall back to util.inspect
    }

    try {
        const inspected = util.inspect(rawData, { depth: 4 })
        if (
            inspected &&
            inspected !== '{}' &&
            inspected !== '{ cause: {} }' &&
            inspected !== '[object Object]'
        )
            return inspected
    } catch {
        // Fall back to String conversion
    }

    return String(e) || 'Unknown error'
}

export type AgentLoopInput =
    | string
    | {
          content: string
          displayText?: string
          readOnly?: boolean
      }

export interface AgentLoopOptions {
    readOnly?: boolean
    /** fewer turns than MAX_TURNS_PER_RUN for this run (a free plan run) */
    maxTurns?: number
}

export const READ_ONLY_TOOLS = new Set([
    // Only updates the checklist shown to the user, so it needs no snapshot and works in /plan
    'update_plan',
    'read_file',
    'read',
    'ls',
    'list_dir',
    'find_files',
    'grep_search',
    'web_search',
    'web_fetch',
    'browser',
    'ask_question',
    // shows an image file of the sandbox to the model (cloud runs, U1-A)
    'view_image',
])

export async function* runAgentLoop(
    agent: Agent,
    userInput?: AgentLoopInput,
    options?: AgentLoopOptions
): AsyncGenerator<AgentEvent, void, unknown> {
    const eventQueue = new AsyncQueue<AgentEvent>()
    const abortController = new AbortController()
    agent.activeAbortController = abortController
    // subagent and compaction usage goes out with this run's events, so it is charged
    const detachUsage = agent.usage.attach((event) => eventQueue.push(event))

    const isReadOnly = Boolean(
        options?.readOnly ||
        (typeof userInput === 'object' && userInput !== null && userInput.readOnly)
    )

    if (userInput) {
        hideRepeatedPrompt(
            agent.messages,
            typeof userInput === 'string' ? userInput : userInput.content
        )
        agent.repeatGuard.reset()
        if (typeof userInput === 'string') {
            agent.addMessage({ role: 'user', content: userInput })
        } else {
            agent.addMessage({
                role: 'user',
                content: userInput.content,
                displayText: userInput.displayText,
            })
        }
        // Saves are serialized inside the agent, so this one does not need to block the request
        agent.saveContext().catch(() => {
            // Intentionally swallowed: the next save in the turn writes the same messages
        })

        agent.pendingSnapshot = undefined
        if (!isReadOnly && agent.workspaceDir) {
            const workspaceDir = agent.workspaceDir
            const turnIndex = agent.messages.filter((m) => m.role === 'user' && !m.isUI).length
            const promptText = typeof userInput === 'string' ? userInput : userInput.content
            const userMessage = agent.messages[agent.messages.length - 1]
            // The snapshot runs while the model request starts. The model cannot change files
            // before its first tool call, and tools that can change files wait for it.
            agent.pendingSnapshot = (async () => {
                try {
                    const { getSnapshotManager } = await import('@december/tools')
                    await getSnapshotManager(workspaceDir).createSnapshot({
                        turnIndex,
                        sessionId: agent.sessionId,
                        messageId: userMessage?.id,
                        prompt: promptText,
                    })
                } catch {
                    // Intentionally swallowed: snapshot failure should not disrupt agent loop
                }
            })()
        }
    }
    ;(async () => {
        try {
            try {
                agent.tracer?.startSession(agent.sessionId, {
                    workspaceDir: agent.workspaceDir,
                    model: agent.modelOptions?.model,
                    thinkingLevel: agent.thinkingLevel,
                })
            } catch {
                // Intentionally swallowed: Telemetry start session must not disrupt agent loop
            }

            agent.isReadOnlyRun = Boolean(isReadOnly)
            eventQueue.push({ type: 'AgentStart' })
            await runOuterLoop(agent, eventQueue, abortController.signal as any, {
                readOnly: isReadOnly,
                ...(options?.maxTurns ? { maxTurns: options.maxTurns } : {}),
            })

            try {
                if (abortController.signal.aborted) {
                    agent.tracer?.endSession('ABORTED')
                } else {
                    agent.tracer?.endSession('COMPLETED')
                }
            } catch {
                // Intentionally swallowed: Telemetry end session must not disrupt agent loop
            }
            eventQueue.push({ type: 'AgentEnd' })
        } catch (e: any) {
            console.error('Agent Loop Error:', e)
            const errMsg = formatError(e)
            hideUnansweredUserMessage(agent.messages)
            await agent.saveContext().catch(() => {
                // Intentionally swallowed: Context save error fallback on error
            })
            try {
                if (abortController.signal.aborted) {
                    agent.tracer?.endSession('ABORTED')
                } else {
                    agent.tracer?.endSession('FAILED', errMsg)
                }
            } catch {
                // Intentionally swallowed: Telemetry end session must not disrupt agent loop
            }
            eventQueue.push({ type: 'AgentError', error: errMsg })
            eventQueue.push({ type: 'AgentEnd' })
        } finally {
            agent.activeAbortController = undefined
            agent.stepPhase = 'idle'
            agent.stepAbortController = undefined
            // The turn ends after its snapshot is recorded, so /rewind always sees it
            await agent.pendingSnapshot
            detachUsage()
            if (agent.tracer) {
                // Detached non-blocking flush in background to ensure zero stream termination latency
                agent.tracer.flush().catch(() => {
                    // Intentionally swallowed: Detached telemetry flush error fallback
                })
            }
            eventQueue.end()
        }
    })()

    yield* eventQueue
}

async function runOuterLoop(
    agent: Agent,
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean; maxTurns?: number }
) {
    while (!signal.aborted) {
        // run inner loop for turns
        const innerEnd = await runInnerLoop(agent, eventQueue, signal, options)

        // a run at its turn limit ends here: queued messages wait for the next run
        if (signal.aborted || innerEnd === 'turn_limit' || innerEnd === 'stopped') break

        // A prompt steered while the model gave its last answer runs in this turn (#621).
        // The inner loop drains it, so the steering mode and SteerInjected apply.
        if (innerEnd === 'finished' && agent.steeringQueue.length > 0) {
            continue
        }

        // follow up queue
        if (agent.followUpQueue.length > 0) {
            const msgs = agent.followUpQueue.drain()
            for (const msg of msgs) {
                agent.addMessage(msg)
            }
            continue // loop again with new messages
        }

        break
    }
}

async function runInnerLoop(
    agent: Agent,
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean; maxTurns?: number }
): Promise<'turn_limit' | 'finished' | 'stopped' | undefined> {
    const maxTurns = Math.min(options?.maxTurns ?? MAX_TURNS_PER_RUN, MAX_TURNS_PER_RUN)
    let isDone = false
    // true when the model ended the turn with an answer, not an error, a stop hook or the step limit
    let modelFinished = false
    let turnCount = 0
    // a failed model call ends the turn as an error, not at the turn limit
    let failed = false
    // R1-A (chat sync review): the silent-end message goes once per stretch of work. A
    // second silent end right after it stays silent (no loop), but once the agent works
    // again (a nudge sent it back to the plan), its next silent end is asked again
    let askedForReply = false
    // One thinking level for every model call of this user turn: a level change between
    // calls in the tool loop invalidates the provider's prompt cache
    const turnThinkingLevel = getAdaptiveThinkingLevel(
        agent.messages,
        agent.thinkingLevel,
        (agent.modelOptions as { model?: string } | undefined)?.model,
        statedReasoningLevels(agent)
    )

    while (!isDone && turnCount < maxTurns && !signal.aborted) {
        // the host can end the run before a model call (the cost limit of the terminal)
        if (agent.hooks?.beforeModelCall) {
            const before = (await agent.hooks.beforeModelCall()) as { stop?: boolean } | undefined
            if (before?.stop) {
                // a prompt that got no answer must not be answered by the next run
                hideUnansweredUserMessage(agent.messages)
                await agent.saveContext()
                return 'stopped'
            }
            if (signal.aborted) break
        }
        turnCount++

        try {
            agent.tracer?.startTurn(turnCount)
        } catch {
            // Intentionally swallowed: Telemetry start turn must not disrupt agent loop
        }

        // handle steering messages
        if (agent.hooks?.getSteeringMessages) {
            const steeringMessages = await agent.hooks.getSteeringMessages()
            for (const msg of steeringMessages) {
                agent.steer(msg)
            }
        }
        if (agent.steeringQueue.length > 0) {
            const msgs = agent.steeringQueue.drain()
            for (const msg of msgs) {
                agent.addMessage(msg)
                if (msg.source === 'user') {
                    eventQueue.push({
                        type: 'SteerInjected',
                        content: msg.displayText ?? msg.content,
                    })
                }
            }
        }

        const effectiveThinkingLevel = resolveThinkingLevel(agent, turnThinkingLevel)
        const initialStatus = isThinkingLevel(effectiveThinkingLevel) ? 'Thinking...' : 'Working...'

        eventQueue.push({ type: 'TurnStart', initialStatus })

        // stream assistant response. #622: send now stops this step's answer, not the turn
        const stepController = new AbortController()
        agent.stepAbortController = stepController
        agent.stepPhase = 'model'
        const {
            assistantMessage,
            toolCalls,
            thinking,
            thoughtSignature,
            providerBlocks,
            error,
            stepInterrupted,
        } = await streamAssistantResponse(agent, eventQueue, signal, turnCount, {
            ...options,
            turnThinkingLevel,
            stepSignal: stepController.signal,
        })
        agent.stepPhase = 'idle'
        agent.stepAbortController = undefined

        if (error || signal.aborted) {
            failed = Boolean(error)
            break
        }

        if (stepInterrupted) {
            // the next step adds the steered prompts and answers them, in this turn
            eventQueue.push({ type: 'TurnEnd' })
            continue
        }

        if (toolCalls.length === 0) {
            const isSilent = assistantMessage.trim().length === 0
            // an answer with no text and no thinking is not kept: a provider refuses an
            // empty assistant message in the history
            if (!isSilent || thinking) {
                agent.addMessage({
                    role: 'assistant',
                    content: assistantMessage,
                    thinking,
                    thoughtSignature,
                    ...(providerBlocks ? { providerBlocks } : {}),
                })
            }
            isDone = true
            modelFinished = true
            const silentEndMessage = agent.hooks?.silentEndMessage
            // a first answer that only thought is a silent end too
            const workedBefore = turnCount > 1 || Boolean(thinking)
            if (silentEndMessage && isSilent && workedBefore && !askedForReply) {
                // the turn used tools and ends with no words: one more answer, for the user
                askedForReply = true
                agent.addMessage({ role: 'user', content: silentEndMessage })
                isDone = false
                modelFinished = false
            } else if (agent.hooks?.beforeStop && !signal.aborted) {
                const stopRes = (await agent.hooks.beforeStop()) as
                    | { continue?: boolean; message?: string }
                    | undefined
                if (stopRes?.continue && stopRes.message) {
                    agent.addMessage({ role: 'user', content: stopRes.message })
                    isDone = false
                    modelFinished = false
                }
            }
        } else {
            agent.addMessage({
                role: 'assistant',
                content: assistantMessage,
                thinking,
                thoughtSignature,
                toolCalls: toolCalls,
                ...(providerBlocks ? { providerBlocks } : {}),
            })

            // the agent works again: its next silent end gets the ask again (R1-A)
            askedForReply = false
            // execute tools. #622: send now does not stop them
            agent.stepPhase = 'tools'
            try {
                await executeToolCalls(agent, toolCalls, eventQueue, signal, options)
            } finally {
                agent.stepPhase = 'idle'
            }
            eventQueue.push({ type: 'AgentStatus', message: 'Working...' })
        }

        await agent.saveContext()
        eventQueue.push({ type: 'TurnEnd' })

        try {
            agent.tracer?.endTurn(turnCount)
        } catch {
            // Intentionally swallowed: Telemetry end turn must not disrupt agent loop
        }

        if (agent.hooks?.prepareNextTurn) {
            const nextTurn = (await agent.hooks.prepareNextTurn()) as any
            if (nextTurn?.modelOptions)
                agent.modelOptions = { ...agent.modelOptions, ...nextTurn.modelOptions }
            if (nextTurn?.systemPrompt) agent.systemPrompt = nextTurn.systemPrompt
        }

        if (agent.hooks?.shouldStopAfterTurn) {
            const shouldStop = await agent.hooks.shouldStopAfterTurn()
            if (shouldStop) {
                isDone = true
                modelFinished = false
            }
        }
    }

    // ST1-B: the turns ran out before the task was done. Not a normal finish: the event
    // lets the caller offer Continue (a new run) instead of treating the work as done
    if (!isDone && !failed && !signal.aborted && turnCount >= maxTurns) {
        eventQueue.push({ type: 'TurnLimitReached', limit: maxTurns })
        return 'turn_limit'
    }
    return modelFinished && !signal.aborted ? 'finished' : undefined
}

/**
 * S4-A (chat sync review): the file a tool call names, read from its input while the model
 * still writes it, or null until the whole path is there
 */
export function partialToolTarget(input: string): string | null {
    const match = /"(?:file_path|filePath|path|file|TargetFile)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(
        input
    )
    if (!match?.[1]) return null
    try {
        return JSON.parse(`"${match[1]}"`) as string
    } catch {
        // a path with a broken escape is not shown; the status stays without it
        return null
    }
}

/** the status while the model writes a tool call: "Writing... src/app.tsx" once the file is known */
function toolInputStatus(toolName: string, target: string | null): string {
    const status = getToolStatusMessage(toolName)
    return target && status !== 'Working...' ? `${status} ${target}` : status
}

/** the same fact as data: the terminal shows the file name and how many lines are written */
export function toolInputProgress(
    toolName: string,
    target: string | null,
    input: string
): NonNullable<AgentStatusEvent['toolInput']> {
    const writesFile = toolName === 'write_file' || toolName === 'write_to_file'
    const content = writesFile ? /"(?:content|Content|CodeContent|code)"\s*:\s*"/.exec(input) : null
    let lines: number | undefined
    if (content) {
        lines = 1
        // a pair of an escape and its letter, so an escaped backslash before an n is no line
        for (const pair of input.slice(content.index + content[0].length).matchAll(/\\(.)/g)) {
            if (pair[1] === 'n') lines++
        }
    }
    return { name: toolName, ...(target ? { target } : {}), ...(lines ? { lines } : {}) }
}

function getToolStatusMessage(toolName: string): string {
    if (toolName === 'read_file' || toolName === 'view_file') return 'Reading...'
    if (toolName === 'write_file' || toolName === 'write_to_file') return 'Writing...'
    if (
        toolName === 'edit_file' ||
        toolName === 'edit_diff' ||
        toolName === 'replace_file_content' ||
        toolName === 'multi_replace_file_content'
    )
        return 'Modifying...'
    if (toolName === 'run_command' || toolName === 'bash') return 'Executing...'
    if (toolName === 'search_web') return 'Searching web...'
    if (toolName === 'list_dir') return 'Listing directory...'
    if (toolName === 'find_files' || toolName === 'grep_search') return 'Searching codebase...'
    if (toolName === 'ask_question') return 'Asking question...'
    if (toolName === 'manage_task') return 'Managing tasks...'
    if (toolName === 'list_permissions' || toolName === 'ask_permission')
        return 'Checking permissions...'
    if (toolName === 'generate_image') return 'Generating image...'
    if (toolName === 'send_message') return 'Sending message...'
    if (toolName === 'schedule') return 'Scheduling timer...'
    return 'Working...'
}

/** the input as the model sent it, or wrapped in valid JSON when it does not parse */
function wholeToolInput(input: string): string {
    if (typeof input !== 'string' || !input.trim()) return input
    const parsed = parseToolInput(input)
    return isInvalidToolInput(parsed) ? JSON.stringify(parsed) : input
}

const INVALID_TOOL_INPUT_ERROR =
    'Error executing tool: Failed to parse JSON tool arguments. The input was not whole JSON, so the tool did not run. It was probably truncated because the answer reached the maximum output token limit. Send the call again. Write a large new file in smaller parts, and change an existing file with targeted edits.\n'

async function* withStreamTimeout<T>(
    generator: AsyncGenerator<T, void, unknown>,
    timeouts: { firstTokenTimeoutMs: number; interTokenTimeoutMs: number } | number,
    providerName: string,
    onHeartbeat?: () => void,
    /** stops the request that timed out, so it does not run next to its retry */
    cancel?: () => void
): AsyncGenerator<T, void, unknown> {
    const firstTimeoutMs = typeof timeouts === 'number' ? timeouts : timeouts.firstTokenTimeoutMs
    const interTimeoutMs = typeof timeouts === 'number' ? timeouts : timeouts.interTokenTimeoutMs
    let isFirstChunk = true
    let writesToolInput = false
    let lastContentAt = Date.now()

    const iterator = generator[Symbol.asyncIterator]()
    while (true) {
        const silenceMs = isFirstChunk
            ? firstTimeoutMs
            : writesToolInput
              ? Math.max(interTimeoutMs, TOOL_INPUT_TIMEOUT_MS)
              : interTimeoutMs
        // heartbeats start the timer again, but not for ever
        const timeoutMs = Math.max(
            1,
            Math.min(silenceMs, lastContentAt + SILENT_THOUGHT_LIMIT_MS - Date.now())
        )
        const silentSince = Date.now()
        let timer: ReturnType<typeof setTimeout> | null = null
        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                reject(
                    new Error(
                        `Request to ${providerName} timed out after ${Math.round((Date.now() - silentSince) / 1000)}s without response.`
                    )
                )
                // after the reject: the turn fails with the timeout, not with this abort
                cancel?.()
            }, timeoutMs)
        })

        try {
            const nextPromise = iterator.next()
            const result = await Promise.race([nextPromise, timeoutPromise])
            if (timer) clearTimeout(timer)
            if (!result.done) {
                const value = (result as IteratorYieldResult<T>).value
                // a heartbeat only starts the timer again: the first-token wait goes on
                if ((value as { type?: string } | undefined)?.type === 'heartbeat') {
                    onHeartbeat?.()
                    continue
                }
                lastContentAt = Date.now()
                isFirstChunk = false
                writesToolInput =
                    (value as { type?: string } | undefined)?.type === 'tool_call_delta'
                yield value
            } else {
                break
            }
        } catch (err) {
            if (timer) clearTimeout(timer)
            throw err
        }
    }
}

/** providers on the user's own computer: no internet is not why they do not answer */
const LOCAL_PROVIDERS = new Set(['ollama'])

/** the tries of a model call whose stream timed out or closed early (ST4-B) */
const STREAM_DROP_TRIES = 3

/**
 * Compacts the context when it is full. A compaction that fails does not fail the run
 * (ST4-B): it is logged, the run goes on with the old context, and the next model call
 * tries again. A stop still ends the run.
 */
async function compactOrKeepContext(
    agent: Agent,
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options: Parameters<Agent['conversation']['compactIfNeeded']>[4]
): ReturnType<Agent['conversation']['compactIfNeeded']> {
    try {
        return await agent.conversation.compactIfNeeded(
            agent.llm,
            agent.getContextWindow(),
            agent.modelOptions,
            signal,
            {
                ...options,
                onUsage: (chunk) =>
                    agent.usage.report(
                        toUsageEvent({
                            chunk,
                            model: (agent.modelOptions as any)?.model,
                            kind: 'compaction',
                        })
                    ),
            }
        )
    } catch (error) {
        if (signal.aborted) throw new AbortError(new Error('Aborted'))
        console.warn(
            '[agent] compaction failed, going on with the old context:',
            formatError(error)
        )
        eventQueue.push({ type: 'AgentStatus', message: 'Working...' })
        return { compacted: false }
    }
}

/** the usage of each agent's last model call: a stopped answer is priced like it */
const lastCallUsage = new WeakMap<Agent, UsageChunk>()

async function streamAssistantResponse(
    agent: Agent,
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    turnCount: number = 1,
    options?: {
        readOnly?: boolean
        turnThinkingLevel?: ThinkingLevel
        /** #622: aborted by send now. Stops this answer only; `signal` stops the turn */
        stepSignal?: AbortSignal
    }
): Promise<{
    assistantMessage: string
    toolCalls: ToolCall[]
    thinking?: string
    thoughtSignature?: string
    /** the answer as the provider's own blocks, for an exact replay */
    providerBlocks?: { provider: string; blocks: unknown[] }
    error?: string
    /** #622: send now cut the answer off; the turn goes on */
    stepInterrupted?: boolean
}> {
    // the model call stops on either signal; compaction only on the turn's
    const stepSignal = options?.stepSignal
    const callSignal = stepSignal ? AbortSignal.any([signal, stepSignal]) : signal
    let providerBlocks: { provider: string; blocks: unknown[] } | undefined
    let assistantMessage = ''
    let toolCalls: ToolCall[] = []
    let thinkingText = ''
    let thoughtSignature = ''
    let lastUsage:
        | { promptTokens?: number; completionTokens?: number; totalTokens?: number }
        | undefined = undefined
    let loggedMessages: any[] = []
    let loggedModel = agent.modelOptions?.model
    let attemptCount = 0
    const startTime = Date.now()
    // a request longer than the model allows is compacted and sent again, once
    let overflowRetried = false
    let forceCompact = false
    // a stop before the usage chunk: the output that came, to estimate the charge (Q1-a)
    let usageSeen = false
    let streamedChars = 0

    // #695: a lost connection is waited out inside one try, so it uses none of the retries
    const callWithRetries = <T>(call: () => Promise<T>, retryOptions: RetryOptions): Promise<T> =>
        pRetry(
            () =>
                withNetworkWait({
                    attempt: call,
                    isNetworkFailure,
                    llm: agent.llm,
                    customAddress: Boolean(
                        (agent.modelOptions as any)?.modelFacts?.customBaseUrl ||
                        LOCAL_PROVIDERS.has(agent.llm?.id)
                    ),
                    hasInternet: agent.hasInternet,
                    answerBegan: () => streamedChars > 0,
                    waitMs: agent.networkWaitMs,
                    signal: callSignal,
                    onWait: ({ attempt, delayMs, network }) => {
                        const reason =
                            network === 'offline'
                                ? 'No internet connection'
                                : `Cannot reach ${getCleanProviderDisplayName(
                                      agent.llm?.id,
                                      (agent.modelOptions as any)?.model
                                  )}`
                        eventQueue.push({
                            type: 'AgentStatus',
                            message: `${reason}. Retrying in ${Math.ceil(delayMs / 1000)}s... (attempt ${attempt})\n`,
                        })
                        eventQueue.push({
                            type: 'AgentRetry',
                            attempt,
                            delayMs,
                            reason,
                            network,
                        })
                    },
                }),
            retryOptions
        )

    try {
        const retryPromise = callWithRetries(
            async () => {
                attemptCount++
                // the text of the failed try is written again: the screen takes it back
                if (streamedChars > 0) eventQueue.push({ type: 'AnswerRestart' })
                assistantMessage = ''
                toolCalls = []
                thinkingText = ''
                thoughtSignature = ''
                providerBlocks = undefined
                lastUsage = undefined
                usageSeen = false
                streamedChars = 0
                if (callSignal.aborted) throw new AbortError(new Error('Aborted'))

                const compactionResult = await compactOrKeepContext(agent, eventQueue, signal, {
                    minTokens: 4000,
                    force: forceCompact || undefined,
                    onStatus: (status) => {
                        eventQueue.push({ type: 'AgentStatus', message: status })
                    },
                })
                forceCompact = false
                if (callSignal.aborted) throw new AbortError(new Error('Aborted'))
                // the provider's token count for this request belongs to these messages
                const sentMessageCount = agent.messages.length

                if (compactionResult.compacted) {
                    eventQueue.push({
                        type: 'ContextCompacted',
                        summary: compactionResult.summary || '',
                        tokensBefore: compactionResult.tokensBefore,
                        tokensAfter: compactionResult.tokensAfter,
                    })
                }
                // In read-only mode, restrict to read-only tools. Otherwise provide all tools.
                const activeTools = options?.readOnly
                    ? Array.from(agent.tools.values()).filter((t) => READ_ONLY_TOOLS.has(t.name))
                    : Array.from(agent.tools.values())

                // Breakpoint 2: Tools definition array (last tool marked for caching)
                const toolsArray = activeTools.map((t, idx) => ({
                    name: t.name,
                    description: t.description ? t.description.replace(/\s+/g, ' ').trim() : '',
                    inputSchema: trimToolSchema(t.inputSchema),
                    ...(idx === activeTools.length - 1
                        ? { cache_control: { type: 'ephemeral' } }
                        : {}),
                }))

                // a model without image input reads a note in place of each screenshot
                const providerMessages = toolImagesForModel(
                    agent.convertToLlm(agent.messages),
                    agent.modelOptions?.model,
                    agent.llm?.id
                ) as any

                // Strip redundant root system message from dialogue history when agent.systemPrompt is passed explicitly
                const dialogueMessages =
                    agent.systemPrompt &&
                    Array.isArray(providerMessages) &&
                    providerMessages[0]?.role === 'system' &&
                    providerMessages[0]?.content === agent.systemPrompt
                        ? providerMessages.slice(1)
                        : providerMessages

                // Breakpoint 3: Last user message in conversation history marked for caching
                if (Array.isArray(dialogueMessages)) {
                    let lastUserIdx = -1
                    for (let i = dialogueMessages.length - 1; i >= 0; i--) {
                        if (dialogueMessages[i]?.role === 'user') {
                            lastUserIdx = i
                            break
                        }
                    }
                    if (lastUserIdx !== -1 && dialogueMessages[lastUserIdx]) {
                        ;(dialogueMessages[lastUserIdx] as any).cache_control = {
                            type: 'ephemeral',
                        }
                    }
                }

                const effectiveThinkingLevel = resolveThinkingLevel(
                    agent,
                    options?.turnThinkingLevel ??
                        getAdaptiveThinkingLevel(
                            agent.messages,
                            agent.thinkingLevel,
                            (agent.modelOptions as { model?: string } | undefined)?.model,
                            statedReasoningLevels(agent)
                        )
                )

                const providerModelOptions = {
                    ...agent.modelOptions,
                    thinkingLevel: effectiveThinkingLevel,
                    // OpenAI's Responses API takes it as the prompt cache key, so the steps
                    // of one session reach the same cache. 'default' is no session
                    ...(agent.sessionId && agent.sessionId !== 'default'
                        ? { sessionId: agent.sessionId }
                        : {}),
                    // December credits group a terminal session's usage under its title (G4-A)
                    ...(agent.sessionTitle ? { sessionTitle: agent.sessionTitle } : {}),
                }

                loggedMessages = dialogueMessages
                loggedModel = (providerModelOptions as any).model || agent.modelOptions?.model

                const providerName = getCleanProviderDisplayName(
                    agent.llm?.id,
                    (providerModelOptions as any).model || agent.modelOptions?.model
                )

                if (attemptCount === 1) {
                    const initialStatus = isThinkingLevel(effectiveThinkingLevel)
                        ? 'Thinking...'
                        : 'Working...'
                    eventQueue.push({ type: 'AgentStatus', message: initialStatus })
                } else {
                    eventQueue.push({
                        type: 'AgentStatus',
                        message: `Connecting to ${providerName}... (attempt ${attemptCount})`,
                    })
                }

                // each try has its own signal: a timeout stops this request, not the turn
                const tryController = new AbortController()
                const generator = agent.llm.stream(
                    dialogueMessages,
                    toolsArray,
                    agent.systemPrompt,
                    providerModelOptions,
                    AbortSignal.any([callSignal, tryController.signal])
                )

                const activeModelName =
                    (providerModelOptions as any).model || agent.modelOptions?.model
                const streamTimeouts = getModelStreamTimeouts(
                    activeModelName,
                    effectiveThinkingLevel
                )
                const streamWithTimeout = withStreamTimeout(
                    generator,
                    streamTimeouts,
                    providerName,
                    () => agent.onModelAlive?.(),
                    () => tryController.abort()
                )

                const activeToolCalls = new Map<
                    string,
                    {
                        id: string
                        name: string
                        input: string
                        thoughtSignature?: string
                        /** S4-A: the file the input names, once it is there */
                        target?: string | null
                    }
                >()
                let lastInputPulseAt = Date.now()

                for await (const chunk of streamWithTimeout) {
                    if (callSignal.aborted) throw new AbortError(new Error('Aborted'))
                    if (chunk.type === 'text') {
                        assistantMessage += chunk.text
                        streamedChars += chunk.text.length
                        eventQueue.push({ type: 'StreamChunk', content: chunk.text })
                    } else if (chunk.type === 'thinking_delta') {
                        thinkingText += chunk.text
                        streamedChars += chunk.text.length
                        eventQueue.push({ type: 'ThinkingChunk', content: chunk.text })
                    } else if (chunk.type === 'thought_signature') {
                        thoughtSignature += chunk.signature
                        for (const tc of activeToolCalls.values()) {
                            if (!tc.thoughtSignature) {
                                tc.thoughtSignature = chunk.signature
                            }
                        }
                    } else if (chunk.type === 'tool_call_delta') {
                        const deltaSig =
                            (chunk as any).thoughtSignature || thoughtSignature || undefined
                        if (!activeToolCalls.has(chunk.id)) {
                            activeToolCalls.set(chunk.id, {
                                id: chunk.id,
                                name: chunk.name || '',
                                input: '',
                                thoughtSignature: deltaSig,
                            })
                        }
                        const tc = activeToolCalls.get(chunk.id)!
                        if ((chunk as any).thoughtSignature && !tc.thoughtSignature) {
                            tc.thoughtSignature = (chunk as any).thoughtSignature
                        }
                        if (chunk.name && !tc.name) {
                            tc.name = chunk.name
                            eventQueue.push({
                                type: 'AgentStatus',
                                message: getToolStatusMessage(chunk.name),
                            })
                        }
                        if (chunk.inputDelta) {
                            tc.input += chunk.inputDelta
                            streamedChars += chunk.inputDelta.length
                            const now = Date.now()
                            // S4-A: the status names the file as soon as its path is written
                            if (tc.name && !tc.target) {
                                tc.target = partialToolTarget(tc.input)
                                if (tc.target) {
                                    lastInputPulseAt = now
                                    eventQueue.push({
                                        type: 'AgentStatus',
                                        message: toolInputStatus(tc.name, tc.target),
                                        toolInput: toolInputProgress(tc.name, tc.target, tc.input),
                                    })
                                }
                            }
                            // a long tool input (a big file) streams with nothing else to show:
                            // the same status again every 2 s tells the web the model still
                            // writes, so it does not say "Still waiting on the provider"
                            if (tc.name && now - lastInputPulseAt >= TOOL_INPUT_PULSE_MS) {
                                lastInputPulseAt = now
                                eventQueue.push({
                                    type: 'AgentStatus',
                                    message: toolInputStatus(tc.name, tc.target ?? null),
                                    toolInput: toolInputProgress(
                                        tc.name,
                                        tc.target ?? null,
                                        tc.input
                                    ),
                                })
                            }
                        }
                    } else if (chunk.type === 'tool_call') {
                        const call = {
                            ...chunk.toolCall,
                            thoughtSignature:
                                chunk.toolCall.thoughtSignature || thoughtSignature || undefined,
                        }
                        activeToolCalls.set(call.id, call)
                        if (call.name) {
                            eventQueue.push({
                                type: 'AgentStatus',
                                message: getToolStatusMessage(call.name),
                            })
                        }
                    } else if (chunk.type === 'provider_blocks') {
                        providerBlocks = { provider: chunk.provider, blocks: chunk.blocks }
                    } else if (chunk.type === 'usage') {
                        // the context size: some providers count cached tokens apart from the prompt
                        const cachedTokens = chunk.promptTokensExcludeCache
                            ? (chunk.cacheReadInputTokens || 0) +
                              (chunk.cacheCreationInputTokens || 0)
                            : 0
                        agent.conversation.recordContextUsage(
                            (chunk.promptTokens || 0) + cachedTokens,
                            sentMessageCount
                        )
                        lastUsage = {
                            promptTokens: chunk.promptTokens,
                            completionTokens: chunk.completionTokens,
                            totalTokens: (chunk.promptTokens || 0) + (chunk.completionTokens || 0),
                        }
                        if (chunk.kind !== 'search') {
                            usageSeen = true
                            lastCallUsage.set(agent, chunk)
                        }
                        eventQueue.push(toUsageEvent({ chunk, model: loggedModel }))
                    }
                }
                toolCalls = Array.from(activeToolCalls.values()).map((tc) => ({
                    ...tc,
                    // half an input (an answer cut at the output limit) would make every later
                    // request of the session fail to parse: it is kept wrapped
                    input: wholeToolInput(tc.input),
                    thoughtSignature: tc.thoughtSignature || thoughtSignature || undefined,
                }))
                // after tool steps, an empty answer is the end of the turn when the silent-end
                // message is set: the loop asks for the words instead of sending this again
                const silentEndAsks = Boolean(agent.hooks?.silentEndMessage) && turnCount > 1
                if (
                    !callSignal.aborted &&
                    !silentEndAsks &&
                    assistantMessage.trim().length === 0 &&
                    toolCalls.length === 0 &&
                    !thinkingText
                ) {
                    throw new Error(
                        `The model completed the request without returning any content or tool calls. The connection may have closed prematurely.`
                    )
                }
                return {
                    assistantMessage,
                    toolCalls,
                    thinking: thinkingText || undefined,
                    thoughtSignature: thoughtSignature || undefined,
                    providerBlocks,
                }
            },
            {
                retries: 5,
                factor: 2,
                minTimeout: 2000,
                maxTimeout: 10000,
                signal: callSignal,
                onFailedAttempt: (error: any) => {
                    const actualError = error.error || error.originalError || error
                    const status = actualError.status || actualError.statusCode || error.status
                    const msg = (
                        actualError.message ||
                        error.message ||
                        String(actualError)
                    ).toLowerCase()
                    if (!overflowRetried && isContextOverflowError(msg)) {
                        overflowRetried = true
                        forceCompact = true
                        const limit = parseContextLimitFromError(msg)
                        const model = agent.modelOptions?.model
                        if (limit && typeof model === 'string') {
                            rememberContextWindow(undefined, model, limit)
                        }
                        const providerName = getCleanProviderDisplayName(agent.llm?.id, model)
                        eventQueue.push({
                            type: 'AgentStatus',
                            message: `The conversation is longer than ${providerName} allows${limit ? ` (${limit} tokens)` : ''}. Compacting and retrying...\n`,
                        })
                        return
                    }

                    const isPermanentQuotaError =
                        msg.includes('insufficient_quota') ||
                        msg.includes('insufficient credits') ||
                        msg.includes('exceeded your current quota') ||
                        msg.includes('quota exceeded') ||
                        msg.includes('resource has been exhausted') ||
                        msg.includes('credit balance') ||
                        msg.includes('billing details') ||
                        msg.includes('balance is too low') ||
                        msg.includes('credit_exhausted') ||
                        msg.includes('out of credits') ||
                        msg.includes('free tier limit') ||
                        msg.includes('free tier accounts are limited') ||
                        msg.includes('plan and billing')

                    const isHighDemand =
                        status === 503 ||
                        status === 529 ||
                        msg.includes('503') ||
                        msg.includes('529') ||
                        msg.includes('high demand') ||
                        msg.includes('overloaded') ||
                        msg.includes('capacity')

                    const isRateLimit =
                        !isPermanentQuotaError &&
                        (status === 429 ||
                            msg.includes('429') ||
                            msg.includes('quota') ||
                            msg.includes('rate limit') ||
                            msg.includes('rate_limit') ||
                            msg.includes('too many requests'))

                    const isTimeoutOrDrop = isDroppedStream(msg)

                    // ST4-B: a slow or dropped stream is tried 3 times in all, with the same
                    // backoff as the retry (2 s, then 4 s)
                    if (isTimeoutOrDrop && error.attemptNumber < STREAM_DROP_TRIES) {
                        const providerName = getCleanProviderDisplayName(
                            agent.llm?.id,
                            (agent.modelOptions as any)?.model
                        )
                        const delaySeconds = Math.round(Math.pow(2, error.attemptNumber - 1) * 2)
                        eventQueue.push({
                            type: 'AgentStatus',
                            message: `${providerName} connection timed out or closed early. Retrying in ${delaySeconds}s... (attempt ${error.attemptNumber + 1}/${STREAM_DROP_TRIES})\n`,
                        })
                        eventQueue.push({
                            type: 'AgentRetry',
                            attempt: error.attemptNumber,
                            maxAttempts: STREAM_DROP_TRIES,
                            delayMs: delaySeconds * 1000,
                            reason: `${providerName} connection dropped`,
                        })
                        return
                    }

                    if (isHighDemand || isRateLimit) {
                        const delaySeconds = Math.round(Math.pow(2, error.attemptNumber - 1) * 2)
                        const providerName = getCleanProviderDisplayName(
                            agent.llm?.id,
                            (agent.modelOptions as any)?.model
                        )
                        const hitType = isHighDemand ? 'high demand' : 'rate limit'
                        const maxAttempts = error.attemptNumber + error.retriesLeft
                        eventQueue.push({
                            type: 'AgentStatus',
                            message: `${providerName} ${hitType} hit. Retrying in ${delaySeconds}s... (attempt ${error.attemptNumber}/${maxAttempts})\n`,
                        })
                        eventQueue.push({
                            type: 'AgentRetry',
                            attempt: error.attemptNumber,
                            maxAttempts,
                            delayMs: delaySeconds * 1000,
                            reason: `${providerName} ${hitType}`,
                        })
                    } else {
                        const errStr = formatError(error)
                        throw new AbortError(errStr)
                    }
                },
            }
        )

        const abortPromise = new Promise<{
            assistantMessage: string
            toolCalls: ToolCall[]
            thinking?: string
            thoughtSignature?: string
            providerBlocks?: { provider: string; blocks: unknown[] }
        }>((_, reject) => {
            if (callSignal.aborted) {
                reject(new AbortError(new Error('Aborted')))
            } else {
                callSignal.addEventListener('abort', () => {
                    reject(new AbortError(new Error('Aborted')))
                })
            }
        })

        const result = await Promise.race([retryPromise, abortPromise])
        assistantMessage = result.assistantMessage
        toolCalls = result.toolCalls
        if (result.thinking) {
            thinkingText = result.thinking
        }
        if (result.thoughtSignature) {
            thoughtSignature = result.thoughtSignature
        }
        providerBlocks = result.providerBlocks

        const durationMs = Date.now() - startTime
        try {
            if (isTracing(agent)) {
                agent.tracer.recordGeneration({
                    model: loggedModel,
                    messages:
                        loggedMessages.length > 0
                            ? loggedMessages
                            : agent.convertToLlm(agent.messages),
                    systemPrompt: agent.systemPrompt,
                    assistantMessage,
                    thinking: thinkingText || undefined,
                    usage: lastUsage,
                    durationMs,
                })
            }
        } catch {
            // Intentionally swallowed: Telemetry generation recording must not disrupt agent loop
        }

        if (toolCalls.length === 0) {
            eventQueue.push({ type: 'AgentStatus', message: '' }) // clear status on success
        }
        return {
            assistantMessage,
            toolCalls,
            thinking: thinkingText || undefined,
            thoughtSignature: thoughtSignature || undefined,
            providerBlocks,
        }
    } catch (error: any) {
        let errorMsg = formatError(error)

        const durationMs = Date.now() - startTime
        try {
            if (isTracing(agent)) {
                agent.tracer.recordGeneration({
                    model: loggedModel,
                    messages:
                        loggedMessages.length > 0
                            ? loggedMessages
                            : agent.convertToLlm(agent.messages),
                    systemPrompt: agent.systemPrompt,
                    assistantMessage,
                    thinking: thinkingText || undefined,
                    usage: lastUsage,
                    durationMs,
                    error: errorMsg,
                })
            }
        } catch {
            // Intentionally swallowed: Telemetry generation recording must not disrupt agent loop
        }

        if (stepSignal?.aborted && !signal.aborted) {
            // #622 send now: the answer stops, the turn does not. No retry, no AgentInterrupt
            if (!usageSeen && streamedChars > 0) {
                eventQueue.push(
                    estimateStoppedUsage({
                        previous: lastCallUsage.get(agent),
                        promptTokens: agent.conversation.contextTokens(),
                        outputChars: streamedChars,
                        model: loggedModel,
                    })
                )
            }
            // the text so far stays, marked as interrupted. Tool calls are dropped (each one
            // sent to a provider needs a result), and so is the partial thinking
            if (assistantMessage.trim()) {
                agent.addMessage({
                    role: 'assistant',
                    content: assistantMessage,
                    interrupted: true,
                })
            }
            await agent.saveContext()
            eventQueue.push({ type: 'StepInterrupted' })
            return { assistantMessage, toolCalls: [], stepInterrupted: true }
        }

        if (signal.aborted || (error.name === 'AbortError' && errorMsg === 'Aborted')) {
            // Q1-a: a stopped answer that had begun is charged by estimate. A try that
            // failed on the provider's side is not charged
            if (!usageSeen && streamedChars > 0) {
                eventQueue.push(
                    estimateStoppedUsage({
                        previous: lastCallUsage.get(agent),
                        promptTokens: agent.conversation.contextTokens(),
                        outputChars: streamedChars,
                        model: loggedModel,
                    })
                )
            }
            eventQueue.push({ type: 'AgentInterrupt' })
            if (!assistantMessage) {
                hideUnansweredUserMessage(agent.messages)
            }
            agent.addMessage({
                role: 'assistant',
                content: assistantMessage + `\n\nInterrupted · What should December do instead?`,
                isUI: true,
            })
            await agent.saveContext()
            return { assistantMessage, toolCalls, error: 'Aborted' }
        }

        let errorCode: string | undefined
        let errorModel: string | undefined
        let errorFallbackModel: string | undefined
        let errorProvider: string | undefined
        let errorHint: string | undefined

        // One failure record for every surface: the kind comes from the status, the
        // provider's code and its own sentence. The words come from describeFailure.
        const providerId = (agent.llm?.id || '').toLowerCase().trim()
        const currentModel: string | undefined = (agent.modelOptions as any)?.model
        const providerName = getCleanProviderDisplayName(agent.llm?.id, currentModel)
        // what the runtime knows about the model: its name, what pays, its list (see modelFacts)
        const facts = ((agent.modelOptions as any)?.modelFacts || {}) as {
            name?: string
            source?: FailureSource
            listed?: boolean
            customBaseUrl?: boolean
            /** where the text shows: the cloud worker sets 'web' */
            surface?: FailureSurface
        }
        // D5: never offer the model that failed. The cli swaps in the best model from the
        // provider's live list before it shows the confirm.
        const catalogFallback = currentModel
            ? pickCatalogModel(providerId, [currentModel])
            : undefined
        const failure = readFailure(error, {
            provider: providerId,
            providerName,
            model: currentModel,
            modelName: facts.name,
            source:
                facts.source ||
                (providerId === 'december' || providerId === 'december_proxy'
                    ? 'credits'
                    : undefined),
            listed: facts.listed,
            customBaseUrl: facts.customBaseUrl,
            ...(catalogFallback
                ? { fallback: { model: catalogFallback, name: catalogFallback } }
                : {}),
        })
        if (
            failure.kind === 'network' &&
            !facts.customBaseUrl &&
            !LOCAL_PROVIDERS.has(providerId)
        ) {
            failure.offline = !(await agent.hasInternet())
        }
        const failureText = describeFailure(failure, facts.surface || 'terminal')
        // the same request can work later (a timeout, a busy provider, a rate limit, a lost
        // connection), so "try again" must find the prompt. Any other failure hides it: a
        // prompt the provider refused would fail every later request too
        const canSendAgain = failure.retryable || isDroppedStream(errorMsg)
        // an error that is not a provider answer keeps its own text
        if (failure.kind !== 'unknown') {
            errorMsg = [failureText.title, failureText.said].filter(Boolean).join('\n')
        }
        errorCode = failureCode(failure.kind)
        errorHint = failureText.action
        if (errorCode) errorProvider = providerId
        if (isModelFailure(failure.kind)) {
            errorModel = currentModel || 'the selected model'
            errorFallbackModel = failure.fallback?.model
        }

        eventQueue.push({
            type: 'AgentError',
            error: errorMsg,
            code: errorCode,
            model: errorModel,
            fallbackModel: errorFallbackModel,
            provider: errorProvider,
            providerName: errorProvider ? providerName : undefined,
            hint: errorHint,
            ...(failure.kind !== 'unknown' ? { failure } : {}),
        })

        if (!assistantMessage && !canSendAgain) {
            hideUnansweredUserMessage(agent.messages)
        }

        agent.addMessage({
            role: 'assistant',
            content: errorMsg,
            isUI: true,
            errorMessage: errorMsg,
        })
        await agent.saveContext()
        return { assistantMessage, toolCalls, thinking: thinkingText || undefined, error: errorMsg }
    }
}

async function executeToolCalls(
    agent: Agent,
    toolCalls: ToolCall[],
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean }
) {
    const getToolInstance = (name: string) => {
        return (
            agent.tools.get(name) ||
            (name === 'read' ? agent.tools.get('read_file') : undefined) ||
            (name === 'read_file' ? agent.tools.get('read') : undefined) ||
            (name === 'write' ? agent.tools.get('write_file') : undefined) ||
            (name === 'write_file' ? agent.tools.get('write') : undefined) ||
            (name === 'edit' ? agent.tools.get('edit_file') : undefined) ||
            (name === 'edit_file' ? agent.tools.get('edit') : undefined)
        )
    }

    const isSequentialTool = (tc: ToolCall) => {
        const tool = getToolInstance(tc.name)
        // F6: a bash command that only reads (rg, ls, git log) runs with its neighbours
        if (tc.name === 'bash' && agent.parallelReads && isReadOnlyBashCall(tc.input)) {
            return false
        }
        return (
            tool?.executionMode === 'sequential' ||
            ['bash', 'write_file', 'write', 'edit_file', 'edit', 'edit_diff'].includes(tc.name)
        )
    }

    // The calls run in the order the model sent them, and their results are saved in that
    // order. Calls that only read run together when they are next to each other; a call
    // that can change something (an edit, a write, most of bash) runs alone, in its place. So
    // "edit a.ts, then read a.ts" reads the edited file.
    let readBatch: ToolCall[] = []
    const runReadBatch = async () => {
        if (readBatch.length === 0) return
        const batch = readBatch
        readBatch = []
        await executeToolCallsParallel(agent, batch, eventQueue, signal, options)
    }

    for (const tc of toolCalls) {
        if (signal.aborted) break
        if (isSequentialTool(tc)) {
            await runReadBatch()
            if (signal.aborted) break
            await executeToolCallsSequential(agent, [tc], eventQueue, signal, options)
        } else {
            readBatch.push(tc)
        }
    }
    if (!signal.aborted) await runReadBatch()

    // A stop (Esc) can end the step before each call ran. Each call still needs a result:
    // the saved assistant message lists them all, and a provider refuses each later request
    // that has a tool call with no result, so the session could not go on.
    const answered = new Set<string>()
    for (let i = agent.messages.length - 1; i >= 0; i--) {
        const message = agent.messages[i]!
        if (message.role === 'assistant') break
        if (message.role === 'tool' && message.toolCallId) answered.add(message.toolCallId)
    }
    for (const tc of toolCalls) {
        if (answered.has(tc.id)) continue
        agent.addMessage({
            role: 'tool',
            content: TOOL_NOT_RUN_TEXT,
            toolCallId: tc.id,
            toolName: tc.name,
            isError: true,
        })
    }
}

/** the tools that return the output of a program */
const COLORED_TOOLS = new Set(['bash', 'manage_task'])

/** the message of the user that the file guard reads: not a note or a check of December */
function guardTurnOf(messages: AgentMessage[]): GuardTurn {
    const turn = messages.findLast(
        (m) =>
            m.role === 'user' &&
            !m.isUI &&
            !isStopCheckMessage(m.content) &&
            !m.content.startsWith('<task-notification>')
    )
    return { id: turn?.id ?? turn, text: turn?.content ?? '' }
}

/**
 * What a failed tool call says to the model: the real error and nothing else. The old text
 * added "adjust your arguments" to every failure, also to a network error or a blocked
 * permission, so the model changed arguments that were right.
 */
function toolResultMessage(r: {
    toolCall: ToolCall
    resultStr: string
    errorStr?: string
    images?: ToolImage[]
}): AgentMessage {
    const failed = Boolean(r.errorStr)
    const raw = failed ? r.errorStr!.trim() : r.resultStr || ''
    // #702: colors cost tokens and say nothing to the model. The terminal still shows them,
    // as it draws the event of the call. Other tools can return a file that has such codes
    const content = COLORED_TOOLS.has(r.toolCall.name) ? util.stripVTControlCharacters(raw) : raw
    return {
        role: 'tool',
        content,
        toolCallId: r.toolCall.id,
        toolName: r.toolCall.name,
        ...(failed || isToolErrorText(content) ? { isError: true } : {}),
        ...(r.images && !failed ? { images: r.images } : {}),
    }
}

/**
 * Saves the result of a call. The note of the repeat guard goes at the end of this newest
 * message, so the prompt cache holds, and after the event, so the user does not see it.
 */
function addToolResult(agent: Agent, r: Parameters<typeof toolResultMessage>[0]): void {
    const message = toolResultMessage(r)
    const note = agent.repeatGuard.after(r.toolCall, message, agent.workspaceDir)
    agent.addMessage(note ? { ...message, content: `${message.content}\n\n${note}` } : message)
}

async function executeSingleTool(
    agent: Agent,
    toolCall: ToolCall,
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean }
): Promise<{
    toolCall: ToolCall
    toolResult: ToolResult
    resultStr: string
    errorStr?: string
    images?: ToolImage[]
}> {
    const toolStartTime = Date.now()
    const tool =
        agent.tools.get(toolCall.name) ||
        (toolCall.name === 'read' ? agent.tools.get('read_file') : undefined) ||
        (toolCall.name === 'read_file' ? agent.tools.get('read') : undefined) ||
        (toolCall.name === 'write' ? agent.tools.get('write_file') : undefined) ||
        (toolCall.name === 'write_file' ? agent.tools.get('write') : undefined) ||
        (toolCall.name === 'edit' ? agent.tools.get('edit_file') : undefined) ||
        (toolCall.name === 'edit_file' ? agent.tools.get('edit') : undefined)
    // MCP tools carry their server name, so the TUI does not have to guess it from the tool name
    eventQueue.push({
        type: 'ToolCallStart',
        toolCall,
        ...(tool?.mcp ? { mcpServer: tool.mcp.server, mcpTool: tool.mcp.tool } : {}),
    })
    let resultStr = ''
    let errorStr = undefined
    // images a tool returned with its text (ToolOutput); a plain string result has none
    let images: ToolImage[] = []
    // what the tool measured of its own work; it goes to the tracer only
    let timing: Record<string, number> | undefined

    if (options?.readOnly && !READ_ONLY_TOOLS.has(toolCall.name)) {
        errorStr = `Tool execution blocked: '${toolCall.name}' is not permitted in read-only / ask mode.`
        const res = { toolCallId: toolCall.id, result: '', error: errorStr }
        eventQueue.push({ type: 'ToolCallResult', result: res })
        try {
            agent.tracer?.recordToolExecution({
                toolCallId: toolCall.id,
                toolName: toolCall.name,
                input: toolCall.input,
                output: '',
                error: errorStr,
                durationMs: Date.now() - toolStartTime,
            })
        } catch {
            // Intentionally swallowed: Telemetry tool execution recording must not disrupt agent loop
        }
        return { toolCall, toolResult: res, resultStr: '', errorStr }
    }

    // before the permission question: there is nothing whole to allow
    if (isInvalidToolInput(toolCall.input)) {
        const res = { toolCallId: toolCall.id, result: '', error: INVALID_TOOL_INPUT_ERROR }
        eventQueue.push({ type: 'ToolCallResult', result: res })
        return { toolCall, toolResult: res, resultStr: '', errorStr: INVALID_TOOL_INPUT_ERROR }
    }

    if (agent.operations?.ui?.requestPermission) {
        const { requestPermission } = agent.operations.ui
        const hookRes = await agent.askPermission(async () =>
            signal.aborted
                ? { block: true, reason: 'the turn was stopped' }
                : requestPermission(toolCall)
        )
        if (hookRes?.block) {
            errorStr = `Tool execution blocked: ${hookRes.reason || (hookRes as any).error || 'No reason provided'}`
            const res = { toolCallId: toolCall.id, result: '', error: errorStr }
            eventQueue.push({ type: 'ToolCallResult', result: res })
            try {
                agent.tracer?.recordToolExecution({
                    toolCallId: toolCall.id,
                    toolName: toolCall.name,
                    input: toolCall.input,
                    output: '',
                    error: errorStr,
                    durationMs: Date.now() - toolStartTime,
                })
            } catch {
                // Intentionally swallowed: Telemetry tool execution recording must not disrupt agent loop
            }
            return { toolCall, toolResult: res, resultStr: '', errorStr }
        }
    }

    // Anything that can change files waits until the turn's snapshot has captured them
    if (agent.pendingSnapshot && !READ_ONLY_TOOLS.has(toolCall.name)) {
        await agent.pendingSnapshot
    }

    if (agent.hooks?.beforeToolCall) {
        const beforeRes = (await agent.hooks.beforeToolCall(toolCall)) as
            | { block?: boolean; reason?: string }
            | undefined
        if (beforeRes?.block) {
            errorStr = `Tool execution blocked: ${beforeRes.reason || 'blocked by a hook'}`
            const res = { toolCallId: toolCall.id, result: '', error: errorStr }
            eventQueue.push({ type: 'ToolCallResult', result: res })
            return { toolCall, toolResult: res, resultStr: '', errorStr }
        }
    }

    const guardReason = agent.fileGuard?.before(toolCall, guardTurnOf(agent.messages))
    if (guardReason) {
        errorStr = `Tool execution blocked: ${guardReason}`
        const res = { toolCallId: toolCall.id, result: '', error: errorStr }
        eventQueue.push({ type: 'ToolCallResult', result: res })
        return { toolCall, toolResult: res, resultStr: '', errorStr }
    }

    if (!tool) {
        errorStr = `Tool ${toolCall.name} not found.`
    } else {
        try {
            let parsedArgs =
                typeof toolCall.input === 'object' && toolCall.input !== null
                    ? toolCall.input
                    : toolCall.input
                      ? safeParseJson(toolCall.input)
                      : {}
            if (tool.prepareArguments) {
                parsedArgs = tool.prepareArguments(parsedArgs)
            }

            const output = await tool.execute(parsedArgs, {
                operations: agent.operations as any,
                env: agent.env,
                signal,
                agent,
                deferredRegistry: agent.deferredRegistry,
                activateTool: (name: string) => agent.activateDeferredTool(name),
                toolCallId: toolCall.id,
                onStream: (chunk) => {
                    eventQueue.push({ type: 'ToolExecutionUpdate', toolCallId: toolCall.id, chunk })
                },
                onTiming: (parts) => {
                    timing = { ...timing, ...parts }
                },
            })
            if (isToolOutput(output)) {
                resultStr = output.text
                images = cleanToolImages(output.images)
            } else {
                resultStr = output
            }
        } catch (e: any) {
            errorStr = `Error executing tool: ${e?.message || String(e)}\n`
        }
    }

    const toolDuration = Date.now() - toolStartTime
    const toolResult: ToolResult & { durationMs: number } = {
        toolCallId: toolCall.id,
        result: resultStr,
        error: errorStr,
        durationMs: toolDuration,
        // the images go to the model only, not into events (they can be large)
        ...(images.length > 0 ? { imageCount: images.length } : {}),
    }

    if (agent.hooks?.afterToolCall) {
        const afterRes = await agent.hooks.afterToolCall(toolCall, toolResult)
        if (afterRes) {
            if (afterRes.result !== undefined) toolResult.result = afterRes.result
            if (afterRes.error !== undefined) toolResult.error = afterRes.error
        }
    }
    // after the hooks: a hook of the user can format the file that was just written
    agent.fileGuard?.after(toolCall)

    try {
        agent.tracer?.recordToolExecution({
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            input: toolCall.input,
            output: toolResult.result,
            error: toolResult.error,
            durationMs: toolDuration,
            ...(timing ? { timing } : {}),
        })
    } catch {
        // Intentionally swallowed: Telemetry tool execution recording must not disrupt agent loop
    }

    eventQueue.push({ type: 'ToolCallResult', result: toolResult })
    return {
        toolCall,
        toolResult,
        resultStr: toolResult.result,
        errorStr: toolResult.error,
        ...(images.length > 0 ? { images } : {}),
    }
}

async function executeToolCallsSequential(
    agent: Agent,
    toolCalls: ToolCall[],
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean }
) {
    for (const toolCall of toolCalls) {
        if (signal.aborted) break
        const r = await executeSingleTool(agent, toolCall, eventQueue, signal, options)
        addToolResult(agent, r)
    }
}

async function executeToolCallsParallel(
    agent: Agent,
    toolCalls: ToolCall[],
    eventQueue: AsyncQueue<AgentEvent>,
    signal: AbortSignal,
    options?: { readOnly?: boolean }
) {
    const promises = toolCalls.map((tc) =>
        executeSingleTool(agent, tc, eventQueue, signal, options)
    )
    const results = await Promise.all(promises)
    for (const r of results) {
        addToolResult(agent, r)
    }
}
