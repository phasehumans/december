import { addSource, type ProviderSearchOutcome, type SearchUsage } from './usage.ts'

import type OpenAI from 'openai'

const SEARCH_TIMEOUT_MS = 90_000

// another model reads the answer as a tool result, so it is asked to be short and exact
const SEARCH_INSTRUCTIONS =
    'You are the web search step of a coding agent. Another model reads your answer as a tool result. ' +
    'Always search the web before you answer. Then give what the pages say about the query: ' +
    'names, versions, dates, commands and short quotes, each with the URL of its page. ' +
    'Be brief, add no advice and ask no questions. If the search finds nothing useful, say so.'

export interface OpenAISearchParse {
    text: string
    sources: Array<{ title?: string; url: string }>
    /** the answer holds a web search call or cites a page */
    searched: boolean
    /** the error of the response, when it failed */
    error?: string
}

/**
 * Reads a response that used the web search tool: the text of its messages and the pages
 * the text cites (the `url_citation` annotations), each page once.
 */
export const parseOpenAISearchResponse = (response: unknown): OpenAISearchParse => {
    const raw = (response ?? {}) as Record<string, any>
    const texts: string[] = []
    const sources: OpenAISearchParse['sources'] = []
    let searched = false

    for (const item of Array.isArray(raw.output) ? raw.output : []) {
        if (item?.type === 'web_search_call') {
            searched = true
            continue
        }
        if (item?.type !== 'message' || !Array.isArray(item.content)) continue
        for (const part of item.content) {
            if (part?.type !== 'output_text') continue
            if (typeof part.text === 'string' && part.text.trim()) texts.push(part.text.trim())
            for (const annotation of Array.isArray(part.annotations) ? part.annotations : []) {
                if (annotation?.type !== 'url_citation') continue
                searched = true
                addSource(sources, annotation)
            }
        }
    }

    const error = raw.error?.message || raw.error?.code
    return {
        text: texts.join('\n\n'),
        sources,
        searched,
        ...(typeof error === 'string' && error ? { error } : {}),
    }
}

/** the tokens of one response, in the fields of a `usage` stream chunk */
export const openaiSearchUsage = (usage: unknown): SearchUsage => {
    const raw = (usage ?? {}) as Record<string, any>
    const count = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)
    return {
        // cached tokens are part of the input tokens, reasoning tokens part of the output
        promptTokens: count(raw.input_tokens),
        completionTokens: count(raw.output_tokens),
        cacheReadInputTokens: count(raw.input_tokens_details?.cached_tokens) || undefined,
    }
}

export interface OpenAIWebSearchInput {
    client: OpenAI
    query: string
    /** the session's model, as the api takes it */
    model: string
    signal?: AbortSignal
    /** called with the tokens of the response, also of a search that fails after it */
    onUsage?: (usage: SearchUsage) => void
}

/**
 * One web search with OpenAI's own search tool, over the Responses API: the model searches
 * on OpenAI's side and answers with the pages it cites. Throws when no search ran or it
 * gave nothing, so the caller uses its next source.
 */
export const openaiWebSearch = async (
    data: OpenAIWebSearchInput
): Promise<ProviderSearchOutcome> => {
    const { client, model, signal, onUsage } = data
    const query = (data.query || '').trim()
    if (!query) throw new Error('The web search query is empty.')

    const response = await client.responses.create(
        {
            model,
            input: query,
            instructions: SEARCH_INSTRUCTIONS,
            tools: [{ type: 'web_search' }],
            // nothing is kept at openai
            store: false,
        },
        { signal, timeout: SEARCH_TIMEOUT_MS }
    )
    onUsage?.({ ...openaiSearchUsage(response?.usage), model })

    const parsed = parseOpenAISearchResponse(response)
    if (parsed.error) throw new Error(`OpenAI web search failed: ${parsed.error}`)
    if (!parsed.searched) {
        // an answer from memory is not a search: the caller uses its next source
        throw new Error('GPT answered without a web search.')
    }
    if (!parsed.text) throw new Error('OpenAI web search returned nothing.')
    return { text: parsed.text, sources: parsed.sources, model }
}
