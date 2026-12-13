import type { ToolImage } from '@december/shared'

export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
    id: string
    name: string
    input: string
    thoughtSignature?: string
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
    /**
     * The exact content blocks of an assistant answer, as the provider sent them. The
     * same provider gets them back unchanged on the next call (Claude checks that its
     * thinking blocks and their signatures come back as they were).
     */
    providerBlocks?: ProviderBlocks
    /**
     * Images a tool returned with its result (tool messages only). Each provider sends them
     * the way its API takes images; the agent loop drops them for a model without image input.
     */
    images?: ToolImage[]
}

export interface ProviderBlocks {
    provider: string
    blocks: unknown[]
}

export interface ProviderTool {
    name: string
    description: string
    inputSchema: any
}

export type ProviderStreamChunk =
    | { type: 'text'; text: string }
    | { type: 'thinking_delta'; text: string }
    | { type: 'thought_signature'; signature: string }
    /** the provider sent an event with nothing to show: the request is still alive */
    | { type: 'heartbeat' }
    /** the whole answer as content blocks, once at the end, for an exact replay */
    | { type: 'provider_blocks'; provider: string; blocks: unknown[] }
    | { type: 'tool_call'; toolCall: ToolCall }
    | {
          type: 'tool_call_delta'
          id: string
          name?: string
          inputDelta: string
          thoughtSignature?: string
      }
    | {
          type: 'usage'
          promptTokens: number
          completionTokens: number
          cacheCreationInputTokens?: number
          cacheReadInputTokens?: number
          /**
           * true when promptTokens does not include the cache read and cache write
           * tokens (anthropic). Default: promptTokens includes them (openai, gemini).
           */
          promptTokensExcludeCache?: boolean
      }

export interface LLMProvider {
    /**
     * the unique identifier for this provider (e.g. 'anthropic', 'openai')
     */
    id: string

    /**
     * optional underlying sdk client or api instance
     */
    api?: any

    /**
     * stream a response from the llm
     */
    stream(
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ): AsyncGenerator<ProviderStreamChunk, void, unknown>
}

export interface CatalogModel {
    id: string
    label: string
    contextWindow: number
    thinking?: boolean
}

export interface CatalogProvider {
    id: string
    name: string
    defaultModel: string
    endpoint?: string
    envKey?: string
    openRouterPrefix?: string
    models: CatalogModel[]
}

export interface ModelCatalog {
    version: number
    aliases: Record<string, string>
    providers: Record<string, CatalogProvider>
}
