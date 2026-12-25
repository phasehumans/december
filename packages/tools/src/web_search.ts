import { Tool, ToolExecuteContext, truncateOutput } from '@december/shared'
import { Type, type Static } from '@sinclair/typebox'

const webSearchSchema = Type.Object({
    query: Type.String({ description: 'The search query to look up on the internet.' }),
})

export type WebSearchInput = Static<typeof webSearchSchema>

export interface WebSearchHit {
    title: string
    url: string
    snippet: string
}

/** the search of a model provider: `LLMProvider.webSearch` in @december/providers */
type ProviderSearch = (
    query: string,
    options?: { signal?: AbortSignal; model?: string }
) => Promise<{ text: string; sources: Array<{ title?: string; url: string }> }>

const MAX_RESULTS = 10
const MAX_SNIPPET_CHARS = 500
const SEARCH_API_TIMEOUT_MS = 20_000
const READ_HINT = 'To read a page, call web_fetch with its URL.'

/** a signal that aborts with the tool's own signal or after `ms` */
const withTimeout = (signal: AbortSignal | undefined, ms: number) => {
    const controller = new AbortController()
    const timer = setTimeout(
        () => controller.abort(new Error(`timed out after ${ms / 1000} s`)),
        ms
    )
    const onStop = () => controller.abort()
    if (signal?.aborted) controller.abort()
    signal?.addEventListener('abort', onStop, { once: true })
    return {
        signal: controller.signal,
        done: () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', onStop)
        },
    }
}

const ENTITIES: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&#x27;': "'",
    '&nbsp;': ' ',
}

/** one line of plain text: a snippet can hold html marks around the matched words */
const plain = (value: unknown): string =>
    (typeof value === 'string' ? value : '')
        .replace(/<[^>]+>/g, '')
        .replace(/&(?:amp|lt|gt|quot|nbsp|#39|#x27);/g, (entity) => ENTITIES[entity] ?? entity)
        .replace(/\s+/g, ' ')
        .trim()

const hit = (data: { title: unknown; url: unknown; snippet: unknown }): WebSearchHit | null => {
    const url = typeof data.url === 'string' ? data.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) return null
    const snippet = plain(data.snippet)
    return {
        title: plain(data.title) || url,
        url,
        snippet:
            snippet.length > MAX_SNIPPET_CHARS
                ? `${snippet.slice(0, MAX_SNIPPET_CHARS)}...`
                : snippet,
    }
}

/** the usable results of an api answer: `pick` names the fields of one result */
const hitsOf = (
    list: unknown,
    pick: (item: any) => { title: unknown; url: unknown; snippet: unknown }
): WebSearchHit[] =>
    (Array.isArray(list) ? list : [])
        .map((item) => hit(pick(item)))
        .filter((found): found is WebSearchHit => found !== null)

const readJson = async (res: Response, name: string): Promise<any> => {
    if (!res.ok) {
        throw new Error(
            `${name} answered HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`
        )
    }
    return res.json()
}

interface SearchApi {
    name: string
    /** the environment variable that holds the key */
    envVar: string
    search: (query: string, key: string, signal: AbortSignal) => Promise<WebSearchHit[]>
}

// request shapes as in each api's public reference (read 2026-12)
export const SEARCH_APIS: SearchApi[] = [
    {
        name: 'Tavily',
        envVar: 'TAVILY_API_KEY',
        search: async (query, key, signal) => {
            const res = await fetch('https://api.tavily.com/search', {
                method: 'POST',
                headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, max_results: MAX_RESULTS }),
                signal,
            })
            const data = await readJson(res, 'Tavily')
            return hitsOf(data?.results, (r) => ({
                title: r?.title,
                url: r?.url,
                snippet: r?.content,
            }))
        },
    },
    {
        name: 'Brave Search',
        envVar: 'BRAVE_SEARCH_API_KEY',
        search: async (query, key, signal) => {
            const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${MAX_RESULTS}`
            const res = await fetch(url, {
                headers: { 'X-Subscription-Token': key, Accept: 'application/json' },
                signal,
            })
            const data = await readJson(res, 'Brave Search')
            return hitsOf(data?.web?.results, (r) => ({
                title: r?.title,
                url: r?.url,
                snippet: r?.description,
            }))
        },
    },
    {
        name: 'Exa',
        envVar: 'EXA_API_KEY',
        search: async (query, key, signal) => {
            const res = await fetch('https://api.exa.ai/search', {
                method: 'POST',
                headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    query,
                    type: 'auto',
                    numResults: MAX_RESULTS,
                    contents: { highlights: true },
                }),
                signal,
            })
            const data = await readJson(res, 'Exa')
            return hitsOf(data?.results, (r) => ({
                title: r?.title,
                url: r?.url,
                snippet: Array.isArray(r?.highlights)
                    ? r.highlights.join(' ... ')
                    : (r?.summary ?? r?.text),
            }))
        },
    },
]

/** the last source: the html page of DuckDuckGo, which needs no key */
const searchDuckDuckGo = async (query: string, signal: AbortSignal): Promise<WebSearchHit[]> => {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
    const res = await fetch(url, {
        headers: {
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5',
        },
        signal,
    })
    if (!res.ok) {
        throw new Error(
            `DuckDuckGo answered HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`
        )
    }

    const html = await res.text()
    const cheerio = await import('cheerio')
    const $ = cheerio.load(html)
    const results: WebSearchHit[] = []

    $('.result').each((_, el) => {
        const title = $(el).find('.result__title').text().trim()
        const snippet = $(el).find('.result__snippet').text().trim()
        let link = $(el).find('.result__url').attr('href') || ''

        if (link.startsWith('//')) {
            const parsedUrl = new URL('https:' + link)
            link = parsedUrl.searchParams.get('uddg') || `https:${link}`
        }

        const result = hit({ title, url: link, snippet })
        if (title && result) results.push(result)
    })
    // a robot check comes with HTTP 202 and no results: it is a block, not an empty answer
    if (results.length === 0 && (res.status === 202 || $('.anomaly-modal__modal').length > 0)) {
        throw new Error('it asked for a robot check and did not search')
    }
    return results
}

/** what the model does after a failed search, so it does not send the same search again */
const FAILED_HINT =
    'The search did not run, so this does not say that there are no results. Do not search again in this turn. ' +
    'If you know the URL, read it with web_fetch. If not, tell the user that web search does not work now.'

/** only the terminal reads these keys: a cloud session has no environment of the user */
const keyHint = (context: ToolExecuteContext) =>
    context.operations?.env?.get?.('HOME') || context.operations?.env?.get?.('USERPROFILE')
        ? ` To make it work, the user can set ${SEARCH_APIS.map((api) => api.envVar).join(', ')} (one is enough) and start December again.`
        : ''

const PROVIDER_SEARCH_NAMES: Record<string, string> = {
    anthropic: 'Claude web search',
    gemini: 'Gemini with Google Search',
    google: 'Gemini with Google Search',
    openai: 'OpenAI web search',
}

const header = (query: string, source: string, failures: string[]) =>
    `Search Results for "${query}":\nSource: ${source}\n` +
    (failures.length > 0 ? `Not used: ${failures.join('; ')}\n` : '') +
    '\n'

const formatHits = (hits: WebSearchHit[]) =>
    hits
        .slice(0, MAX_RESULTS)
        .map(
            (result, index) =>
                `${index + 1}. ${result.title}\n   URL: ${result.url}\n` +
                (result.snippet ? `   Snippet: ${result.snippet}\n` : '')
        )
        .join('\n')

const formatSources = (sources: Array<{ title?: string; url: string }>) =>
    sources
        .slice(0, MAX_RESULTS)
        .map((source, index) => {
            const title = plain(source.title)
            return title && title !== source.url
                ? `${index + 1}. ${title}\n   URL: ${source.url}\n`
                : `${index + 1}. ${source.url}\n`
        })
        .join('')

const reason = (error: unknown) =>
    (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 200)

export const WebSearchTool: Tool<WebSearchInput> = {
    name: 'web_search',
    description:
        'Searches the internet and returns the pages it found: title, URL and a short snippet for up to 10 results, or a short answer with its sources. ' +
        'Use it for current facts, versions, docs and error messages. To read a page it found, call web_fetch with the URL.',
    inputSchema: webSearchSchema,
    execute: async ({ query }, context: ToolExecuteContext) => {
        // why each source before the one that answered was not used
        const failures: string[] = []
        const stopped = () => Boolean(context.signal?.aborted)
        const finish = (body: string, source: string) =>
            truncateOutput(`${header(query, source, failures)}${body.trimEnd()}\n\n${READ_HINT}`)
                .text

        // 1. the session's model provider, when its endpoint has a search tool of its own
        const llm = context.agent?.llm
        const providerSearch: ProviderSearch | undefined =
            typeof llm?.webSearch === 'function' ? llm.webSearch.bind(llm) : undefined
        if (providerSearch) {
            const name = PROVIDER_SEARCH_NAMES[String(llm?.id)] ?? `${String(llm?.id)} web search`
            try {
                const found = await providerSearch(query, {
                    signal: context.signal,
                    model: context.agent?.modelOptions?.model,
                })
                const text = typeof found?.text === 'string' ? found.text.trim() : ''
                const sources = (Array.isArray(found?.sources) ? found.sources : []).filter(
                    (source) => typeof source?.url === 'string' && source.url
                )
                if (text || sources.length > 0) {
                    const list = formatSources(sources)
                    return finish(
                        [text, list ? `Sources:\n${list}` : ''].filter(Boolean).join('\n\n'),
                        name
                    )
                }
                failures.push(`${name} found nothing`)
            } catch (error) {
                if (stopped()) return 'Web search was stopped.'
                failures.push(`${name} failed (${reason(error)})`)
            }
        }

        // 2. a search api, when the user's environment holds its key
        for (const api of SEARCH_APIS) {
            const key = context.operations?.env?.get?.(api.envVar)?.trim()
            if (!key) continue
            const limit = withTimeout(context.signal, SEARCH_API_TIMEOUT_MS)
            try {
                const hits = await api.search(query, key, limit.signal)
                if (hits.length > 0) return finish(formatHits(hits), api.name)
                failures.push(`${api.name} found nothing`)
            } catch (error) {
                if (stopped()) return 'Web search was stopped.'
                failures.push(`${api.name} failed (${reason(limit.signal.reason ?? error)})`)
            } finally {
                limit.done()
            }
        }

        // 3. the scrape that needs no key: nothing gets worse with no provider search and no key
        const limit = withTimeout(context.signal, SEARCH_API_TIMEOUT_MS)
        try {
            const hits = await searchDuckDuckGo(query, limit.signal)
            if (hits.length > 0) return finish(formatHits(hits), 'DuckDuckGo')
            failures.push('DuckDuckGo found nothing')
        } catch (error) {
            if (stopped()) return 'Web search was stopped.'
            failures.push(`DuckDuckGo failed (${reason(limit.signal.reason ?? error)})`)
        } finally {
            limit.done()
        }

        const nothingFound = failures.every((failure) => failure.endsWith('found nothing'))
        return nothingFound
            ? `No search results found for "${query}".`
            : `Web search failed for "${query}": ${failures.join('; ')}.\n${FAILED_HINT}${keyHint(context)}`
    },
}
