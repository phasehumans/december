export type Role = 'system' | 'user' | 'assistant' | 'tool' | string

import type { Environment } from './environment'

export interface ToolExecuteContext {
    operations: Environment
    env: Map<string, string>
    onStream: (chunk: string) => void
    signal?: AbortSignal
    agent?: any
    deferredRegistry?: any
    activateTool?: (toolName: string) => boolean
    /** the id of the tool call being run (steps of the Computer tab map to chat rows by it) */
    toolCallId?: string
    /**
     * Numbers about the call (the ms of its parts, sizes in bytes) for the tracer, next to
     * the time of the whole call. The model does not read them
     */
    onTiming?: (timing: Record<string, number>) => void
}
export interface Message {
    role: Role
    content: string
    toolCalls?: ToolCall[]
    toolCallId?: string
    toolName?: string
    thinking?: string
    thoughtSignature?: string
    thoughtProvider?: string
    /** the exact content blocks of an assistant answer, replayed to the same provider */
    providerBlocks?: { provider: string; blocks: unknown[] }
    /**
     * images a tool returned with its text (tool messages only). Saved as markers, or as file
     * store keys in a cloud session (see tool-output.ts)
     */
    images?: ToolImage[]
    /** tool messages only: the call failed. Providers that have an error flag get it */
    isError?: boolean
}

/**
 * True for the text of a tool result that reports a failure. The tools use these starts
 * for their own errors, and the loop uses them for a call that threw or was blocked.
 */
export function isToolErrorText(content: string): boolean {
    return /^(Error:|Error executing tool:|Tool execution (failed|blocked):|Tool \S+ not found\.|Failed to |Command failed with exit code )/.test(
        content.trimStart()
    )
}

export interface AgentMessage extends Message {
    id?: string
    parentId?: string
    isUI?: boolean
    /**
     * 'user': the user typed this prompt while a turn was running (steering). It is sent
     * to the model like any user message; unlike isUI, which keeps a message out of the model.
     */
    source?: 'user'
    /**
     * #622: an answer the user cut off with send now, to add a steered prompt at once. The
     * text is what the model wrote until then.
     */
    interrupted?: boolean
    errorMessage?: string
    timestamp?: number
    displayText?: string
}

export interface ToolCall {
    id: string
    name: string
    input: string // the raw json string or parsed object
    thoughtSignature?: string
}

/** an image a tool returns, e.g. a screenshot: base64 with no `data:` prefix */
export interface ToolImage {
    mediaType: 'image/png' | 'image/jpeg'
    data: string
}

/** a tool result with images; a tool that returns a plain string gives text only */
export interface ToolOutput {
    text: string
    images?: ToolImage[]
}

export interface ToolResult {
    toolCallId: string
    result: string
    error?: string
    /** how many images the tool returned with `result` (they go to the model, not to events) */
    imageCount?: number
}

export interface Tool<TInput = any> {
    name: string
    description: string
    inputSchema: any
    /** Set for tools that come from an MCP server, so a UI can name the server */
    mcp?: { server: string; tool: string }
    executionMode?: 'sequential' | 'parallel'
    prepareArguments?: (args: any) => any
    execute: (input: TInput, context: ToolExecuteContext) => Promise<string | ToolOutput>
}

export interface AgentHooks {
    beforeToolCall?: (toolCall: ToolCall) => Promise<{ block?: boolean; reason?: string } | void>
    afterToolCall?: (
        toolCall: ToolCall,
        result: ToolResult
    ) => Promise<{ result?: string; error?: string } | void>
    shouldStopAfterTurn?: () => Promise<boolean>
    /**
     * Runs before each model call of a run. `{ stop: true }` ends the run there: the call
     * is not made, and queued messages wait for the next run.
     */
    beforeModelCall?: () => Promise<{ stop?: boolean } | void>
    /**
     * Runs when the agent is about to end its turn (no more tool calls). Returning
     * `{ continue: true, message }` adds `message` as a user message and keeps going.
     */
    beforeStop?: () => Promise<{ continue?: boolean; message?: string } | void>
    /**
     * A user message sent once when a turn that used tools ends with no text for the user,
     * so the turn still ends with a short reply. Unset: such a turn ends with no text.
     */
    silentEndMessage?: string
    getSteeringMessages?: () => Promise<AgentMessage[]>
    prepareNextTurn?: () => Promise<{ modelOptions?: any; systemPrompt?: string } | void>
}

// event stream types (the async generator yields these)

export interface AgentStartEvent {
    type: 'AgentStart'
}

export interface TurnStartEvent {
    type: 'TurnStart'
    initialStatus?: string
}

export interface StreamChunkEvent {
    type: 'StreamChunk'
    content: string
}

export interface ThinkingChunkEvent {
    type: 'ThinkingChunk'
    content: string
}

export interface ToolCallStartEvent {
    type: 'ToolCallStart'
    toolCall: ToolCall
    /** MCP server and original tool name, when the tool comes from an MCP server */
    mcpServer?: string
    mcpTool?: string
}

export interface ToolExecutionUpdateEvent {
    type: 'ToolExecutionUpdate'
    toolCallId: string
    chunk: string
}

export interface ToolCallResultEvent {
    type: 'ToolCallResult'
    result: ToolResult
}

export interface TurnEndEvent {
    type: 'TurnEnd'
}

export interface AgentStatusEvent {
    type: 'AgentStatus'
    message: string
    /** The model writes the input of this tool call now; sent again every 2 s while it does */
    toolInput?: {
        name: string
        /** the file the input names, once it is written */
        target?: string
        /** lines of the file so far, for a tool that writes a whole file */
        lines?: number
    }
}

/** A provider call failed and the loop retries it; sent next to the AgentStatus text */
export interface AgentRetryEvent {
    type: 'AgentRetry'
    attempt: number
    maxAttempts?: number
    /** Wait before the next attempt, when the loop backs off */
    delayMs?: number
    /** Short reason, e.g. "Opus 5.5 rate limit" */
    reason: string
    /** the connection failed: `reason` is then a whole sentence ("No internet connection") */
    network?: NetworkState
}

/** no internet at all, or only this provider cannot be reached */
export type NetworkState = 'offline' | 'unreachable'

/** The model call starts again from its beginning: what the failed try wrote is not kept */
export interface AnswerRestartEvent {
    type: 'AnswerRestart'
}

export interface AgentUsageEvent {
    type: 'AgentUsage'
    promptTokens: number
    completionTokens: number
    cacheCreationInputTokens?: number
    /** the part of cacheCreationInputTokens the cache keeps for 1 hour: it costs more */
    cacheCreation1hInputTokens?: number
    cacheReadInputTokens?: number
    /** true when promptTokens does not include the cache read and cache write tokens */
    promptTokensExcludeCache?: boolean
    model?: string
    /** which call this was. no kind: the run's own answer ('agent') */
    kind?: UsageKind
    /** one id per model call: the worker charges each id once */
    usageId?: string
    /** the subagent that made the call, so the usage list can count subagents */
    subagentId?: string
    /** a stopped answer sends no usage: these tokens are an estimate (Q1-a) */
    estimated?: boolean
    /** web searches the provider ran: Anthropic charges $10 per 1,000 */
    webSearches?: number
}

/** the kinds of model calls a session is charged for (usage review G3) */
export type UsageKind = 'agent' | 'subagent' | 'skill' | 'compaction' | 'search' | 'title'

export interface AgentEndEvent {
    type: 'AgentEnd'
}

export interface AgentErrorEvent {
    type: 'AgentError'
    error: string
    cause?: string
    hint?: string
    code?: string
    model?: string
    fallbackModel?: string
    provider?: string
    /** the provider as people know it ("Anthropic"), for the web's error card */
    providerName?: string
    /** a failed model call: the kind, and what the provider said (see failure.ts) */
    failure?: import('./failure').FailureRecord
}

export interface ContextCompactedEvent {
    type: 'ContextCompacted'
    summary: string
    /** estimated tokens of the conversation before and after compaction */
    tokensBefore?: number
    tokensAfter?: number
}

export interface TerminalDataEvent {
    type: 'TerminalData'
    taskId: string
    chunk: string
}

export interface FileModifiedEvent {
    type: 'FileModified'
    path: string
    diff?: string
}

export interface AgentInterruptEvent {
    type: 'AgentInterrupt'
}

/**
 * The run used all its model turns (ST1-B) and ends before the task is done. Sent before
 * AgentEnd: the run is not a normal finish, and the chat offers Continue
 */
export interface TurnLimitReachedEvent {
    type: 'TurnLimitReached'
    /** the most model turns of one run */
    limit: number
}

/**
 * #622: send now stopped the model's answer, not the turn. The text so far is kept, marked
 * as interrupted, and the next step adds the steered prompts. No AgentInterrupt is sent.
 */
export interface StepInterruptedEvent {
    type: 'StepInterrupted'
}

/** A prompt the user steered into the running turn was added to the conversation */
export interface SteerInjectedEvent {
    type: 'SteerInjected'
    /** The prompt as the user typed it (displayText), not the expanded content */
    content: string
}

export type AgentEvent =
    | AgentStartEvent
    | TurnStartEvent
    | StreamChunkEvent
    | ThinkingChunkEvent
    | ToolCallStartEvent
    | ToolExecutionUpdateEvent
    | ToolCallResultEvent
    | TurnEndEvent
    | AgentEndEvent
    | AgentErrorEvent
    | AgentInterruptEvent
    | TurnLimitReachedEvent
    | SteerInjectedEvent
    | StepInterruptedEvent
    | AgentStatusEvent
    | AgentRetryEvent
    | AnswerRestartEvent
    | AgentUsageEvent
    | ContextCompactedEvent
    | TerminalDataEvent
    | FileModifiedEvent

export interface WireAgentEvent {
    type: string
    data: unknown
}

export function toWire(event: AgentEvent): WireAgentEvent {
    return {
        type: event.type,
        data: event,
    }
}

export function fromWire(wireEvent: WireAgentEvent): AgentEvent {
    return wireEvent.data as AgentEvent
}

export interface RequestLogToolEntry {
    name: string
    description?: string
    inputSchema?: any
    tokens: number
}

export interface RequestLogRuleEntry {
    path?: string
    content: string
    tokens: number
}

export interface RequestLogSystemPromptDecomposition {
    basePrompt: string
    basePromptTokens: number
    rules: RequestLogRuleEntry[]
    rulesText: string
    rulesTokens: number
    skills: string[]
    skillsText: string
    skillsTokens: number
    dynamicEnv: string
    dynamicEnvTokens: number
    totalTokens: number
}

export interface ContextDecomposition {
    model: string
    maxTokens: number
    basePrompt: {
        text: string
        tokens: number
    }
    rules: {
        files: RequestLogRuleEntry[]
        text: string
        tokens: number
    }
    skills: {
        items: string[]
        text: string
        tokens: number
    }
    dynamicEnv: {
        text: string
        tokens: number
    }
    tools: {
        tools: RequestLogToolEntry[]
        tokens: number
    }
    conversationHistory: {
        userTokens: number
        assistantTokens: number
        toolTokens: number
        totalTokens: number
    }
    totalTokens: number
    freeTokens: number
    cacheableStaticPrefixTokens: number
}

export interface DecomposeContextOptions {
    agent?: any
    systemPrompt?: string
    tools?: any[] | Map<string, any>
    messages?: any[]
    model?: string
    maxTokens?: number
}
