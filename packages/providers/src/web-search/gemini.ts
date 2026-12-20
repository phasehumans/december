import { MODEL_CATALOG } from '../models.ts'

import { addSource, type ProviderSearchOutcome, type SearchUsage } from './usage.ts'

import type { GoogleGenAI } from '@google/genai'

const SEARCH_TIMEOUT_MS = 90_000

// another model reads the answer as a tool result, so it is asked to be short and exact
const SEARCH_INSTRUCTION =
    'You are the web search step of a coding agent. Another model reads your answer as a tool result. ' +
    'Always search with Google Search before you answer. Then give what the pages say about the query: ' +
    'names, versions, dates, commands and short quotes. ' +
    'Be brief, add no advice and ask no questions. If the search finds nothing useful, say so.'

// gemini ids with no google search tool: other inputs or outputs than text, or their own tools
const NO_SEARCH = /computer-use|omni|image|tts|live|embedding|customtools/

/** true for a Gemini text model: these take the google search tool */
export const geminiModelSearches = (model: string): boolean => {
    const id = model.toLowerCase().replace(/^google\//, '')
    return id.startsWith('gemini-') && !NO_SEARCH.test(id)
}

/**
 * The provider's small model for a search, read from the model catalog: the alias of
 * the newest Flash (it never names a model Google has retired), else the first Flash.
 */
export const smallGeminiModel = (): string | undefined => {
    const ids = (MODEL_CATALOG.providers.google?.models ?? []).map((model) => model.id)
    return (
        ids.find((id) => id === 'gemini-flash-latest') ??
        ids.find((id) => id.includes('flash') && geminiModelSearches(id))
    )
}

/** the model of a search: the session's model when it can search, else the small one */
export const pickGeminiSearchModel = (sessionModel?: string): string | null => {
    for (const candidate of [sessionModel, smallGeminiModel()]) {
        if (candidate && geminiModelSearches(candidate)) {
            return candidate.replace(/^google\//, '')
        }
    }
    return null
}

export interface GeminiSearchParse {
    text: string
    sources: Array<{ title?: string; url: string }>
    /** the answer is grounded: it names a search query or a page */
    searched: boolean
    finishReason?: string
}

/**
 * Reads a generateContent answer that used Google Search: the text parts (not the
 * thoughts) and the pages of the grounding chunks. A chunk's url is Google's redirect
 * link to the page and its title is often the site name; both go on as they are.
 */
export const parseGeminiSearchResponse = (response: unknown): GeminiSearchParse => {
    const candidate = (response as any)?.candidates?.[0]
    const parts: any[] = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
    const text = parts
        .filter((part) => typeof part?.text === 'string' && !part.thought)
        .map((part) => part.text)
        .join('')
        .trim()

    const grounding = candidate?.groundingMetadata
    const sources: GeminiSearchParse['sources'] = []
    for (const chunk of Array.isArray(grounding?.groundingChunks)
        ? grounding.groundingChunks
        : []) {
        addSource(sources, { url: chunk?.web?.uri, title: chunk?.web?.title })
    }
    const queries = Array.isArray(grounding?.webSearchQueries) ? grounding.webSearchQueries : []

    return {
        text,
        sources,
        searched: sources.length > 0 || queries.length > 0,
        ...(typeof candidate?.finishReason === 'string'
            ? { finishReason: candidate.finishReason }
            : {}),
    }
}

/** the tokens of one answer, in the fields of a `usage` stream chunk */
export const geminiSearchUsage = (usageMetadata: unknown): SearchUsage => {
    const raw = (usageMetadata ?? {}) as Record<string, unknown>
    const count = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)
    return {
        // the pages the search read come back to the model as input tokens of their own
        promptTokens: count(raw.promptTokenCount) + count(raw.toolUsePromptTokenCount),
        completionTokens: count(raw.candidatesTokenCount) + count(raw.thoughtsTokenCount),
        cacheReadInputTokens: count(raw.cachedContentTokenCount) || undefined,
    }
}

export interface GeminiWebSearchInput {
    client: GoogleGenAI
    query: string
    /** the session's model */
    model?: string
    signal?: AbortSignal
    /** called with the tokens of the answer, also of a search that fails after it */
    onUsage?: (usage: SearchUsage) => void
}

/**
 * One web search with Gemini's Google Search tool: the model searches on Google's side
 * and answers with the pages it used. Throws when no search ran or it gave nothing.
 */
export const geminiWebSearch = async (
    data: GeminiWebSearchInput
): Promise<ProviderSearchOutcome> => {
    const { client, query, signal, onUsage } = data
    const model = pickGeminiSearchModel(data.model)
    if (!model) throw new Error('No Gemini model with Google Search is known.')

    const response = await client.models.generateContent({
        model,
        contents: query,
        config: {
            systemInstruction: SEARCH_INSTRUCTION,
            tools: [{ googleSearch: {} }],
            abortSignal: signal,
            httpOptions: { timeout: SEARCH_TIMEOUT_MS },
        },
    })
    onUsage?.({ ...geminiSearchUsage(response?.usageMetadata), model })

    const parsed = parseGeminiSearchResponse(response)
    if (!parsed.searched) {
        // an answer from memory is not a search: the caller uses its next source
        throw new Error('Gemini answered without a Google search.')
    }
    if (!parsed.text && parsed.sources.length === 0) {
        throw new Error(
            parsed.finishReason && parsed.finishReason !== 'STOP'
                ? `Gemini search stopped: ${parsed.finishReason}.`
                : 'Gemini search returned nothing.'
        )
    }
    return { text: parsed.text, sources: parsed.sources, model }
}
