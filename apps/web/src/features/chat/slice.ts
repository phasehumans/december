import { StateCreator } from 'zustand'

import { errorFactsOf, type RunErrorFacts } from '@/features/chat/lib/runError'
import { upsertSetupStep, type SetupStep } from '@/features/chat/lib/setupSteps'
import { Message, MessageBlock } from '@/features/chat/types'
import { OutputOperation } from '@/features/preview/types'

export interface ChatSlice {
    messages: Message[]
    generationPhase: 'thinking' | 'building' | 'done' | null
    activeOperation: OutputOperation | null
    isGenerating: boolean
    expandCommands: boolean
    currentGenerationFilePaths: string[]
    setMessages: (messages: Message[] | ((prev: Message[]) => Message[])) => void
    setExpandCommands: (expand: boolean) => void
    toggleExpandCommands: () => void
    setGenerationPhase: (phase: ChatSlice['generationPhase']) => void
    setActiveOperation: (operation: ChatSlice['activeOperation']) => void
    setIsGenerating: (isGenerating: boolean) => void
    setCurrentGenerationFilePaths: (paths: string[]) => void
    updateAssistantMessage: (messageId: string, updater: (message: Message) => Message) => void
    setAssistantStatus: (
        messageId: string,
        status: 'thinking' | 'building' | 'done' | 'error'
    ) => void
    setAssistantStatusMessage: (messageId: string, statusMessage?: string) => void
    /** a step of the run's start (S3): a later event of the same step replaces it */
    setAssistantSetupStep: (messageId: string, step: SetupStep) => void
    markAgentStarted: (messageId: string) => void
    /** the model thinks with nothing to show: the live line must not call it silent */
    markModelAlive: (messageId: string) => void
    appendThinkingChunk: (messageId: string, chunk: string) => void
    appendStreamChunk: (messageId: string, chunk: string) => void
    addToolCallBlock: (
        messageId: string,
        toolCall: {
            toolCallId: string
            toolName: string
            toolInput?: any
            status?: 'running' | 'success' | 'error'
            output?: string
        }
    ) => void
    appendToolCallOutput: (messageId: string, toolCallId: string, chunk: string) => void
    updateToolCallResult: (
        messageId: string,
        result: {
            toolCallId?: string
            status?: 'success' | 'error'
            output?: string
            /** the short words the tool answered with: the output when nothing else is */
            resultText?: string
            error?: string
            diff?: string
            filePath?: string
        }
    ) => void
    addFileChangeBlock: (
        messageId: string,
        fileChange: {
            filePath: string
            action: 'created' | 'modified' | 'deleted'
            diff?: string
        }
    ) => void
    addCompactionBlock: (messageId: string, summary: string) => void
    addInterruptBlock: (messageId: string) => void
    /** ST1-B: the run used all its steps; the turn ends with "Step limit reached" */
    addStepLimitBlock: (messageId: string, limit?: number) => void
    /** ST6-B: nobody answered this question in time; its card stays open for the answer */
    markQuestionParked: (messageId: string, questionId: string) => void
    appendAssistantChunk: (messageId: string, chunk: string, streamMessageId?: string) => void
    setAssistantError: (messageId: string, errorMessage: string, options?: RunErrorFacts) => void
    setAssistantAppliedFiles: (messageId: string, appliedFiles: string[]) => void
}

/**
 * Ends the thoughts still being written: the next block (text, a tool call, a notice) or the
 * end of the thinking phase closes them, and the time they ran is kept for "Thought for 6s".
 */
const closeThinking = (blocks: MessageBlock[], now = Date.now()): MessageBlock[] => {
    let changed = false
    const next = blocks.map((block) => {
        if (block.type !== 'thinking' || !block.isStreaming) return block
        changed = true
        return {
            ...block,
            isStreaming: false,
            ...(block.startedAt !== undefined && block.durationMs === undefined
                ? { durationMs: Math.max(0, now - block.startedAt) }
                : {}),
        }
    })
    return changed ? next : blocks
}

/**
 * New output ends a status the agent sent (a retry, a tool being written): the CLI clears
 * its status on every chunk too
 */
const withoutStatus = (message: Message): Message =>
    message.statusMessage === undefined && message.statusSetAt === undefined
        ? message
        : { ...message, statusMessage: undefined, statusSetAt: undefined }

export const createChatSlice: StateCreator<ChatSlice> = (set, get) => ({
    messages: [],
    generationPhase: null,
    activeOperation: null,
    isGenerating: false,
    expandCommands: true,
    currentGenerationFilePaths: [],
    setMessages: (updater) =>
        set((state) => ({
            messages: typeof updater === 'function' ? updater(state.messages) : updater,
        })),
    setExpandCommands: (expandCommands) => set({ expandCommands }),
    toggleExpandCommands: () => set((state) => ({ expandCommands: !state.expandCommands })),
    // the stream calls these on every chunk: an unchanged value must not wake every subscriber
    setGenerationPhase: (generationPhase) =>
        set((state) => (state.generationPhase === generationPhase ? state : { generationPhase })),
    setActiveOperation: (activeOperation) => set({ activeOperation }),
    setIsGenerating: (isGenerating) => set({ isGenerating }),
    setCurrentGenerationFilePaths: (currentGenerationFilePaths) =>
        set({ currentGenerationFilePaths }),
    updateAssistantMessage: (messageId, updater) =>
        set((state) => {
            let changed = false
            const messages = state.messages.map((msg) => {
                if (msg.id !== messageId) return msg
                const next = updater(msg)
                if (next !== msg) changed = true
                return next
            })
            // an update that changes nothing keeps the list, so the chat does not render again
            return changed ? { messages } : state
        }),
    setAssistantStatus: (messageId, status) => {
        get().updateAssistantMessage(messageId, (message) => {
            // a new turn of the run leaves the thoughts of the last one closed
            const blocks =
                message.blocks && status !== 'thinking'
                    ? closeThinking(message.blocks)
                    : message.blocks
            const finished = status === 'done' || status === 'error'
            // every stream chunk sets the status again: the same one is no change
            if (message.status === status && blocks === message.blocks && !finished) {
                return message
            }
            return {
                ...message,
                status,
                blocks,
                // the reply's last save, as the server keeps it: the turn's time ends here
                ...(finished ? { updatedAt: new Date().toISOString() } : {}),
            }
        })
    },
    setAssistantStatusMessage: (messageId, statusMessage) => {
        // the agent sends an empty status when the request went through
        get().updateAssistantMessage(messageId, (message) => ({
            ...message,
            statusMessage: statusMessage || undefined,
            statusSetAt: statusMessage ? Date.now() : undefined,
        }))
    },
    setAssistantSetupStep: (messageId, step) => {
        get().updateAssistantMessage(messageId, (message) => ({
            ...message,
            setupSteps: upsertSetupStep(message.setupSteps ?? [], step),
        }))
    },
    markAgentStarted: (messageId) => {
        get().updateAssistantMessage(messageId, (message) =>
            message.agentStartedAt === null ? { ...message, agentStartedAt: Date.now() } : message
        )
    },
    markModelAlive: (messageId) => {
        get().updateAssistantMessage(messageId, (message) => ({
            ...message,
            modelAliveAt: Date.now(),
        }))
    },
    appendThinkingChunk: (messageId, chunk) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...message.blocks] : []
            const lastBlock = blocks[blocks.length - 1]
            // a closed thought stays closed: a new thought after it is its own block
            if (lastBlock && lastBlock.type === 'thinking' && lastBlock.isStreaming) {
                blocks[blocks.length - 1] = {
                    ...lastBlock,
                    content: `${lastBlock.content}${chunk}`,
                }
            } else {
                blocks.push({
                    type: 'thinking',
                    content: chunk,
                    isStreaming: true,
                    startedAt: Date.now(),
                })
            }
            return {
                ...withoutStatus(message),
                thoughts: `${message.thoughts ?? ''}${chunk}`,
                blocks,
            }
        })
    },
    appendStreamChunk: (messageId, chunk) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            const lastBlock = blocks[blocks.length - 1]
            if (lastBlock && lastBlock.type === 'text') {
                blocks[blocks.length - 1] = {
                    ...lastBlock,
                    content: `${lastBlock.content}${chunk}`,
                }
            } else {
                blocks.push({
                    type: 'text',
                    content: chunk,
                })
            }
            return {
                ...withoutStatus(message),
                content: `${message.content ?? ''}${chunk}`,
                blocks,
            }
        })
    },
    addToolCallBlock: (messageId, toolCall) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            const existingIndex = blocks.findIndex(
                (b) => b.type === 'command' && b.toolCallId === toolCall.toolCallId
            )
            if (existingIndex >= 0) {
                blocks[existingIndex] = {
                    type: 'command',
                    toolCallId: toolCall.toolCallId,
                    toolName: toolCall.toolName,
                    toolInput: toolCall.toolInput,
                    status: toolCall.status || 'running',
                    output: toolCall.output || (blocks[existingIndex] as any).output || '',
                }
            } else {
                blocks.push({
                    type: 'command',
                    toolCallId: toolCall.toolCallId,
                    toolName: toolCall.toolName,
                    toolInput: toolCall.toolInput,
                    status: toolCall.status || 'running',
                    output: toolCall.output || '',
                })
            }
            return {
                ...withoutStatus(message),
                blocks,
            }
        })
    },
    appendToolCallOutput: (messageId, toolCallId, chunk) => {
        get().updateAssistantMessage(messageId, (message) => {
            if (!message.blocks || message.blocks.length === 0) return message
            const blocks = message.blocks.map((b) => {
                if (b.type === 'command' && b.toolCallId === toolCallId) {
                    return {
                        ...b,
                        output: `${b.output ?? ''}${chunk}`,
                    }
                }
                return b
            })
            return {
                ...message,
                blocks,
            }
        })
    },
    updateToolCallResult: (messageId, result) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            let found = false

            for (let i = blocks.length - 1; i >= 0; i--) {
                const b = blocks[i]
                if (
                    b.type === 'command' &&
                    (!result.toolCallId || b.toolCallId === result.toolCallId)
                ) {
                    blocks[i] = {
                        ...b,
                        status: result.status || (result.error ? 'error' : 'success'),
                        output: result.output || result.error || b.output || result.resultText,
                    }
                    found = true
                    break
                }
            }

            if (!found && result.toolCallId) {
                blocks.push({
                    type: 'command',
                    toolCallId: result.toolCallId,
                    toolName: 'tool',
                    status: result.status || (result.error ? 'error' : 'success'),
                    output: result.output || result.error || '',
                })
            }

            if (result.filePath) {
                blocks.push({
                    type: 'file_change',
                    filePath: result.filePath,
                    action: 'modified',
                    diff: result.diff,
                })
            }

            return {
                ...message,
                blocks,
            }
        })
    },
    addFileChangeBlock: (messageId, fileChange) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            blocks.push({
                type: 'file_change',
                filePath: fileChange.filePath,
                action: fileChange.action,
                diff: fileChange.diff,
            })
            return {
                ...message,
                blocks,
            }
        })
    },
    addCompactionBlock: (messageId, summary) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            blocks.push({
                type: 'compaction',
                summary,
            })
            return {
                ...message,
                blocks,
            }
        })
    },
    addInterruptBlock: (messageId) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            blocks.push({
                type: 'interrupt',
            })
            return {
                ...withoutStatus(message),
                blocks,
                // the turn's time ends here
                updatedAt: new Date().toISOString(),
            }
        })
    },
    addStepLimitBlock: (messageId, limit) => {
        get().updateAssistantMessage(messageId, (message) => {
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            blocks.push({ type: 'step_limit', ...(limit ? { limit } : {}) })
            return { ...message, blocks }
        })
    },
    markQuestionParked: (messageId, questionId) => {
        get().updateAssistantMessage(messageId, (message) => ({
            ...message,
            blocks: message.blocks?.map((block) =>
                block.type === 'command' && block.toolCallId === questionId
                    ? { ...block, parked: true }
                    : block
            ),
        }))
    },
    appendAssistantChunk: (messageId, chunk, streamMessageId) => {
        get().updateAssistantMessage(messageId, (message) => {
            const isThinkingStream = streamMessageId?.endsWith(':thoughts')
            const isPlanStream = streamMessageId?.endsWith(':plan_of_action')
            const isSummaryStream = streamMessageId?.endsWith(':summary')

            let nextThoughts = message.thoughts ?? ''
            let nextPlan = message.plan ?? ''
            let nextSummary = message.summary ?? ''

            if (isThinkingStream) {
                nextThoughts = `${nextThoughts}${chunk}`
            } else if (isPlanStream) {
                nextPlan = `${nextPlan}${chunk}`
            } else if (isSummaryStream) {
                nextSummary = `${nextSummary}${chunk}`
            }

            return {
                ...message,
                content: isSummaryStream ? message.content : `${message.content}${chunk}`,
                thoughts: nextThoughts || undefined,
                plan: nextPlan || undefined,
                summary: nextSummary || undefined,
            }
        })
    },
    setAssistantError: (messageId, errorMessage, options) => {
        // the text stays as the worker sent it: the card words it from the code (runError.ts)
        const userFacingMessage = errorMessage
        get().updateAssistantMessage(messageId, (message) => {
            // one card per turn: the worker's AgentError ends the run, and the same error
            // then rejects the run's promise, whose catch reports it again. the first card
            // has the error code (Add credits for "Out of credits"), so it stays
            if (message.status === 'error' && message.blocks?.at(-1)?.type === 'error') {
                return message
            }
            const blocks = message.blocks ? [...closeThinking(message.blocks)] : []
            blocks.push({ type: 'error', error: userFacingMessage, ...errorFactsOf(options) })
            return {
                ...withoutStatus(message),
                status: 'error',
                // the turn's time ends here
                updatedAt: new Date().toISOString(),
                content: message.content.trim()
                    ? `${message.content.trim()}\n\n${userFacingMessage}`
                    : userFacingMessage,
                blocks,
            }
        })
    },
    setAssistantAppliedFiles: (messageId, appliedFiles) => {
        get().updateAssistantMessage(messageId, (message) => ({ ...message, appliedFiles }))
    },
})
