import { fitReasoningLevel, normalizeReasoningLevel, reasoningLevelsFor } from '@december/shared'
import { OpenAI } from 'openai'

import { createProvider, supportsModelThinking } from '../models.ts'
import { normalizeForOpenAI } from '../normalizer/index.ts'
import { openaiWebSearch } from '../web-search/openai.ts'
import { createSearchUsageLedger } from '../web-search/usage.ts'

import { createOpenAIResponsesState, streamOpenAIResponses } from './openai-responses.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'
import type { ResponsesReasoningEffort } from './openai-responses.ts'

export function supportsReasoningEffort(model?: string, baseURL?: string): boolean {
    let name = (model || '').toLowerCase().trim()
    if (name.includes('/')) {
        name = name.split('/').pop() || name
    }

    // Explicit non-reasoning OpenAI models
    if (
        name === 'gpt-4o' ||
        name === 'gpt-4o-mini' ||
        name.startsWith('gpt-4') ||
        name.startsWith('gpt-3.5')
    ) {
        return false
    }

    // Mistral, Groq, Llama, Qwen, Devstral, MiniMax, Kimi K2.x models
    if (
        name.includes('codestral') ||
        name.includes('mistral') ||
        name.includes('devstral') ||
        name.includes('ministral') ||
        name.includes('magistral') ||
        name.includes('llama') ||
        name.includes('qwen') ||
        name.includes('minimax') ||
        name.includes('kimi-k2') ||
        name.includes('kimi-for-coding')
    ) {
        return false
    }

    // If baseURL is explicitly a known non-OpenAI provider URL
    if (
        baseURL &&
        (baseURL.includes('mistral.ai') ||
            baseURL.includes('groq.com') ||
            baseURL.includes('deepseek.com') ||
            baseURL.includes('siliconflow') ||
            baseURL.includes('together.xyz') ||
            baseURL.includes('hyperbolic.xyz') ||
            baseURL.includes('hyperbolic.ai') ||
            baseURL.includes('cerebras.ai') ||
            baseURL.includes('sambanova.ai') ||
            baseURL.includes('arcee.ai') ||
            baseURL.includes('meta.ai') ||
            baseURL.includes('minimax') ||
            baseURL.includes('sakana.ai') ||
            baseURL.includes('sarvam.ai') ||
            baseURL.includes('stepfun.ai') ||
            baseURL.includes('upstage.ai') ||
            baseURL.includes('abliteration.ai') ||
            baseURL.includes('apihub.agnes-ai.com') ||
            baseURL.includes('agnes-ai.com') ||
            baseURL.includes('aiand.com') ||
            baseURL.includes('aki.io') ||
            baseURL.includes('ambient.xyz') ||
            baseURL.includes('auriko.ai') ||
            baseURL.includes('baseten.co') ||
            baseURL.includes(':11434'))
    ) {
        return false
    }

    return true
}

export function supportsStreamOptions(baseURL?: string): boolean {
    if (!baseURL) return true
    if (baseURL.includes('githubcopilot.com')) {
        return false
    }
    return true
}

/** the model of a request that names none */
export const OPENAI_FALLBACK_MODEL = 'gpt-4o'

/** openai's own api: no base url, or a base url on api.openai.com (its regional hosts too) */
export function isOpenAIApi(baseURL?: string): boolean {
    if (!baseURL) return true
    try {
        const host = new URL(baseURL).hostname
        return host === 'api.openai.com' || host.endsWith('.api.openai.com')
    } catch {
        // Intentionally swallowed: a base url that does not parse is not openai's api
        return false
    }
}

/** models of openai's api that the Responses API does not serve: they stay on Chat Completions */
export function isChatCompletionsOnlyModel(model?: string): boolean {
    const name = (model || '').toLowerCase()
    return (
        name.includes('-audio-preview') ||
        name.includes('-search-preview') ||
        name.includes('-search-api') ||
        name.startsWith('gpt-audio')
    )
}

/** the model id for the Responses API: the picked id as it is, without the `openai/` prefix */
export function resolveOpenAIResponsesModel(model?: string): string {
    const name = (model || 'gpt-4o').trim()
    return name.startsWith('openai/') ? name.slice('openai/'.length) : name
}

/**
 * The reasoning effort of the level the user picked: fast and low are low, medium is medium,
 * the levels above are high (the efforts every reasoning model takes). Off and auto send none.
 */
export function openAIReasoningEffort(
    thinkingLevel?: string
): 'low' | 'medium' | 'high' | undefined {
    if (!thinkingLevel || thinkingLevel === 'off') return undefined
    if (thinkingLevel === 'fast' || thinkingLevel === 'minimal' || thinkingLevel === 'low') {
        return 'low'
    }
    if (thinkingLevel === 'medium') return 'medium'
    if (
        thinkingLevel === 'deep' ||
        thinkingLevel === 'high' ||
        thinkingLevel === 'xhigh' ||
        thinkingLevel === 'max'
    ) {
        return 'high'
    }
    return undefined
}

/**
 * The reasoning effort a request carries.
 *
 * When the caller knows the model's levels (`modelOptions.reasoningLevels`, from the
 * provider's own model list), the picked level goes out as it is: xhigh stays xhigh and max
 * stays max. A level the model does not have becomes the nearest one it has, and a model
 * with no levels gets no effort.
 *
 * With no stated levels the name rules decide (supportsModelThinking, supportsReasoningEffort)
 * and the effort is one of low, medium and high, the three every reasoning model takes.
 */
export function requestReasoningEffort(data: {
    thinkingLevel?: string
    reasoningLevels?: unknown
    model?: string
    baseURL?: string
}): string | undefined {
    const { thinkingLevel, reasoningLevels, model, baseURL } = data
    if (!thinkingLevel || thinkingLevel === 'off') return undefined
    if (Array.isArray(reasoningLevels)) {
        const level = normalizeReasoningLevel(thinkingLevel === 'minimal' ? 'low' : thinkingLevel)
        return fitReasoningLevel(reasoningLevelsFor({ levels: reasoningLevels }), level)
    }
    if (!supportsModelThinking(model) || !supportsReasoningEffort(model, baseURL)) return undefined
    return openAIReasoningEffort(thinkingLevel)
}

function normalizeErrorResponse(text: string): string {
    try {
        const data = JSON.parse(text)
        if (data && typeof data === 'object') {
            if (typeof data.error === 'string') {
                return JSON.stringify({ error: { message: data.error } })
            }
            if (!data.error) {
                const message =
                    data.message || data.detail || data.msg || data.error_msg || data.title
                if (message) {
                    return JSON.stringify({
                        error: {
                            message:
                                typeof message === 'string' ? message : JSON.stringify(message),
                            type: data.type || 'api_error',
                            code: data.code,
                        },
                    })
                }
            }
        }
    } catch {
        // Intentionally swallowed: text is not JSON
    }
    return text
}

export async function providerFetch(
    url: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
): Promise<Response> {
    const res = await fetch(url, init)
    if (!res.ok) {
        const text = await res.text()
        const normalized = normalizeErrorResponse(text)
        const headers = new Headers(res.headers)
        headers.delete('retry-after')
        headers.delete('retry-after-ms')
        return new Response(normalized, {
            status: res.status,
            statusText: res.statusText,
            headers,
        })
    }
    return res
}

export function openaiProvider(
    baseURL?: string,
    apiKey?: string,
    defaultHeaders?: Record<string, string>,
    customClient?: OpenAI
): LLMProvider {
    const client =
        customClient ||
        new OpenAI({
            baseURL,
            apiKey: apiKey || process.env.OPENAI_API_KEY || 'dummy-key',
            defaultHeaders,
            fetch: providerFetch,
            maxRetries: 0,
        })

    // the sdk reads OPENAI_BASE_URL when no base url is given: the client knows where it sends
    const clientBaseURL = (client as { baseURL?: unknown }).baseURL
    const official = isOpenAIApi(
        baseURL || (typeof clientBaseURL === 'string' ? clientBaseURL : undefined)
    )
    const responsesState = createOpenAIResponsesState()

    // the web search tool runs on openai's own api with a real key. another endpoint, or
    // the placeholder key of a session that has no key yet, gets no `webSearch`
    const clientKey = (client as { apiKey?: unknown }).apiKey
    const key = typeof clientKey === 'string' ? clientKey : apiKey
    const searchesTheWeb = official && Boolean(key) && key !== 'dummy-key'
    // tokens of web searches since the last answer (see createSearchUsageLedger)
    const searchUsage = createSearchUsageLedger()

    const provider = createProvider(
        {
            id: 'openai',
            name: 'OpenAI',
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
            const effectiveSystemPrompt =
                systemPrompt || (messages[0]?.role === 'system' ? messages[0].content : undefined)

            // openai's own api: the Responses API, which carries the reasoning of a
            // reasoning model from one tool call to the next. every other endpoint that
            // speaks the openai format stays on Chat Completions
            const responsesModel = resolveOpenAIResponsesModel(modelOptions?.model)
            // a model whose list names only the responses path (copilot) goes there too
            const listedOnResponses = modelOptions?.endpoint === 'responses'
            if ((official || listedOnResponses) && !isChatCompletionsOnlyModel(responsesModel)) {
                const answer = streamOpenAIResponses({
                    client,
                    state: responsesState,
                    model: official ? responsesModel : modelOptions?.model || responsesModel,
                    messages,
                    tools,
                    systemPrompt: effectiveSystemPrompt,
                    reasoningEffort: requestReasoningEffort({
                        thinkingLevel: modelOptions?.thinkingLevel,
                        reasoningLevels: modelOptions?.reasoningLevels,
                        model: responsesModel,
                        baseURL,
                    }) as ResponsesReasoningEffort | undefined,
                    modelOptions,
                    signal,
                })
                for await (const chunk of answer) {
                    if (chunk.type === 'usage') {
                        // first, so the answer's own chunk stays the last one: it is the context size
                        const searched = searchUsage.take()
                        if (searched) yield { type: 'usage', ...searched, kind: 'search' }
                    }
                    yield chunk
                }
                return
            }

            // the picked id goes out as it is: the provider's answer says if it can run it
            const resolvedModel: string = modelOptions?.model || OPENAI_FALLBACK_MODEL
            const statedLevels = modelOptions?.reasoningLevels
            const isReasoning = Array.isArray(statedLevels)
                ? statedLevels.length > 0
                : supportsModelThinking(resolvedModel)

            const oaiMessages = normalizeForOpenAI(messages, {
                model: resolvedModel,
                systemPrompt: effectiveSystemPrompt,
                supportsReasoning: modelOptions?.model ? isReasoning : true,
                supportsTools:
                    !resolvedModel.includes('deepseek-reasoner') &&
                    !resolvedModel.includes('deepseek-r1'),
            })

            const oaiTools: OpenAI.Chat.ChatCompletionTool[] | undefined =
                tools && tools.length > 0
                    ? tools.map((t) => ({
                          type: 'function',
                          function: {
                              name: t.name,
                              description: t.description,
                              parameters: t.inputSchema,
                          },
                      }))
                    : undefined

            const reasoningEffort = requestReasoningEffort({
                thinkingLevel: modelOptions?.thinkingLevel,
                reasoningLevels: statedLevels,
                model: resolvedModel,
                baseURL,
            })

            const createParams: any = {
                model: resolvedModel,
                messages: oaiMessages,
                stream: true,
                temperature: modelOptions?.temperature,
                max_tokens: modelOptions?.max_tokens,
            }
            if (oaiTools && oaiTools.length > 0) {
                createParams.tools = oaiTools
            }
            if (supportsStreamOptions(baseURL)) {
                createParams.stream_options = { include_usage: true }
            }
            if (reasoningEffort) {
                createParams.reasoning_effort = reasoningEffort
            }
            // provider specific body fields, e.g. watsonx `project_id`
            if (modelOptions?.extraBody && typeof modelOptions.extraBody === 'object') {
                Object.assign(createParams, modelOptions.extraBody)
            }

            let stream: any
            try {
                stream = await client.chat.completions.create({ ...createParams }, { signal })
            } catch (err: any) {
                const errMsg = (err?.message || String(err)).toLowerCase()
                if (
                    createParams.stream_options &&
                    (errMsg.includes('stream_options') ||
                        errMsg.includes('stream options') ||
                        errMsg.includes('streamoptions') ||
                        errMsg.includes('extra fields not permitted') ||
                        errMsg.includes('unknown parameter'))
                ) {
                    delete createParams.stream_options
                    stream = await client.chat.completions.create({ ...createParams }, { signal })
                } else if (
                    createParams.reasoning_effort &&
                    (errMsg.includes('reasoning_effort') ||
                        errMsg.includes('reasoning effort') ||
                        errMsg.includes('reasoningeffort'))
                ) {
                    delete createParams.reasoning_effort
                    stream = await client.chat.completions.create({ ...createParams }, { signal })
                } else {
                    throw err
                }
            }

            const activeToolCalls = new Map<number, string>()

            for await (const chunk of stream) {
                if ((chunk as any).error) {
                    const errObj = (chunk as any).error
                    const msg =
                        typeof errObj === 'string'
                            ? errObj
                            : errObj.message || JSON.stringify(errObj)
                    throw new Error(msg)
                }

                // December's credits server passes on that the model works, with nothing to show
                if ((chunk as any).december_heartbeat) {
                    yield { type: 'heartbeat' }
                    continue
                }

                if (chunk.usage) {
                    const cachedTokens = (chunk.usage as any).prompt_tokens_details?.cached_tokens
                    yield {
                        type: 'usage',
                        promptTokens: chunk.usage.prompt_tokens,
                        completionTokens: chunk.usage.completion_tokens,
                        ...(typeof cachedTokens === 'number' && cachedTokens > 0
                            ? { cacheReadInputTokens: cachedTokens }
                            : {}),
                    }
                }

                if (!chunk.choices || chunk.choices.length === 0) continue

                const choice = chunk.choices[0]
                if (!choice) continue

                const reasoning =
                    (choice.delta as any).reasoning_content ||
                    (choice.delta as any).reasoning ||
                    (choice.delta as any).thought ||
                    (choice.delta as any).thinking

                if (reasoning && typeof reasoning === 'string') {
                    yield { type: 'thinking_delta', text: reasoning }
                }

                if (choice.delta.content) {
                    yield { type: 'text', text: choice.delta.content }
                }

                if (choice.delta.tool_calls) {
                    for (const tc of choice.delta.tool_calls) {
                        if (tc.id) {
                            activeToolCalls.set(tc.index, tc.id)
                            yield {
                                type: 'tool_call_delta',
                                id: tc.id,
                                name: tc.function?.name,
                                inputDelta: tc.function?.arguments || '',
                            }
                        } else if (tc.index !== undefined) {
                            const id = activeToolCalls.get(tc.index)
                            if (id) {
                                yield {
                                    type: 'tool_call_delta',
                                    id,
                                    inputDelta: tc.function?.arguments || '',
                                }
                            }
                        }
                    }
                }
            }
        }
    )

    if (searchesTheWeb) {
        provider.webSearch = async (query, options) => {
            const found = await openaiWebSearch({
                client,
                query,
                model: resolveOpenAIResponsesModel(options?.model),
                signal: options?.signal,
                onUsage: (usage) => searchUsage.add(usage),
            })
            return { text: found.text, sources: found.sources }
        }
    }
    return provider
}

export class OpenAIProvider implements LLMProvider {
    public id = 'openai'
    private provider: LLMProvider
    /** only set on openai's own api with a real key (see openaiProvider) */
    declare webSearch?: LLMProvider['webSearch']

    constructor(baseURL?: string, apiKey?: string, defaultHeaders?: Record<string, string>) {
        this.provider = openaiProvider(baseURL, apiKey, defaultHeaders)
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
