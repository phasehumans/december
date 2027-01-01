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
    /** the tool call failed (tool messages only). Claude gets it as is_error on the result */
    isError?: boolean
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
          /** the part of cacheCreationInputTokens the cache keeps for 1 hour (anthropic) */
          cacheCreation1hInputTokens?: number
          cacheReadInputTokens?: number
          /**
           * true when promptTokens does not include the cache read and cache write
           * tokens (anthropic). Default: promptTokens includes them (openai, gemini).
           */
          promptTokensExcludeCache?: boolean
          /** 'search': the tokens of web searches, sent just before the answer's own */
          kind?: 'search'
          /** the model of these tokens, when it is not the answer's model (a search) */
          model?: string
          /** web searches the provider ran ($10 per 1,000 on Anthropic) */
          webSearches?: number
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

    /**
     * a web search with the provider's own search tool (Claude, GPT, Gemini). One call,
     * no tool loop: the provider searches and answers. Absent when the provider or the
     * endpoint has no search tool; the web_search tool then uses its fallback.
     */
    webSearch?: (query: string, options?: WebSearchOptions) => Promise<WebSearchResult>
}

export interface WebSearchOptions {
    signal?: AbortSignal
    /** the model of the session: the search runs on it unless the provider needs another */
    model?: string
}

export interface WebSearchResult {
    /** what the provider found, as text the model can read */
    text: string
    /** the pages the answer came from */
    sources: Array<{ title?: string; url: string }>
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
