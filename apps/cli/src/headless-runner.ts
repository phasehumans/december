import readline from 'readline'

import { runAgentLoop } from '@december/agent'

import { SessionUsage } from './agents/session-usage'
import { loadConfig } from './config'
import { browserRunner } from './utils/browser/browser-runner'
import { costLimitProblem, formatDollars, usageEventsRead } from './utils/cost-limit'
import { purgeProjectEnvApiKeys } from './utils/env-sanitizer'
import { getPermissionTarget } from './utils/permission-rules'
import { guardToolCall } from './utils/tool-guard'
import { recordUsage, waitForUsageWrites } from './utils/usage-tracker'

import type { Agent } from '@december/agent'

const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
}

export function suppressConsole() {
    console.warn = () => {}
    console.error = () => {}
    console.log = () => {}
    console.info = () => {}
}

export function restoreConsole() {
    console.log = originalConsole.log
    console.warn = originalConsole.warn
    console.error = originalConsole.error
    console.info = originalConsole.info
}

export interface HeadlessTaskOptions {
    agent: Agent
    cwd?: string
    stdin?: NodeJS.ReadableStream
    stdout?: NodeJS.WritableStream
    stderr?: NodeJS.WritableStream
    /** nobody is there to answer: normal calls run, a call that needs a question does not */
    nonInteractive?: boolean
    /** `--yes`: the user agreed to every question before the run, also for destructive commands */
    yes?: boolean
    isAuthenticated?: boolean
    json?: boolean
    rpc?: boolean
    print?: boolean
    readOnly?: boolean
    /** `--max-cost`: the run stops before the model call that follows this cost, in dollars */
    maxCostUsd?: number
    /** what pays for the calls: a limit cannot hold on a linked plan ('subscription') */
    authMethod?: string
    /** the agent loop to drive; tests pass a stub here instead of mocking the module */
    runLoop?: typeof runAgentLoop
    /**
     * how long the run waits at its end for a background task the model waits on.
     * Default HEADLESS_TASK_WAIT_MS; 0 turns the wait off.
     */
    backgroundWaitMs?: number
}

export interface HeadlessTaskResult {
    success: boolean
    error?: string
    /** the run stopped at its cost limit */
    costLimitReached?: boolean
}

/** why a call that needs a question did not run, and what the model can do instead */
function refusalText(target: string, isDestructive: boolean, secretEnvName?: string): string {
    const what = isDestructive
        ? 'can destroy work'
        : secretEnvName
          ? `gives a page the value of $${secretEnvName} from the environment of the user`
          : 'opens a secret file'
    const instead = isDestructive
        ? 'Do not look for another command with the same effect. Do the task without it'
        : secretEnvName
          ? 'Do not read or send the value in another way. Do the task without the sign-in'
          : 'Do not read the file in another way. Do the task without its values (an example file such as .env.example shows the names)'
    return `"${target}" ${what}, so it needs a yes from the user, and nobody can answer in this run. ${instead}, or finish the rest and name this step in your final message. The user can allow it with --yes.`
}

export async function runHeadlessTask(
    prompt: string,
    options: HeadlessTaskOptions
): Promise<HeadlessTaskResult> {
    restoreConsole()

    const {
        agent,
        stdin = process.stdin,
        stdout = process.stdout,
        stderr = process.stderr,
    } = options

    purgeProjectEnvApiKeys(options.cwd)

    let detachTaskNotifications: (() => void) | undefined

    const isPrint = Boolean(options.print)
    const isRpc = options.rpc !== undefined ? Boolean(options.rpc) : !isPrint
    const isJson = Boolean(options.json) || (isRpc && !isPrint)

    const writeOut = (msg: string) => {
        if (stdout && stdout.write) stdout.write(msg)
    }

    const writeErr = (msg: string) => {
        if (stderr && stderr.write) stderr.write(msg)
    }

    const writeJson = (data: any) => {
        writeOut(JSON.stringify(data) + '\n')
    }

    let hasError = false
    let errorMessage: string | undefined
    let rl: readline.Interface | undefined
    let costLimitReached = false
    let removeCostLimit: (() => void) | undefined

    try {
        if (isPrint) {
            const routeStderr = (...args: any[]) => {
                if (stderr && stderr.write) {
                    const text = args
                        .map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))
                        .join(' ')
                    stderr.write(text + '\n')
                }
            }
            console.log = routeStderr
            console.info = routeStderr
            console.warn = routeStderr
            console.error = routeStderr
        }

        if (options.isAuthenticated === false) {
            if (isJson) {
                writeJson({ type: 'error', error: 'Not authenticated' })
            } else {
                writeErr(
                    'Error: Not authenticated. Please run `december login` or configure an API key (e.g. OPENAI_API_KEY, ANTHROPIC_API_KEY).\n'
                )
            }
            return { success: false, error: 'Not authenticated' }
        }

        const { maxCostUsd } = options
        if (maxCostUsd !== undefined) {
            // never a run without the limit that the user asked for
            const problem = costLimitProblem({
                model: agent.modelOptions?.model,
                authMethod: options.authMethod,
            })
            if (problem) {
                const error = `${problem}, so --max-cost cannot hold. The run did not start.`
                if (isJson) writeJson({ type: 'error', error })
                else writeErr(`Error: ${error}\n`)
                return { success: false, error }
            }
        }

        const isNonInteractive =
            options.nonInteractive ??
            Boolean(
                isPrint ||
                process.env.NON_INTERACTIVE ||
                (stdin === process.stdin && !process.stdin.isTTY)
            )
        const autoApprove = Boolean(options.yes)
        // read before the run: the permission check must not wait before it asks
        const { pathGuard, nonWorkspaceAccess } = await loadConfig()

        rl = readline.createInterface({
            input: stdin as any,
            output: isRpc || isJson || isPrint ? undefined : (stdout as any),
            terminal: false,
        })

        let isPromptActive = false
        // the cli reads a pipe to its end before the run, and readline then sends no 'close'
        let inputEnded = stdin === process.stdin && !process.stdin.isTTY
        let giveUp: (() => void) | undefined
        rl.on('close', () => {
            inputEnded = true
            giveUp?.()
        })

        /** the answer of the user, or undefined when the input has ended: nobody can answer */
        const promptUser = (query: string): Promise<string | undefined> => {
            if (inputEnded) return Promise.resolve(undefined)
            isPromptActive = true
            // in these modes readline prints no question, and the run looked as if it hung
            if (isRpc || isJson) writeErr(query)
            return new Promise((resolve) => {
                giveUp = () => resolve(undefined)
                rl.question(query, (answer: string) => {
                    queueMicrotask(() => {
                        isPromptActive = false
                    })
                    resolve(answer)
                })
            })
        }

        if (!agent.operations) agent.operations = {} as any
        if (!agent.operations.ui) agent.operations.ui = {} as any

        agent.operations.ui.askQuestion = (questions: any[]) => {
            const q = questions[0]
            if (!isPrint && !isRpc && !isJson) {
                writeOut(`\n\n[Question]: ${q.question}\n`)
                if (q.options) {
                    q.options.forEach((opt: string, i: number) => writeOut(`${i + 1}. ${opt}\n`))
                }
            }
            if (isNonInteractive || isPrint) {
                const defaultAnswer = q.options && q.options.length > 0 ? q.options[0] : ''
                if (!isPrint && !isRpc && !isJson) {
                    writeOut(`\n[Auto-selected in non-interactive mode]: ${defaultAnswer}\n`)
                }
                return Promise.resolve(defaultAnswer)
            }
            return promptUser('\nSelect an option or type your answer: ').then((answer) => {
                if (answer === undefined) return q.options?.[0] ?? ''
                const num = parseInt(answer)
                if (!isNaN(num) && num > 0 && q.options && num <= q.options.length) {
                    return q.options[num - 1]
                }
                return answer
            })
        }

        agent.operations.ui.requestPermission = async (toolCall: any) => {
            if (
                options.readOnly &&
                ![
                    'read_file',
                    'ls',
                    'find_files',
                    'grep_search',
                    'view_image',
                    'web_search',
                    'web_fetch',
                    'browser',
                    'ask_question',
                ].includes(toolCall.name)
            ) {
                return {
                    block: true,
                    reason: `Tool '${toolCall.name}' is not allowed in read-only / ask mode.`,
                }
            }

            // synchronous on purpose: the y/n prompt below must be pending before input arrives
            const { call, classification, blocked } = guardToolCall(toolCall, {
                cwd: agent.operations.env?.cwd?.() ?? process.cwd(),
                workspaceDir: agent.workspaceDir,
                pathGuard,
                nonWorkspaceAccess,
                browserPage: browserRunner.pageLabel(),
            })
            if (blocked) return { block: true, reason: blocked }
            // the value of a typed `$NAME` goes only to the site of this moment
            if (classification.secretEnvName) browserRunner.expectSecretPage(call.input.page)
            if (autoApprove) return { block: false }

            const isDestructive = classification.tier === 'destructive'
            const needsAnswer = isDestructive || Boolean(classification.isSecretAccess)
            const refused = {
                block: true,
                reason: refusalText(
                    getPermissionTarget(call),
                    isDestructive,
                    classification.secretEnvName
                ),
            }
            if (isNonInteractive || isPrint) return needsAnswer ? refused : { block: false }

            if (
                needsAnswer ||
                [
                    'edit_file',
                    'edit_diff',
                    'write_file',
                    'bash',
                    'replace_file_content',
                    'multi_replace_file_content',
                    'run_command',
                ].includes(toolCall.name)
            ) {
                const answer = await promptUser(
                    `\nExecute ${toolCall.name}?${needsAnswer ? ` ${getPermissionTarget(call)}` : ''} (y/n): `
                )
                if (answer === undefined) {
                    return needsAnswer
                        ? refused
                        : {
                              block: true,
                              reason: `${toolCall.name} needs a yes from the user, and nobody can answer in this run. The user can allow it with --yes or --print.`,
                          }
                }
                if (answer.toLowerCase().startsWith('y')) {
                    return { block: false }
                } else {
                    return { block: true, reason: 'User denied execution in UI.' }
                }
            }
            return { block: false }
        }

        rl.on('line', (input: string) => {
            if (isPrint) return
            const trimmed = input.trim()
            if (!trimmed) return

            if (isRpc) {
                let parsed: any = null
                try {
                    parsed = JSON.parse(trimmed)
                } catch {
                    // Intentionally swallowed: fallback to plain text command below
                }

                if (parsed && typeof parsed === 'object') {
                    if (parsed.type === 'abort' || parsed.type === 'cancel') {
                        if (typeof agent.abort === 'function') {
                            agent.abort()
                        }
                        return
                    }
                    if (parsed.type === 'prompt') {
                        const content = parsed.content || parsed.text || ''
                        if (content) {
                            agent.steer({ role: 'user', content, source: 'user' })
                        }
                        return
                    }
                }

                if (trimmed === 'abort' || trimmed === 'cancel') {
                    if (typeof agent.abort === 'function') {
                        agent.abort()
                    }
                    return
                }

                agent.steer({ role: 'user', content: trimmed, source: 'user' })
                return
            }

            if (isPromptActive) return
            agent.steer({ role: 'user', content: trimmed, source: 'user' })
            writeOut(`\n[Steering input sent to agent]\n`)
        })

        let effectivePrompt = prompt
        if (prompt && prompt.includes('@')) {
            try {
                const { resolveContextMentions } = await import('@december/shared')
                const { checkProblems } = await import('./utils/problems-check')
                const workspaceDir = agent.workspaceDir || process.cwd()
                const resolved = await resolveContextMentions(prompt, workspaceDir, {
                    viewImages: true,
                    checkProblems: () => checkProblems(workspaceDir),
                })
                effectivePrompt = resolved.expandedPrompt
            } catch {
                // Intentionally swallowed: keep original prompt on mention resolution failure
            }
        }

        const [{ addStopChecks }, { isAwaitedTask }, { taskManager: tasks }] = await Promise.all([
            import('./stop-checks'),
            import('./task-notifications'),
            import('./task-manager'),
        ])
        addStopChecks(agent, () => tasks.getTasks().some(isAwaitedTask))

        // hooks.json: PreToolUse, PostToolUse, Stop, SessionStart, UserPromptSubmit
        const { setupUserHooks, appendHookContext } = await import('./utils/user-hooks-setup')
        const userHooks = await setupUserHooks(agent, {
            workspaceDir: options.cwd || agent.workspaceDir || process.cwd(),
            onNotice: (message) => originalConsole.error(`[hooks] ${message}`),
        })
        await userHooks.runSessionStart('startup')
        if (effectivePrompt) {
            const hookOutcome = await userHooks.runPromptSubmit(effectivePrompt)
            if (hookOutcome.block) {
                throw new Error(`Prompt blocked by a UserPromptSubmit hook: ${hookOutcome.block}`)
            }
            effectivePrompt = appendHookContext(effectivePrompt, hookOutcome.context)
        }

        if (isRpc) {
            writeJson({
                type: 'session_init',
                sessionId: agent.sessionId || 'default',
                model: agent.modelOptions?.model,
                workspace: options.cwd || agent.workspaceDir || process.cwd(),
            })
            writeJson({
                type: 'turn_start',
                turn: 1,
                prompt: effectivePrompt,
            })
        }

        let totalPromptTokens = 0
        let totalCompletionTokens = 0

        // --max-cost: every call of the run counts, also subagents and compaction
        const runCost = new SessionUsage()
        const RUN = 'run'
        /** the one line that says why the run stopped, when the limit is reached */
        let costStop: string | undefined
        const checkCost = (): string | undefined => {
            const usage = runCost.get(RUN, true)
            if (maxCostUsd === undefined || !usage) return undefined
            if (usage.costCents === undefined) {
                return 'Stopped: a call used a model with no known price, so --max-cost cannot hold.'
            }
            if (usage.costCents < maxCostUsd * 100) return undefined
            return `Stopped: the cost reached the limit of ${formatDollars(maxCostUsd)} (--max-cost). The run cost $${(usage.costCents / 100).toFixed(2)}.`
        }
        if (maxCostUsd !== undefined) {
            const hooks = agent.hooks
            agent.hooks = {
                ...hooks,
                // the tools of the last answer have run: the files are as the model left them
                beforeModelCall: async () => {
                    const earlier = (await hooks?.beforeModelCall?.()) || undefined
                    if (earlier?.stop) return earlier
                    await usageEventsRead()
                    costStop ??= checkCost()
                    return costStop ? { stop: true } : undefined
                },
            }
            removeCostLimit = () => {
                agent.hooks = hooks
            }
        }

        // tell the agent when a background task finishes during this run. The process ends
        // with the turn and stops every task then, so the turn does not end while a task the
        // model waits on still runs: a background subagent, or a command whose wait ran out
        // (not a server the model started with run_in_background). The wait has a bound
        const [{ taskManager }, { createTaskNotifier, hookTaskNotifier, HEADLESS_TASK_WAIT_MS }] =
            await Promise.all([import('./task-manager'), import('./task-notifications')])
        const notifier = createTaskNotifier(taskManager, {})
        const unhookTaskNotifier = hookTaskNotifier(agent, notifier, {
            waitForTasksMs: options.backgroundWaitMs ?? HEADLESS_TASK_WAIT_MS,
        })
        detachTaskNotifications = () => {
            unhookTaskNotifier()
            notifier.detach()
        }

        const stream = (options.runLoop ?? runAgentLoop)(
            agent,
            options.readOnly ? { content: effectivePrompt, readOnly: true } : effectivePrompt
        )

        for await (const event of stream) {
            switch (event.type) {
                case 'StreamChunk': {
                    if (isRpc) {
                        writeJson({ type: 'token_delta', content: event.content })
                    } else if (isJson) {
                        writeJson({ type: 'content', content: event.content })
                    } else {
                        writeOut(event.content)
                    }
                    break
                }
                case 'ThinkingChunk': {
                    if (isRpc) {
                        writeJson({ type: 'thought_delta', content: event.content })
                    } else if (isJson) {
                        writeJson({ type: 'thinking', content: event.content })
                    }
                    break
                }
                case 'AgentStatus': {
                    if (isRpc) {
                        // Suppressed in pure RPC lifecycle
                    } else if (isJson) {
                        writeJson({ type: 'status', message: event.message })
                    } else if (isPrint) {
                        if (event.message && event.message.trim()) {
                            writeErr(`\n[Status: ${event.message}]\n`)
                        }
                    } else {
                        writeOut(`\n[Status: ${event.message}]\n`)
                    }
                    break
                }
                case 'ContextCompacted': {
                    if (isRpc) {
                        writeJson({ type: 'context_compacted', summary: event.summary })
                    } else if (isJson) {
                        writeJson({ type: 'compacted', summary: event.summary })
                    } else if (isPrint) {
                        writeErr(`\n[Context Compacted: ${event.summary}]\n`)
                    } else {
                        writeOut(`\n[Context Compacted: ${event.summary}]\n`)
                    }
                    break
                }
                case 'ToolCallStart': {
                    if (isRpc) {
                        writeJson({
                            type: 'tool_call',
                            id: event.toolCall.id,
                            name: event.toolCall.name,
                            input: event.toolCall.input,
                        })
                    } else if (isJson) {
                        writeJson({ type: 'tool_start', toolCall: event.toolCall })
                    } else if (isPrint) {
                        writeErr(`\n\n[Tool Executing: ${event.toolCall.name}]\n`)
                        writeErr(
                            typeof event.toolCall.input === 'string'
                                ? event.toolCall.input
                                : JSON.stringify(event.toolCall.input)
                        )
                        writeErr('\n')
                    } else {
                        writeOut(`\n\n[Tool Executing: ${event.toolCall.name}]\n`)
                        writeOut(
                            typeof event.toolCall.input === 'string'
                                ? event.toolCall.input
                                : JSON.stringify(event.toolCall.input)
                        )
                        writeOut('\n')
                    }
                    break
                }
                case 'ToolCallResult': {
                    if (isRpc) {
                        writeJson({
                            type: 'tool_result',
                            id: event.result.toolCallId,
                            name: (event.result as any).name || (event.result as any).toolName,
                            result: event.result.result,
                            ...(event.result.error ? { error: event.result.error } : {}),
                        })
                    } else if (isJson) {
                        writeJson({ type: 'tool_result', result: event.result })
                    } else if (isPrint) {
                        if (event.result.error) {
                            writeErr(`\n[Tool Error] ${event.result.error}\n`)
                        } else {
                            writeErr(`\n[Tool Result Received]\n`)
                        }
                    } else {
                        if (event.result.error) {
                            writeErr(`\n[Tool Error] ${event.result.error}\n`)
                        } else {
                            writeOut(`\n[Tool Result Received]\n`)
                        }
                    }
                    break
                }
                case 'AgentUsage': {
                    void recordUsage({ ...event, sessionId: agent.sessionId })
                    if (maxCostUsd !== undefined) {
                        runCost.add(RUN, event)
                        // a subagent makes its own calls: the check before the next call of
                        // this run comes too late for it, so the whole run stops now
                        if (event.kind === 'subagent' || event.kind === 'skill') {
                            costStop ??= checkCost()
                            if (costStop) agent.abort?.()
                        }
                    }
                    // the run's own answers only: subagents and compaction have other contexts
                    if (event.kind && event.kind !== 'agent') break
                    totalPromptTokens = event.promptTokens
                    totalCompletionTokens = event.completionTokens
                    if (!isRpc && isJson) {
                        writeJson({
                            type: 'usage',
                            promptTokens: event.promptTokens,
                            completionTokens: event.completionTokens,
                        })
                    } else if (!isRpc && !isJson && !isPrint) {
                        writeOut(
                            `\n[Usage: ${event.promptTokens} prompt, ${event.completionTokens} completion]\n`
                        )
                    }
                    break
                }
                case 'AgentError': {
                    hasError = true
                    errorMessage = event.error
                    if (isRpc || isJson) {
                        writeJson({ type: 'error', error: event.error })
                    } else {
                        writeErr(`\n[Error: ${event.error}]\n`)
                    }
                    break
                }
            }
        }
        if (costStop) {
            hasError = true
            costLimitReached = true
            errorMessage = costStop
            if (isRpc || isJson) {
                writeJson({
                    type: 'error',
                    error: costStop,
                    reason: 'cost_limit',
                    limitUsd: maxCostUsd,
                    costUsd: Math.round((runCost.get(RUN, true)?.costCents ?? 0) * 100) / 10_000,
                })
            } else {
                writeErr(`\n${costStop}\n`)
            }
        }
        if (isRpc) {
            writeJson({
                type: 'turn_complete',
                success: !hasError,
                promptTokens: totalPromptTokens,
                completionTokens: totalCompletionTokens,
            })
        } else if (isJson) {
            writeJson({ type: 'done', success: !hasError })
        } else if (!isPrint) {
            writeOut('\n\nHeadless task complete.\n')
        }
    } finally {
        detachTaskNotifications?.()
        // after the task notes: they put back the hooks that they found, with the limit in them
        removeCostLimit?.()
        restoreConsole()
        rl?.close()
        // the caller exits the process right after this returns
        await waitForUsageWrites()
    }

    return {
        success: !hasError,
        ...(errorMessage ? { error: errorMessage } : {}),
        ...(costLimitReached ? { costLimitReached } : {}),
    }
}
