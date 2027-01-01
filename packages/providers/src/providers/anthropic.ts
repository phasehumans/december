import Anthropic from '@anthropic-ai/sdk'
import {
    fitReasoningLevel,
    normalizeReasoningLevel,
    reasoningLevelsFor,
    parseToolInput,
} from '@december/shared'

import { createProvider } from '../models.ts'
import { normalizeForAnthropic } from '../normalizer/index.ts'
import { anthropicWebSearch } from '../web-search/anthropic.ts'
import { createSearchUsageLedger } from '../web-search/usage.ts'

import { PING, pingAwareFetch, withPings } from './anthropic-pings.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

/** the model a request with no model uses */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5'

// old ids that still resolve. every other id goes to the API as it is
const LEGACY_MODEL_ALIASES: Record<string, string> = {
    'claude-3-7-sonnet': 'claude-3-7-sonnet-20250219',
    'claude-3-5-sonnet': 'claude-3-5-sonnet-20241022',
    'claude-3-5-haiku': 'claude-3-5-haiku-20241022',
    'claude-3-opus': 'claude-3-opus-20240229',
    'claude-3-7-sonnet-latest': 'claude-3-7-sonnet-20250219',
    'claude-3-5-sonnet-latest': 'claude-3-5-sonnet-20241022',
    'claude-3-5-haiku-latest': 'claude-3-5-haiku-20241022',
    'claude-3-opus-latest': 'claude-3-opus-20240229',
}

/**
 * The model id sent to the API. The `anthropic/` prefix is removed and a dotted version
 * (claude-opus-4.8) becomes the API id (claude-opus-4-8). A current model is never
 * swapped for another one.
 */
export function resolveAnthropicModel(model?: string): string {
    let name = (model || DEFAULT_ANTHROPIC_MODEL).trim()
    if (name.startsWith('anthropic/')) {
        name = name.slice('anthropic/'.length)
    }
    name = name.replace(/^(claude-(?:opus|sonnet|haiku|fable|mythos)-\d+)\.(\d)/, '$1-$2')
    return LEGACY_MODEL_ALIASES[name] || name
}

// thinking budgets of the older models that take one (Claude 3.7 to 4.5)
const LEGACY_BUDGETS: Record<string, number> = {
    low: 2048,
    medium: 8192,
    high: 8192,
    xhigh: 16384,
    max: 16384,
}

/**
 * The model, thinking, effort, output cap and temperature of one request.
 * - Claude 4.6 and newer: adaptive thinking, with the reasoning level as `effort`. These
 *   models cannot turn thinking off, so `off` runs at low effort. No temperature.
 * - Claude 3.7 to 4.5: thinking with a token budget, as before.
 * - Older models: no thinking.
 */
export function buildAnthropicRequestOptions(modelOptions?: Record<string, any>) {
    const model = resolveAnthropicModel(modelOptions?.model)
    const levels = reasoningLevelsFor({ provider: 'anthropic', model })
    const level = normalizeReasoningLevel(modelOptions?.thinkingLevel)
    const requestedMax = Number(modelOptions?.max_tokens) || undefined

    // 4.6 and newer offer max: they take adaptive thinking and effort
    if (levels.includes('max')) {
        const effort = fitReasoningLevel(levels, level === 'off' ? 'low' : level)
        return {
            model,
            max_tokens: requestedMax ?? 64000,
            thinking: { type: 'adaptive' as const, display: 'summarized' as const },
            output_config: { effort },
            temperature: undefined,
            thinkingEnabled: true,
        }
    }

    if (levels.length > 0 && level !== 'off') {
        const budget = LEGACY_BUDGETS[fitReasoningLevel(levels, level) ?? 'low'] ?? 2048
        return {
            model,
            max_tokens: Math.max(requestedMax ?? 8192, budget + 1024),
            thinking: { type: 'enabled' as const, budget_tokens: budget },
            output_config: undefined,
            temperature: undefined,
            thinkingEnabled: true,
        }
    }

    return {
        model,
        max_tokens: requestedMax ?? 8192,
        thinking: undefined,
        output_config: undefined,
        temperature: modelOptions?.temperature,
        thinkingEnabled: false,
    }
}

/**
 * How long the prompt cache keeps what a request writes: 5 minutes, or 1 hour when the
 * caller asks with `cacheTtl`. All marks of a request use one length, because a longer one
 * may not come after a shorter one. A read starts the time again on both.
 */
export const promptCacheControl = (
    modelOptions?: Record<string, any>
): { type: 'ephemeral'; ttl?: '1h' } =>
    modelOptions?.cacheTtl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' }

/** lets a request say what to do with a thinking block whose earlier history changed */
export const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01'

/** only anthropic's own api takes the thinking binding setting; compatible apis may reject it */
export function isAnthropicApi(baseURL?: string): boolean {
    if (!baseURL) return true
    try {
        return new URL(baseURL).hostname === 'api.anthropic.com'
    } catch {
        // Intentionally swallowed: a base url that does not parse is not anthropic's api
        return false
    }
}

/**
 * Claude on Google Vertex AI: Anthropic's own models behind an address of Google. It takes
 * the thinking binding setting and tool input streaming, as Anthropic's api does. It does
 * not run the web search tool that December uses.
 */
export function isVertexClaudeApi(baseURL?: string): boolean {
    if (!baseURL) return false
    try {
        const url = new URL(baseURL)
        return (
            /^([a-z0-9-]+-)?aiplatform\.((us|eu)\.rep\.)?googleapis\.com$/.test(url.hostname) &&
            url.pathname.includes('/publishers/anthropic/')
        )
    } catch {
        // Intentionally swallowed: a base url that does not parse is not Vertex
        return false
    }
}

/** the anthropic-beta header with one more beta, keeping the ones already there */
export function withAnthropicBeta(existing: string | undefined, beta: string): string {
    const betas = (existing || '')
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean)
    if (!betas.includes(beta)) betas.push(beta)
    return betas.join(',')
}

/** a refusal ends the answer: it is an error for the run, never retried as a blank */
export class AnthropicRefusalError extends Error {
    constructor() {
        super(
            'Claude declined this request (safety refusal). Rephrase the request or pick another model.'
        )
        this.name = 'AnthropicRefusalError'
    }
}

export function anthropicProvider(
    baseURL?: string,
    apiKey?: string,
    customClientOrDefaultHeaders?: Anthropic | Record<string, string>,
    customClient?: Anthropic
): LLMProvider {
    const isCustomClient =
        customClientOrDefaultHeaders instanceof Anthropic ||
        Boolean(
            customClientOrDefaultHeaders &&
            typeof (customClientOrDefaultHeaders as any).messages?.create === 'function'
        )
    const defaultHeaders = isCustomClient
        ? undefined
        : (customClientOrDefaultHeaders as Record<string, string> | undefined)

    let resolvedBaseURL = baseURL
    let resolvedApiKey = apiKey
    if (
        baseURL &&
        !baseURL.startsWith('http') &&
        !baseURL.startsWith('/') &&
        apiKey === undefined
    ) {
        resolvedApiKey = baseURL
        resolvedBaseURL = undefined
    }

    // an api that speaks Anthropic's protocol and takes a bearer token (Thinking Machines), or
    // a gateway token from the environment. Claude plan tokens are not supported: Anthropic
    // allows them only in its own apps
    const isExplicitBearer = Boolean(defaultHeaders?.['anthropic-beta']?.includes('oauth'))
    const isEnvBearer = Boolean(
        !resolvedApiKey && !process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_AUTH_TOKEN
    )
    const usesBearer = isExplicitBearer || isEnvBearer

    const client =
        (isCustomClient ? (customClientOrDefaultHeaders as Anthropic) : customClient) ||
        new Anthropic({
            baseURL: resolvedBaseURL,
            apiKey: usesBearer ? null : resolvedApiKey || process.env.ANTHROPIC_API_KEY,
            authToken: usesBearer ? resolvedApiKey || process.env.ANTHROPIC_AUTH_TOKEN : undefined,
            fetch: pingAwareFetch,
            defaultHeaders: defaultHeaders || {},
        })

    // a thinking block is signed with everything before it. when that history changes
    // (an old tool output trimmed, a failed turn hidden), anthropic drops the stale
    // blocks with this setting, where it would otherwise reject the whole request
    const bindsThinking = isAnthropicApi(resolvedBaseURL) || isVertexClaudeApi(resolvedBaseURL)
    const thinkingBetaHeader = withAnthropicBeta(
        (client as any)._options?.defaultHeaders?.['anthropic-beta'],
        THINKING_BINDING_BETA
    )

    // the server search tool runs on anthropic's own api with an api key. a compatible
    // api, a gateway (ANTHROPIC_BASE_URL too) or a sign-in token gets no `webSearch`,
    // and so does a client whose endpoint or key cannot be read
    const endpoint =
        typeof (client as any).baseURL === 'string' ? (client as any).baseURL : resolvedBaseURL
    // without it the api holds back a big value (a file's content) until it is whole: minutes
    // with no event, which the stream timer takes for a dead connection. a compatible api
    // may refuse the field
    const streamsToolInput = isAnthropicApi(endpoint) || isVertexClaudeApi(endpoint)
    const hasApiKey = Boolean((client as any).apiKey) && !(client as any).authToken
    const searchesTheWeb = !usesBearer && hasApiKey && Boolean(endpoint) && isAnthropicApi(endpoint)
    // tokens of web searches since the last answer (see createSearchUsageLedger)
    const searchUsage = createSearchUsageLedger()

    const provider = createProvider(
        {
            id: 'anthropic',
            name: 'Anthropic',
            models: [],
            api: client,
        },
        async function* (
            messages: Message[],
            tools?: ProviderTool[],
            systemPrompt?: string,
            modelOptions?: Record<string, any>,
            signal?: AbortSignal
        ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
            const resolvedSystemPrompt =
                systemPrompt || (messages[0]?.role === 'system' ? messages[0].content : undefined)
            const request = buildAnthropicRequestOptions(modelOptions)
            const resolvedModel = request.model
            const cacheControl = promptCacheControl(modelOptions)

            // Cross-provider message normalization
            const antMessages = normalizeForAnthropic(messages, {
                model: resolvedModel,
                systemPrompt: resolvedSystemPrompt,
                thinkingEnabled: request.thinkingEnabled,
            })

            // Tier 3 Prompt Caching: Mark history prefix (2 turns back) and last message
            if (antMessages.length >= 4) {
                // Find the second-to-last assistant message
                const targetIdx = antMessages.length - 2
                const targetMsg = antMessages[targetIdx]
                if (targetMsg && targetMsg.role === 'assistant') {
                    if (typeof targetMsg.content === 'string') {
                        targetMsg.content = [
                            {
                                type: 'text',
                                text: targetMsg.content,
                                cache_control: cacheControl,
                            },
                        ]
                    } else if (Array.isArray(targetMsg.content) && targetMsg.content.length > 0) {
                        const lastBlock = targetMsg.content[targetMsg.content.length - 1]
                        if (lastBlock && typeof lastBlock === 'object') {
                            ;(lastBlock as any).cache_control = cacheControl
                        }
                    }
                }
            }

            const lastMsg = antMessages[antMessages.length - 1]
            if (lastMsg) {
                if (typeof lastMsg.content === 'string') {
                    lastMsg.content = [
                        {
                            type: 'text',
                            text: lastMsg.content,
                            cache_control: cacheControl,
                        },
                    ]
                } else if (Array.isArray(lastMsg.content) && lastMsg.content.length > 0) {
                    const lastBlock = lastMsg.content[lastMsg.content.length - 1]
                    if (lastBlock && typeof lastBlock === 'object') {
                        ;(lastBlock as any).cache_control = cacheControl
                    }
                }
            }

            // Tier 2 Prompt Caching: Mark last tool definition
            const antTools: Anthropic.Tool[] | undefined =
                tools && tools.length > 0
                    ? tools.map((t, idx) => {
                          const toolDef: Anthropic.Tool = {
                              name: t.name,
                              description: t.description,
                              input_schema: t.inputSchema,
                              ...(streamsToolInput ? { eager_input_streaming: true } : {}),
                          }
                          if (idx === tools.length - 1) {
                              ;(toolDef as any).cache_control = cacheControl
                          }
                          return toolDef
                      })
                    : undefined

            // Tier 1 Prompt Caching: Mark system prompt
            const formattedSystem: Anthropic.TextBlockParam[] | undefined = resolvedSystemPrompt
                ? [
                      {
                          type: 'text',
                          text: resolvedSystemPrompt,
                          cache_control: cacheControl,
                      },
                  ]
                : undefined

            const dropStaleThinking = bindsThinking && request.thinking?.type === 'adaptive'
            const thinking = dropStaleThinking
                ? {
                      ...request.thinking,
                      block_binding: { prefix_mismatch_behavior: 'drop_block' },
                  }
                : request.thinking

            const call: any = client.messages.create(
                {
                    model: resolvedModel,
                    messages: antMessages,
                    system: formattedSystem as any,
                    tools: antTools && antTools.length > 0 ? antTools : undefined,
                    stream: true,
                    max_tokens: request.max_tokens,
                    ...(request.temperature !== undefined
                        ? { temperature: request.temperature }
                        : {}),
                    ...(thinking ? { thinking: thinking as any } : {}),
                    ...(request.output_config ? { output_config: request.output_config } : {}),
                } as any,
                {
                    signal,
                    ...(dropStaleThinking
                        ? { headers: { 'anthropic-beta': thinkingBetaHeader } }
                        : {}),
                }
            )
            // a client given by the caller can lack withResponse: then there are no pings
            const { data: stream, response } =
                typeof call?.withResponse === 'function'
                    ? await call.withResponse()
                    : { data: await call, response: undefined }

            const activeToolCalls = new Map<number, string>()

            let promptTokens = 0
            let completionTokens = 0
            let cacheCreationInputTokens = 0
            let cacheCreation1hInputTokens = 0
            let cacheReadInputTokens = 0
            let stopReason: string | undefined
            // the answer as content blocks, by index, for an exact replay on the next call
            const blocks: Record<string, any>[] = []
            const toolJson = new Map<number, string>()

            for await (const event of withPings<any>(stream, response)) {
                // a silent thought: nothing to show, but the model works
                if (event === PING) {
                    yield { type: 'heartbeat' }
                    continue
                }
                trackAnswerBlock({ event, blocks, toolJson })
                // message_start, a thinking block opening, a block closing: nothing to
                // show yet, but the request is alive, so the stream timer starts again
                if (
                    event.type !== 'content_block_delta' &&
                    !(
                        event.type === 'content_block_start' &&
                        event.content_block?.type === 'tool_use'
                    )
                ) {
                    yield { type: 'heartbeat' }
                }
                if (event.type === 'message_delta' && event.delta?.stop_reason) {
                    stopReason = event.delta.stop_reason
                }
                if (event.type === 'message_start' && event.message.usage) {
                    promptTokens += event.message.usage.input_tokens
                    const rawUsage = event.message.usage as any
                    if (rawUsage.cache_creation_input_tokens) {
                        cacheCreationInputTokens += rawUsage.cache_creation_input_tokens
                    }
                    cacheCreation1hInputTokens +=
                        rawUsage.cache_creation?.ephemeral_1h_input_tokens || 0
                    if (rawUsage.cache_read_input_tokens) {
                        cacheReadInputTokens += rawUsage.cache_read_input_tokens
                    }
                } else if (event.type === 'message_delta' && event.usage) {
                    completionTokens += event.usage.output_tokens
                }

                if (event.type === 'content_block_start') {
                    if (event.content_block.type === 'tool_use') {
                        activeToolCalls.set(event.index, event.content_block.id)
                        yield {
                            type: 'tool_call_delta',
                            id: event.content_block.id,
                            name: event.content_block.name,
                            inputDelta: '',
                        }
                    }
                } else if (event.type === 'content_block_delta') {
                    if (event.delta.type === 'text_delta') {
                        yield { type: 'text', text: event.delta.text }
                    } else if (event.delta.type === 'thinking_delta') {
                        yield { type: 'thinking_delta', text: (event.delta as any).thinking }
                    } else if ((event.delta as any).type === 'signature_delta') {
                        yield {
                            type: 'thought_signature',
                            signature: (event.delta as any).signature,
                        }
                    } else if (event.delta.type === 'input_json_delta') {
                        const id = activeToolCalls.get(event.index)
                        if (id) {
                            yield {
                                type: 'tool_call_delta',
                                id,
                                inputDelta: event.delta.partial_json,
                            }
                        }
                    }
                }
            }

            if (promptTokens > 0 || completionTokens > 0) {
                // first, so the answer's own chunk stays the last one: it is the context size
                const searched = searchUsage.take()
                if (searched) {
                    yield {
                        type: 'usage',
                        ...searched,
                        kind: 'search',
                        promptTokensExcludeCache: true,
                    }
                }
                yield {
                    type: 'usage',
                    promptTokens,
                    completionTokens,
                    cacheCreationInputTokens: cacheCreationInputTokens || undefined,
                    ...(cacheCreation1hInputTokens ? { cacheCreation1hInputTokens } : {}),
                    cacheReadInputTokens: cacheReadInputTokens || undefined,
                    promptTokensExcludeCache: true,
                }
            }

            if (stopReason === 'refusal') {
                throw new AnthropicRefusalError()
            }

            const answer = blocks.filter(Boolean)
            if (answer.length > 0) {
                yield { type: 'provider_blocks', provider: 'anthropic', blocks: answer }
            }
        }
    )

    if (searchesTheWeb) {
        provider.webSearch = async (query, options) => {
            const found = await anthropicWebSearch({
                client,
                query,
                model: options?.model ? resolveAnthropicModel(options.model) : undefined,
                signal: options?.signal,
                onUsage: (usage) => searchUsage.add(usage),
            })
            return { text: found.text, sources: found.sources }
        }
    }
    return provider
}

/** builds the content blocks of an answer from its stream events */
function trackAnswerBlock(data: {
    event: any
    blocks: Record<string, any>[]
    toolJson: Map<number, string>
}) {
    const { event, blocks, toolJson } = data
    if (event.type === 'content_block_start' && event.content_block) {
        const block = structuredClone(event.content_block)
        if (block.type === 'tool_use') {
            block.input = {}
            toolJson.set(event.index, '')
        }
        blocks[event.index] = block
        return
    }
    const block = blocks[event.index]
    if (!block) return
    if (event.type === 'content_block_delta') {
        const delta = event.delta || {}
        if (delta.type === 'text_delta') block.text = `${block.text || ''}${delta.text}`
        else if (delta.type === 'thinking_delta')
            block.thinking = `${block.thinking || ''}${delta.thinking}`
        else if (delta.type === 'signature_delta')
            block.signature = `${block.signature || ''}${delta.signature}`
        else if (delta.type === 'input_json_delta')
            toolJson.set(event.index, `${toolJson.get(event.index) || ''}${delta.partial_json}`)
    } else if (event.type === 'content_block_stop' && block.type === 'tool_use') {
        const raw = toolJson.get(event.index) || ''
        // an answer cut at the output limit leaves half an input: it must not fail the stream
        block.input = raw ? parseToolInput(raw) : {}
    }
}

export class AnthropicProvider implements LLMProvider {
    public id = 'anthropic'
    private provider: LLMProvider
    /** only set when the endpoint runs the server search tool (see anthropicProvider) */
    declare webSearch?: LLMProvider['webSearch']

    constructor(arg1?: string, arg2?: string, defaultHeaders?: Record<string, string>) {
        let baseURL: string | undefined
        let apiKey: string | undefined
        if (arg1 === undefined) {
            apiKey = arg2
        } else if (arg1 && arg1.startsWith('http')) {
            baseURL = arg1
            apiKey = arg2
        } else {
            apiKey = arg1
        }
        this.provider = anthropicProvider(baseURL, apiKey, defaultHeaders)
        if (this.provider.webSearch) this.webSearch = this.provider.webSearch
    }

    stream(
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ) {
        return this.provider.stream(messages, tools, systemPrompt, modelOptions, signal)
    }
}
