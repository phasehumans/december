/** the tokens of web search calls, in the fields of a `usage` stream chunk */
export interface SearchUsage {
    promptTokens: number
    completionTokens: number
    cacheCreationInputTokens?: number
    cacheReadInputTokens?: number
    /** the model that searched: it can be smaller than the session's model */
    model?: string
    /** searches the provider ran: Anthropic charges each one on top of the tokens */
    webSearches?: number
}

/**
 * Web search tokens that no answer has reported yet. A search is one model call outside
 * the answer stream, and a `usage` chunk of the stream is the only usage path of a run:
 * the agent loop turns each one into AgentUsage, and the worker charges it. So the
 * provider keeps the search tokens here and sends them as one more `usage` chunk with
 * its next answer, just before that answer's own chunk.
 */
export const createSearchUsageLedger = () => {
    let pending: SearchUsage | null = null

    return {
        add(usage?: SearchUsage | null) {
            if (
                !usage ||
                (usage.promptTokens <= 0 && usage.completionTokens <= 0 && !usage.webSearches)
            ) {
                return
            }
            pending = {
                promptTokens: (pending?.promptTokens ?? 0) + usage.promptTokens,
                completionTokens: (pending?.completionTokens ?? 0) + usage.completionTokens,
                cacheCreationInputTokens:
                    (pending?.cacheCreationInputTokens ?? 0) +
                        (usage.cacheCreationInputTokens ?? 0) || undefined,
                cacheReadInputTokens:
                    (pending?.cacheReadInputTokens ?? 0) + (usage.cacheReadInputTokens ?? 0) ||
                    undefined,
                ...((usage.model ?? pending?.model)
                    ? { model: usage.model ?? pending?.model }
                    : {}),
                ...((pending?.webSearches ?? 0) + (usage.webSearches ?? 0)
                    ? { webSearches: (pending?.webSearches ?? 0) + (usage.webSearches ?? 0) }
                    : {}),
            }
        },
        /** the tokens to report now, or null: the ledger is empty after this */
        take(): SearchUsage | null {
            const usage = pending
            pending = null
            return usage
        },
    }
}

export type SearchUsageLedger = ReturnType<typeof createSearchUsageLedger>

/** a search answer (WebSearchResult) and the model it ran on */
export interface ProviderSearchOutcome {
    text: string
    sources: Array<{ title?: string; url: string }>
    /** the model the search ran on */
    model: string
}

/** adds a page to `sources` once, by its url */
export const addSource = (
    sources: Array<{ title?: string; url: string }>,
    source: { title?: unknown; url?: unknown }
) => {
    const url = typeof source.url === 'string' ? source.url.trim() : ''
    if (!url || sources.some((known) => known.url === url)) return
    const title = typeof source.title === 'string' ? source.title.trim() : ''
    sources.push(title ? { title, url } : { url })
}
