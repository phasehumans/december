import { GoogleGenAI } from '@google/genai'
import { v4 as uuidv4 } from 'uuid'

import { createProvider, supportsModelThinking } from '../models.ts'
import { normalizeForGemini } from '../normalizer/index.ts'
import { geminiWebSearch } from '../web-search/gemini.ts'
import { createSearchUsageLedger } from '../web-search/usage.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

export function sanitizeSchemaForGemini(schema: any): any {
    if (!schema || typeof schema !== 'object') return schema

    const result = { ...schema }

    if (Array.isArray(result.anyOf)) {
        const isAllConsts = result.anyOf.every(
            (item: any) => item && typeof item === 'object' && 'const' in item
        )
        if (isAllConsts) {
            result.enum = result.anyOf.map((item: any) => item.const)
            delete result.anyOf
        } else {
            result.anyOf = result.anyOf.map((item: any) => sanitizeSchemaForGemini(item))
        }
    }

    if ('const' in result) {
        result.enum = [result.const]
        delete result.const
    }

    for (const key in result) {
        if (
            typeof result[key] === 'object' &&
            result[key] !== null &&
            !Array.isArray(result[key])
        ) {
            result[key] = sanitizeSchemaForGemini(result[key])
        } else if (Array.isArray(result[key])) {
            result[key] = result[key].map((item: any) =>
                typeof item === 'object' && item !== null ? sanitizeSchemaForGemini(item) : item
            )
        }
    }

    return result
}

/**
 * The Gemini model id to send: the picked id as it is, with no `google/` prefix. A newer
 * id is never swapped for an older model (Google no longer serves the 2.5 models to new
 * keys). The bare family names read as the latest model of the family.
 */
export function resolveGeminiModel(model?: string): string {
    let name = model || 'gemini-flash-latest'
    if (name.startsWith('google/')) {
        name = name.slice('google/'.length)
    }
    const familyNames: Record<string, string> = {
        'gemini-flash': 'gemini-flash-latest',
        'gemini-pro': 'gemini-pro-latest',
    }
    return familyNames[name] || name
}

/** true when the client talks to Google's own Gemini API (not Vertex, not another base url) */
export function isGeminiApi(client: unknown): boolean {
    const raw = client as { vertexai?: unknown; apiClient?: { getBaseUrl?: () => unknown } }
    if (!raw || raw.vertexai !== false) return false
    try {
        const baseUrl = raw.apiClient?.getBaseUrl?.()
        return (
            typeof baseUrl === 'string' &&
            new URL(baseUrl).hostname === 'generativelanguage.googleapis.com'
        )
    } catch {
        // Intentionally swallowed: a base url that cannot be read is not Google's api
        return false
    }
}

/** Gemini 4 and later take a thinking level. The models before it take a token budget */
const takesThinkingLevel = (model: string): boolean =>
    /gemini-(?:[4-9](?!\d)|\d{2}|helium)/.test(model.toLowerCase())

/** the Gemini 4 models with an XHIGH level; the others refuse it */
const takesExtraHigh = (model: string): boolean =>
    /gemini-(?:4-(?:neon|hydrogen)|helium)/.test(model.toLowerCase())

/**
 * The level of the run as Gemini's thinkingLevel (ai.google.dev/gemini-api/docs/thinking,
 * read 2026-12-25). These models always think, so `off` is the lowest level, and without the
 * thoughts. No level leaves the default of the model.
 */
function geminiThinkingLevel(data: { model: string; level?: string }): {
    thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH'
    includeThoughts?: boolean
} {
    const { model, level } = data
    switch (level) {
        case 'off':
            return { thinkingLevel: 'LOW' }
        case 'minimal':
        case 'fast':
        case 'low':
            return { thinkingLevel: 'LOW', includeThoughts: true }
        case 'medium':
            return { thinkingLevel: 'MEDIUM', includeThoughts: true }
        case 'deep':
        case 'high':
            return { thinkingLevel: 'HIGH', includeThoughts: true }
        case 'xhigh':
        case 'max':
            return {
                thinkingLevel: takesExtraHigh(model) ? 'XHIGH' : 'HIGH',
                includeThoughts: true,
            }
        default:
            return { includeThoughts: true }
    }
}

export function geminiProvider(apiKey?: string, customClient?: GoogleGenAI): LLMProvider {
    const client =
        customClient ||
        new GoogleGenAI({
            apiKey: apiKey || process.env.GEMINI_API_KEY || 'dummy-key',
        })

    // the Google Search tool runs on Google's own Gemini API with a real key. Vertex, a
    // base url from the environment or a client with no known key gets no `webSearch`
    const searchesTheWeb = Boolean(apiKey || process.env.GEMINI_API_KEY) && isGeminiApi(client)
    // tokens of web searches since the last answer (see createSearchUsageLedger)
    const searchUsage = createSearchUsageLedger()

    const provider = createProvider(
        {
            id: 'gemini',
            name: 'Gemini',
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
            const resolvedModel = resolveGeminiModel(modelOptions?.model)

            const geminiMessages = normalizeForGemini(messages, {
                model: resolvedModel,
                systemPrompt: resolvedSystemPrompt,
            })

            const geminiTools =
                tools && tools.length > 0
                    ? [
                          {
                              functionDeclarations: tools.map((t) => ({
                                  name: t.name,
                                  description: t.description,
                                  parameters: sanitizeSchemaForGemini(t.inputSchema),
                              })),
                          },
                      ]
                    : undefined

            const supportsThinking = supportsModelThinking(resolvedModel)

            const thinkingLevel = modelOptions?.thinkingLevel
            let thinkingConfig:
                | { thinkingBudget?: number; thinkingLevel?: string; includeThoughts?: boolean }
                | undefined
            if (takesThinkingLevel(resolvedModel)) {
                thinkingConfig = geminiThinkingLevel({
                    model: resolvedModel,
                    level: thinkingLevel,
                })
            } else if (supportsThinking) {
                if (thinkingLevel === 'off') {
                    thinkingConfig = { thinkingBudget: 0 }
                } else if (thinkingLevel === 'xhigh' || thinkingLevel === 'max') {
                    thinkingConfig = { thinkingBudget: 16384, includeThoughts: true }
                } else if (thinkingLevel === 'deep' || thinkingLevel === 'high') {
                    thinkingConfig = { thinkingBudget: 8192, includeThoughts: true }
                } else if (thinkingLevel === 'medium') {
                    thinkingConfig = { thinkingBudget: 4096, includeThoughts: true }
                } else if (
                    thinkingLevel === 'fast' ||
                    thinkingLevel === 'low' ||
                    thinkingLevel === 'minimal'
                ) {
                    thinkingConfig = { thinkingBudget: 1024, includeThoughts: true }
                } else {
                    thinkingConfig = { includeThoughts: true }
                }
            }

            const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 65536
            let maxOutputTokens = modelOptions?.max_tokens || DEFAULT_GEMINI_MAX_OUTPUT_TOKENS
            if (thinkingConfig?.thinkingBudget && thinkingConfig.thinkingBudget > 0) {
                maxOutputTokens = Math.max(maxOutputTokens, thinkingConfig.thinkingBudget + 16384)
            }

            const responseStream = await (client.models.generateContentStream as any)({
                model: resolvedModel,
                contents: geminiMessages,
                config: {
                    systemInstruction: resolvedSystemPrompt
                        ? { parts: [{ text: resolvedSystemPrompt }] }
                        : undefined,
                    tools: geminiTools,
                    temperature: modelOptions?.temperature,
                    maxOutputTokens,
                    thinkingConfig,
                    abortSignal: signal,
                    httpOptions: {
                        signal,
                    },
                },
                abortSignal: signal,
            })

            let totalPromptTokens = 0
            let totalCompletionTokens = 0
            let totalCachedTokens = 0

            for await (const chunk of responseStream) {
                if (chunk.usageMetadata) {
                    totalPromptTokens = chunk.usageMetadata.promptTokenCount || totalPromptTokens
                    totalCompletionTokens =
                        chunk.usageMetadata.candidatesTokenCount || totalCompletionTokens
                    totalCachedTokens =
                        chunk.usageMetadata.cachedContentTokenCount || totalCachedTokens
                }
                const candidate = chunk.candidates?.[0]
                if (candidate?.finishReason) {
                    if (candidate.finishReason === 'SAFETY') {
                        throw new Error('Gemini output blocked due to safety settings.')
                    }
                    if (candidate.finishReason === 'RECITATION') {
                        throw new Error('Gemini output blocked due to recitation policy.')
                    }
                    if (candidate.finishReason === 'BLOCKLIST') {
                        throw new Error('Gemini output blocked due to blocklist.')
                    }
                    if (candidate.finishReason === 'MAX_TOKENS') {
                        console.warn('[gemini provider] candidate reached MAX_TOKENS output limit')
                    }
                }
                const parts = candidate?.content?.parts || []
                let chunkText = ''

                for (const part of parts) {
                    if ((part as any).thought || (part as any).thoughtText) {
                        const thoughtContent = (part as any).thoughtText || part.text || ''
                        if (thoughtContent) {
                            yield { type: 'thinking_delta', text: thoughtContent }
                        }
                    } else if (part.text && typeof part.text === 'string') {
                        chunkText += part.text
                    }
                }

                if (chunkText) {
                    yield { type: 'text', text: chunkText }
                }

                let chunkThoughtSignature: string | undefined = undefined
                const rawCandidateSig =
                    (candidate as any)?.thoughtSignature || (candidate as any)?.thought_signature
                if (rawCandidateSig) {
                    chunkThoughtSignature =
                        typeof rawCandidateSig === 'string'
                            ? rawCandidateSig
                            : JSON.stringify(rawCandidateSig)
                }

                for (const part of parts) {
                    const rawSig =
                        (part as any).thoughtSignature ||
                        (part as any).thought_signature ||
                        (part.functionCall as any)?.thoughtSignature ||
                        (part.functionCall as any)?.thought_signature
                    if (rawSig) {
                        chunkThoughtSignature =
                            typeof rawSig === 'string' ? rawSig : JSON.stringify(rawSig)
                        break
                    }
                }

                if (chunkThoughtSignature) {
                    yield {
                        type: 'thought_signature',
                        signature: chunkThoughtSignature,
                    }
                }

                for (const part of parts) {
                    if (part.functionCall) {
                        const fc = part.functionCall
                        const toolCallId = (fc as any).id || uuidv4()
                        const fcSig =
                            (part as any).thoughtSignature ||
                            (part as any).thought_signature ||
                            (fc as any).thoughtSignature ||
                            (fc as any).thought_signature ||
                            chunkThoughtSignature

                        yield {
                            type: 'tool_call_delta',
                            id: toolCallId,
                            name: fc.name,
                            inputDelta: JSON.stringify(fc.args || {}),
                            ...(fcSig
                                ? {
                                      thoughtSignature:
                                          typeof fcSig === 'string' ? fcSig : JSON.stringify(fcSig),
                                  }
                                : {}),
                        }
                    }
                }
            }

            if (totalPromptTokens > 0 || totalCompletionTokens > 0) {
                // first, so the answer's own chunk stays the last one: it is the context size
                const searched = searchUsage.take()
                if (searched) yield { type: 'usage', ...searched, kind: 'search' }
                yield {
                    type: 'usage',
                    promptTokens: totalPromptTokens,
                    completionTokens: totalCompletionTokens,
                    ...(totalCachedTokens > 0 ? { cacheReadInputTokens: totalCachedTokens } : {}),
                }
            }
        }
    )

    if (searchesTheWeb) {
        provider.webSearch = async (query, options) => {
            const found = await geminiWebSearch({
                client,
                query,
                model: options?.model ? resolveGeminiModel(options.model) : undefined,
                signal: options?.signal,
                onUsage: (usage) => searchUsage.add(usage),
            })
            return { text: found.text, sources: found.sources }
        }
    }
    return provider
}

export class GeminiProvider implements LLMProvider {
    public id = 'gemini'
    private provider: LLMProvider
    /** only set when the endpoint runs the Google Search tool (see geminiProvider) */
    declare webSearch?: LLMProvider['webSearch']

    constructor(apiKey?: string) {
        this.provider = geminiProvider(apiKey)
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
