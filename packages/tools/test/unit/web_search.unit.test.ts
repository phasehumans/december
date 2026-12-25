import { afterEach, describe, expect, test } from 'bun:test'

import { WebSearchTool } from '../../src/web_search'
import { createMockContext } from '../mock-context'

import type { ToolExecuteContext } from '@december/shared'

const READ_HINT = 'To read a page, call web_fetch with its URL.'

const FAILED_HINT =
    'The search did not run, so this does not say that there are no results. Do not search again in this turn. ' +
    'If you know the URL, read it with web_fetch. If not, tell the user that web search does not work now.'

const DUCK_HTML = `
    <div class="result">
        <a class="result__title">Example Title</a>
        <a class="result__url" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com"></a>
        <div class="result__snippet">Example snippet text</div>
    </div>
`

interface SentRequest {
    url: string
    method: string
    headers: Record<string, string>
    body: any
}

const json = (data: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' }, ...init })

/** a session with these keys in its environment and, when given, a model provider */
const contextWith = (data: { env?: Record<string, string>; llm?: any; model?: string } = {}) => {
    const context = createMockContext()
    context.operations.env.get = (key: string) => data.env?.[key]
    if (data.llm) context.agent = { llm: data.llm, modelOptions: { model: data.model } }
    return context
}

describe('web_search', () => {
    const originalFetch = globalThis.fetch
    const sent: SentRequest[] = []

    /** answers each request by the host it goes to; a host with no answer fails the test */
    const mockFetch = (
        answers: Record<string, (request: SentRequest) => Response | Promise<Response>>
    ) => {
        globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
            const url = String(input)
            const request: SentRequest = {
                url,
                method: init.method ?? 'GET',
                headers: Object.fromEntries(new Headers(init.headers).entries()),
                body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
            }
            sent.push(request)
            const answer = answers[new URL(url).hostname]
            if (!answer) throw new Error(`no mock for ${url}`)
            return answer(request)
        }) as unknown as typeof fetch
    }

    const hosts = () => sent.map((request) => new URL(request.url).hostname)

    afterEach(() => {
        globalThis.fetch = originalFetch
        sent.length = 0
    })

    test('keeps its name and its query input, and no longer names one search engine', () => {
        expect(WebSearchTool.name).toBe('web_search')
        expect(WebSearchTool.inputSchema.required).toEqual(['query'])
        expect(Object.keys(WebSearchTool.inputSchema.properties)).toEqual(['query'])
        expect(WebSearchTool.description).not.toContain('DuckDuckGo')
        expect(WebSearchTool.description).toContain('web_fetch')
    })

    describe('1. the search of the model provider', () => {
        test('answers first, with the query, the stop signal and the session model', async () => {
            const calls: any[] = []
            const llm = {
                id: 'anthropic',
                webSearch: async (query: string, options: any) => {
                    calls.push({ query, options })
                    return {
                        text: 'Bun 1.3 was released in October 2026.',
                        sources: [
                            { title: 'Bun 1.3 notes', url: 'https://bun.sh/blog/bun-v1.3' },
                            { url: 'https://github.com/oven-sh/bun/releases' },
                        ],
                    }
                },
            }
            mockFetch({})
            const controller = new AbortController()
            const context: ToolExecuteContext = {
                ...contextWith({
                    llm,
                    model: 'claude-sonnet-5-5',
                    env: { TAVILY_API_KEY: 'tvly-key' },
                }),
                signal: controller.signal,
            }

            const result = await WebSearchTool.execute({ query: 'bun 1.3 release' }, context)

            expect(result).toBe(
                [
                    'Search Results for "bun 1.3 release":',
                    'Source: Claude web search',
                    '',
                    'Bun 1.3 was released in October 2026.',
                    '',
                    'Sources:',
                    '1. Bun 1.3 notes',
                    '   URL: https://bun.sh/blog/bun-v1.3',
                    '2. https://github.com/oven-sh/bun/releases',
                    '',
                    READ_HINT,
                ].join('\n')
            )
            expect(calls).toEqual([
                {
                    query: 'bun 1.3 release',
                    options: { signal: controller.signal, model: 'claude-sonnet-5-5' },
                },
            ])
            // the key and the scrape are not used when the provider answers
            expect(sent).toEqual([])
        })

        test('is called as a method of the provider', async () => {
            const llm = {
                id: 'gemini',
                answer: 'from this provider',
                async webSearch(this: any) {
                    return { text: this.answer, sources: [] }
                },
            }
            mockFetch({})
            const result = await WebSearchTool.execute({ query: 'q' }, contextWith({ llm }))
            expect(result).toContain('Source: Gemini with Google Search\n\nfrom this provider\n\n')
        })

        test('lists at most 10 sources', async () => {
            const llm = {
                id: 'openai',
                webSearch: async () => ({
                    text: 'Answer.',
                    sources: Array.from({ length: 14 }, (_, i) => ({
                        url: `https://example.com/${i}`,
                    })),
                }),
            }
            mockFetch({})
            const result = String(await WebSearchTool.execute({ query: 'q' }, contextWith({ llm })))
            expect(result).toContain('Source: OpenAI web search')
            expect(result).toContain('10. https://example.com/9')
            expect(result).not.toContain('https://example.com/10')
            expect(result).toEndWith(READ_HINT)
        })

        test('when it throws, the next source answers and the result says why', async () => {
            const llm = {
                id: 'anthropic',
                webSearch: async () => {
                    throw new Error('529 overloaded')
                },
            }
            mockFetch({
                'api.tavily.com': () =>
                    json({ results: [{ title: 'T', url: 'https://t.example', content: 'c' }] }),
            })

            const result = String(
                await WebSearchTool.execute(
                    { query: 'q' },
                    contextWith({ llm, env: { TAVILY_API_KEY: 'tvly-key' } })
                )
            )
            expect(result).toStartWith(
                'Search Results for "q":\nSource: Tavily\nNot used: Claude web search failed (529 overloaded)\n\n1. T\n'
            )
            expect(hosts()).toEqual(['api.tavily.com'])
        })

        test('when it finds nothing, the next source answers', async () => {
            const llm = { id: 'anthropic', webSearch: async () => ({ text: '  ', sources: [] }) }
            mockFetch({ 'html.duckduckgo.com': () => new Response(DUCK_HTML) })
            const result = String(await WebSearchTool.execute({ query: 'q' }, contextWith({ llm })))
            expect(result).toContain(
                'Source: DuckDuckGo\nNot used: Claude web search found nothing\n'
            )
            expect(result).toContain('1. Example Title')
        })

        test('a provider with no search of its own is skipped', async () => {
            mockFetch({ 'html.duckduckgo.com': () => new Response(DUCK_HTML) })
            for (const llm of [
                { id: 'kimi' },
                { id: 'anthropic', webSearch: undefined },
                { id: 'x', webSearch: 'yes' },
            ]) {
                const result = String(
                    await WebSearchTool.execute({ query: 'q' }, contextWith({ llm }))
                )
                expect(result).toStartWith(
                    'Search Results for "q":\nSource: DuckDuckGo\n\n1. Example Title'
                )
            }
        })

        test('a stopped run ends the search: no other source is tried', async () => {
            const controller = new AbortController()
            const llm = {
                id: 'anthropic',
                webSearch: async () => {
                    controller.abort()
                    throw new Error('aborted')
                },
            }
            mockFetch({})
            const context = {
                ...contextWith({ llm, env: { TAVILY_API_KEY: 'tvly-key' } }),
                signal: controller.signal,
            }
            expect(await WebSearchTool.execute({ query: 'q' }, context)).toBe(
                'Web search was stopped.'
            )
            expect(sent).toEqual([])
        })
    })

    describe('2. a search api key in the environment of the session', () => {
        test('Tavily: sends the key as a bearer token and reads title, url, content', async () => {
            mockFetch({
                'api.tavily.com': () =>
                    json({
                        query: 'q',
                        results: [
                            {
                                title: 'First',
                                url: 'https://a.example/1',
                                content: 'First snippet',
                                score: 0.9,
                            },
                            {
                                title: 'Second',
                                url: 'https://a.example/2',
                                content: 'Second snippet',
                            },
                        ],
                    }),
            })
            const result = await WebSearchTool.execute(
                { query: 'how to x' },
                contextWith({ env: { TAVILY_API_KEY: ' tvly-key ' } })
            )

            expect(sent).toEqual([
                {
                    url: 'https://api.tavily.com/search',
                    method: 'POST',
                    headers: {
                        authorization: 'Bearer tvly-key',
                        'content-type': 'application/json',
                    },
                    body: { query: 'how to x', max_results: 10 },
                },
            ])
            expect(result).toBe(
                [
                    'Search Results for "how to x":',
                    'Source: Tavily',
                    '',
                    '1. First',
                    '   URL: https://a.example/1',
                    '   Snippet: First snippet',
                    '',
                    '2. Second',
                    '   URL: https://a.example/2',
                    '   Snippet: Second snippet',
                    '',
                    READ_HINT,
                ].join('\n')
            )
        })

        test('Brave: sends the key in X-Subscription-Token and reads web.results', async () => {
            mockFetch({
                'api.search.brave.com': () =>
                    json({
                        web: {
                            results: [
                                {
                                    title: 'Brave <strong>hit</strong>',
                                    url: 'https://b.example/',
                                    description: 'It&#x27;s a <strong>match</strong> &amp; more',
                                },
                            ],
                        },
                    }),
            })
            const result = String(
                await WebSearchTool.execute(
                    { query: 'a b&c' },
                    contextWith({ env: { BRAVE_SEARCH_API_KEY: 'brave-key' } })
                )
            )

            expect(sent).toHaveLength(1)
            expect(sent[0]!.url).toBe(
                'https://api.search.brave.com/res/v1/web/search?q=a%20b%26c&count=10'
            )
            expect(sent[0]!.method).toBe('GET')
            expect(sent[0]!.headers['x-subscription-token']).toBe('brave-key')
            expect(result).toContain(
                'Source: Brave Search\n\n1. Brave hit\n   URL: https://b.example/\n'
            )
            expect(result).toContain("   Snippet: It's a match & more\n")
        })

        test('Exa: sends the key in x-api-key and reads the highlights', async () => {
            mockFetch({
                'api.exa.ai': () =>
                    json({
                        results: [
                            {
                                title: 'Exa hit',
                                url: 'https://e.example/',
                                highlights: ['one part', 'two part'],
                            },
                            {
                                title: null,
                                url: 'https://e.example/2',
                                text: 'full text of the page',
                            },
                        ],
                    }),
            })
            const result = String(
                await WebSearchTool.execute(
                    { query: 'q' },
                    contextWith({ env: { EXA_API_KEY: 'exa-key' } })
                )
            )

            expect(sent).toEqual([
                {
                    url: 'https://api.exa.ai/search',
                    method: 'POST',
                    headers: { 'x-api-key': 'exa-key', 'content-type': 'application/json' },
                    body: {
                        query: 'q',
                        type: 'auto',
                        numResults: 10,
                        contents: { highlights: true },
                    },
                },
            ])
            expect(result).toContain(
                'Source: Exa\n\n1. Exa hit\n   URL: https://e.example/\n   Snippet: one part ... two part\n'
            )
            // a result with no title shows its url
            expect(result).toContain(
                '2. https://e.example/2\n   URL: https://e.example/2\n   Snippet: full text of the page'
            )
        })

        test('with several keys the order is Tavily, Brave, Exa, and a failed one falls to the next', async () => {
            mockFetch({
                'api.tavily.com': () =>
                    new Response('bad key', { status: 401, statusText: 'Unauthorized' }),
                'api.search.brave.com': () => json({ web: { results: [] } }),
                'api.exa.ai': () =>
                    json({ results: [{ title: 'Exa hit', url: 'https://e.example/' }] }),
            })
            const result = String(
                await WebSearchTool.execute(
                    { query: 'q' },
                    contextWith({
                        env: {
                            EXA_API_KEY: 'exa-key',
                            BRAVE_SEARCH_API_KEY: 'brave-key',
                            TAVILY_API_KEY: 'tvly-key',
                        },
                    })
                )
            )
            expect(hosts()).toEqual(['api.tavily.com', 'api.search.brave.com', 'api.exa.ai'])
            expect(result).toStartWith(
                'Search Results for "q":\nSource: Exa\nNot used: Tavily failed (Tavily answered HTTP 401 Unauthorized); Brave Search found nothing\n\n1. Exa hit\n'
            )
        })

        test('a key that only this process holds is not used: the session must hold it', async () => {
            const before = process.env.TAVILY_API_KEY
            process.env.TAVILY_API_KEY = 'tvly-of-the-worker'
            try {
                mockFetch({ 'html.duckduckgo.com': () => new Response(DUCK_HTML) })
                // the cloud adapter answers undefined for every key
                const result = String(
                    await WebSearchTool.execute({ query: 'q' }, createMockContext())
                )
                expect(result).toContain('Source: DuckDuckGo')
                expect(hosts()).toEqual(['html.duckduckgo.com'])
            } finally {
                if (before === undefined) delete process.env.TAVILY_API_KEY
                else process.env.TAVILY_API_KEY = before
            }
        })
    })

    describe('3. the scrape, with no provider search and no key', () => {
        test('reads the DuckDuckGo html page', async () => {
            mockFetch({ 'html.duckduckgo.com': () => new Response(DUCK_HTML) })
            const result = await WebSearchTool.execute(
                { query: 'example search' },
                createMockContext()
            )

            expect(sent[0]!.url).toBe('https://html.duckduckgo.com/html/?q=example%20search')
            expect(result).toBe(
                [
                    'Search Results for "example search":',
                    'Source: DuckDuckGo',
                    '',
                    '1. Example Title',
                    '   URL: https://example.com',
                    '   Snippet: Example snippet text',
                    '',
                    READ_HINT,
                ].join('\n')
            )
        })

        test('lists at most 10 results and cuts a very long snippet', async () => {
            const many = Array.from(
                { length: 15 },
                (_, i) => `<div class="result"><a class="result__title">Title ${i + 1}</a>
                    <a class="result__url" href="https://example.com/${i + 1}"></a>
                    <div class="result__snippet">${i === 0 ? 'x'.repeat(900) : 'short'}</div></div>`
            ).join('')
            mockFetch({ 'html.duckduckgo.com': () => new Response(many) })
            const result = String(await WebSearchTool.execute({ query: 'q' }, createMockContext()))

            expect(result).toContain('10. Title 10\n   URL: https://example.com/10')
            expect(result).not.toContain('Title 11')
            expect(result).toContain(`   Snippet: ${'x'.repeat(500)}...\n`)
            expect(result).toEndWith(`\n\n${READ_HINT}`)
        })

        test('drops a result whose link is not a web address', async () => {
            mockFetch({
                'html.duckduckgo.com': () =>
                    new Response(
                        `<div class="result"><a class="result__title">Bad</a><a class="result__url" href="javascript:void(0)"></a></div>${DUCK_HTML}`
                    ),
            })
            const result = String(await WebSearchTool.execute({ query: 'q' }, createMockContext()))
            expect(result).not.toContain('Bad')
            expect(result).toContain('1. Example Title')
        })

        test('an http error is reported with its status', async () => {
            mockFetch({
                'html.duckduckgo.com': () =>
                    new Response('busy', { status: 503, statusText: 'Service Unavailable' }),
            })
            expect(await WebSearchTool.execute({ query: 'test' }, createMockContext())).toBe(
                `Web search failed for "test": DuckDuckGo failed (DuckDuckGo answered HTTP 503 Service Unavailable).\n${FAILED_HINT}`
            )
        })

        test('no results', async () => {
            mockFetch({ 'html.duckduckgo.com': () => new Response('<html><body></body></html>') })
            expect(
                await WebSearchTool.execute(
                    { query: 'nonexistent query 1234' },
                    createMockContext()
                )
            ).toBe('No search results found for "nonexistent query 1234".')
        })

        test('a robot check is a block, not an empty answer', async () => {
            const page = '<div class="anomaly-modal__modal">bots use DuckDuckGo too</div>'
            for (const status of [202, 200]) {
                mockFetch({ 'html.duckduckgo.com': () => new Response(page, { status }) })
                const result = String(
                    await WebSearchTool.execute({ query: 'q' }, createMockContext())
                )
                expect(result).toBe(
                    `Web search failed for "q": DuckDuckGo failed (it asked for a robot check and did not search).\n${FAILED_HINT}`
                )
                expect(result).not.toContain('No search results')
            }
        })

        test('in the terminal, a failed search names the keys that make it work', async () => {
            mockFetch({ 'html.duckduckgo.com': () => new Response('', { status: 202 }) })
            const result = String(
                await WebSearchTool.execute(
                    { query: 'q' },
                    contextWith({ env: { HOME: '/home/me' } })
                )
            )
            expect(result).toContain('TAVILY_API_KEY, BRAVE_SEARCH_API_KEY, EXA_API_KEY')
        })

        test('a network error is reported', async () => {
            mockFetch({
                'html.duckduckgo.com': () => {
                    throw new Error('Network timeout')
                },
            })
            expect(await WebSearchTool.execute({ query: 'test' }, createMockContext())).toBe(
                `Web search failed for "test": DuckDuckGo failed (Network timeout).\n${FAILED_HINT}`
            )
        })

        test('when every source fails, the result names each one', async () => {
            const llm = {
                id: 'anthropic',
                webSearch: async () => {
                    throw new Error('Claude answered without a web search.')
                },
            }
            mockFetch({
                'api.search.brave.com': () => new Response('', { status: 429 }),
                'html.duckduckgo.com': () => new Response('', { status: 202 }),
            })
            const result = await WebSearchTool.execute(
                { query: 'q' },
                contextWith({ llm, env: { BRAVE_SEARCH_API_KEY: 'brave-key' } })
            )
            expect(result).toBe(
                `Web search failed for "q": Claude web search failed (Claude answered without a web search.); Brave Search failed (Brave Search answered HTTP 429); DuckDuckGo failed (it asked for a robot check and did not search).\n${FAILED_HINT}`
            )
        })
    })
})
