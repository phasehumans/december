// runs in its own bun process (see package.json): the integration tests replace the anthropic
// and google sdks with mock.module, and these tests need the real classes (APIError, the
// base url of the client).
import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI } from '@google/genai'
import { afterEach, describe, expect, it } from 'bun:test'

import { createByokProvider } from '../../src/byok'
import { MODEL_CATALOG } from '../../src/models'
import { anthropicProvider, AnthropicProvider } from '../../src/providers/anthropic'
import { geminiProvider, GeminiProvider, isGeminiApi } from '../../src/providers/gemini'
import {
    ANTHROPIC_BASIC_SEARCH_TOOL,
    ANTHROPIC_SEARCH_TOOL,
    anthropicSearchToolFor,
    anthropicWebSearch,
    parseAnthropicSearchBlocks,
    pickAnthropicSearchModel,
    smallAnthropicModel,
} from '../../src/web-search/anthropic'
import {
    geminiModelSearches,
    geminiWebSearch,
    parseGeminiSearchResponse,
    pickGeminiSearchModel,
    smallGeminiModel,
} from '../../src/web-search/gemini'
import { createSearchUsageLedger } from '../../src/web-search/usage'

import type { ProviderStreamChunk } from '../../src/types'
import type { SearchUsage } from '../../src/web-search/usage'

const collect = async (stream: AsyncGenerator<ProviderStreamChunk>) => {
    const chunks: ProviderStreamChunk[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
}

/* ------------------------------ claude ------------------------------ */

const searchResult = (url: string, title: string) => ({
    type: 'web_search_result',
    url,
    title,
    encrypted_content: 'enc',
    page_age: null,
})

const citation = (url: string, title: string) => ({
    type: 'web_search_result_location',
    url,
    title,
    cited_text: 'quote',
    encrypted_index: 'idx',
})

// the blocks of one answer of the Messages API with the server search tool
const CLAUDE_ANSWER_BLOCKS = [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: 'I will search for the release.', citations: null },
    { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'bun 1.3' } },
    {
        type: 'web_search_tool_result',
        tool_use_id: 'srvtoolu_1',
        content: [
            searchResult('https://bun.sh/blog/bun-v1.3', 'Bun 1.3'),
            searchResult('https://github.com/oven-sh/bun/releases', 'Releases'),
            searchResult('https://news.example.com/bun', 'Bun news'),
        ],
    },
    { type: 'text', text: 'Bun 1.3 shipped ', citations: null },
    {
        type: 'text',
        text: 'in October 2026',
        citations: [citation('https://github.com/oven-sh/bun/releases', 'Releases')],
    },
    { type: 'text', text: '.', citations: null },
]

const claudeMessage = (overrides: Record<string, unknown> = {}) => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: CLAUDE_ANSWER_BLOCKS,
    stop_reason: 'end_turn',
    container: null,
    usage: {
        input_tokens: 9000,
        output_tokens: 300,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 },
    },
    ...overrides,
})

/** a client that answers `messages.create` from a list, one answer per call */
const claudeClient = (answers: Array<Record<string, unknown> | Error>) => {
    const calls: Array<{ body: any; options: any }> = []
    const client = {
        baseURL: 'https://api.anthropic.com',
        apiKey: 'sk-ant-api03-test',
        authToken: null,
        messages: {
            create: async (body: any, options: any) => {
                calls.push({ body: structuredClone(body), options })
                const answer = answers[Math.min(calls.length - 1, answers.length - 1)]
                if (answer instanceof Error) throw answer
                return answer
            },
        },
    }
    return { client: client as unknown as Anthropic, calls }
}

describe('parseAnthropicSearchBlocks', () => {
    it('reads the text after the last search and the pages, the cited ones first', () => {
        expect(parseAnthropicSearchBlocks(CLAUDE_ANSWER_BLOCKS)).toEqual({
            text: 'Bun 1.3 shipped in October 2026.',
            sources: [
                { title: 'Releases', url: 'https://github.com/oven-sh/bun/releases' },
                { title: 'Bun 1.3', url: 'https://bun.sh/blog/bun-v1.3' },
                { title: 'Bun news', url: 'https://news.example.com/bun' },
            ],
            searched: true,
        })
    })

    it('reads a failed search: its content is an object with an error code, not a list', () => {
        const parsed = parseAnthropicSearchBlocks([
            { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} },
            {
                type: 'web_search_tool_result',
                tool_use_id: 's1',
                content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
            },
            { type: 'text', text: 'I could not search.' },
        ])
        expect(parsed).toEqual({
            text: 'I could not search.',
            sources: [],
            searched: true,
            errorCode: 'max_uses_exceeded',
        })
    })

    it('has no error code when another search of the same answer worked', () => {
        const parsed = parseAnthropicSearchBlocks([
            {
                type: 'web_search_tool_result',
                content: { type: 'web_search_tool_result_error', error_code: 'too_many_requests' },
            },
            { type: 'web_search_tool_result', content: [searchResult('https://a.example/', 'A')] },
            { type: 'text', text: 'Found it.' },
        ])
        expect(parsed.errorCode).toBeUndefined()
        expect(parsed.sources).toEqual([{ title: 'A', url: 'https://a.example/' }])
    })

    it('keeps the text before the search when nothing came after it', () => {
        const parsed = parseAnthropicSearchBlocks([
            { type: 'text', text: 'Searching now.' },
            { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} },
            { type: 'web_search_tool_result', content: [searchResult('https://a.example/', '')] },
        ])
        expect(parsed.text).toBe('Searching now.')
        expect(parsed.sources).toEqual([{ url: 'https://a.example/' }])
    })

    it('an answer from memory is not a search', () => {
        const parsed = parseAnthropicSearchBlocks([{ type: 'text', text: 'From memory: 1.2.' }])
        expect(parsed).toEqual({ text: 'From memory: 1.2.', sources: [], searched: false })
    })

    it('takes blocks it does not know and values that are not blocks', () => {
        const parsed = parseAnthropicSearchBlocks([
            null,
            'text',
            { type: 'bash_code_execution_tool_result', content: { stdout: 'filtered' } },
            { type: 'text', text: 'Answer.', citations: [{ type: 'char_location' }, null] },
        ])
        expect(parsed).toEqual({ text: 'Answer.', sources: [], searched: false })
    })
})

describe('the model of a Claude search', () => {
    it('uses the newer tool from Claude 4.6 on and the basic tool before', () => {
        for (const model of [
            'claude-opus-5-5',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
            'claude-fable-5-2',
            'claude-opus-4-6',
            'claude-sonnet-4.6',
            'anthropic/claude-opus-4-8',
        ]) {
            expect(anthropicSearchToolFor(model)).toBe(ANTHROPIC_SEARCH_TOOL)
        }
        for (const model of [
            'claude-haiku-4-5',
            'claude-sonnet-4-5',
            'claude-opus-4-5',
            'claude-sonnet-4-20250514',
            'claude-3-7-sonnet-20250219',
            'claude-3-5-haiku-20241022',
        ]) {
            expect(anthropicSearchToolFor(model)).toBe(ANTHROPIC_BASIC_SEARCH_TOOL)
        }
        for (const model of [
            'claude-3-opus-20240229',
            'claude-3-haiku-20240307',
            'gpt-5.5',
            'december-auto',
        ]) {
            expect(anthropicSearchToolFor(model)).toBeNull()
        }
    })

    it('the small model is a Haiku from the model catalog', () => {
        const small = smallAnthropicModel()
        const catalog = MODEL_CATALOG.providers.anthropic!.models.map((model) =>
            model.id.replace('.', '-')
        )
        expect(small).toBeDefined()
        expect(catalog).toContain(small!)
        expect(small).toMatch(/^claude-haiku-/)
        // the newest one: no other Haiku of the catalog has a higher version
        expect(small).toBe('claude-haiku-5-5')
    })

    it('keeps the session model when it can search, else takes the small model', () => {
        expect(pickAnthropicSearchModel('claude-opus-5-5')).toEqual({
            model: 'claude-opus-5-5',
            tool: ANTHROPIC_SEARCH_TOOL,
        })
        expect(pickAnthropicSearchModel('claude-haiku-4.5')).toEqual({
            model: 'claude-haiku-4-5',
            tool: ANTHROPIC_BASIC_SEARCH_TOOL,
        })
        for (const model of [undefined, 'claude-3-opus-20240229', 'december-auto']) {
            expect(pickAnthropicSearchModel(model)).toEqual({
                model: smallAnthropicModel()!,
                tool: ANTHROPIC_SEARCH_TOOL,
            })
        }
    })
})

describe('anthropicWebSearch', () => {
    it('sends one request with the server search tool on the session model', async () => {
        const { client, calls } = claudeClient([claudeMessage()])
        const controller = new AbortController()
        const usage: SearchUsage[] = []

        const found = await anthropicWebSearch({
            client,
            query: 'bun 1.3 release',
            model: 'claude-sonnet-5-5',
            signal: controller.signal,
            onUsage: (tokens) => usage.push(tokens),
        })

        expect(found).toEqual({
            text: 'Bun 1.3 shipped in October 2026.',
            sources: [
                { title: 'Releases', url: 'https://github.com/oven-sh/bun/releases' },
                { title: 'Bun 1.3', url: 'https://bun.sh/blog/bun-v1.3' },
                { title: 'Bun news', url: 'https://news.example.com/bun' },
            ],
            model: 'claude-sonnet-5-5',
        })
        expect(calls).toHaveLength(1)
        const { body, options } = calls[0]!
        expect(body.model).toBe('claude-sonnet-5-5')
        expect(body.messages).toEqual([{ role: 'user', content: 'bun 1.3 release' }])
        expect(body.tools).toEqual([
            { type: 'web_search_20260318', name: 'web_search', max_uses: 3 },
        ])
        expect(body.output_config).toEqual({ effort: 'low' })
        expect(body.max_tokens).toBe(16000)
        expect(typeof body.system).toBe('string')
        // one plain answer: no stream, no forced tool choice, no thinking setting
        expect(body.stream).toBeUndefined()
        expect(body.tool_choice).toBeUndefined()
        expect(body.thinking).toBeUndefined()
        expect(options.signal).toBe(controller.signal)
        // the model and the search count go with the tokens, for the usage row
        expect(usage).toEqual([
            {
                promptTokens: 9000,
                completionTokens: 300,
                cacheCreationInputTokens: undefined,
                cacheReadInputTokens: undefined,
                model: 'claude-sonnet-5-5',
                webSearches: 1,
            },
        ])
    })

    it('an older model gets the basic tool, no effort and its smaller output cap', async () => {
        const { client, calls } = claudeClient([claudeMessage()])
        const found = await anthropicWebSearch({ client, query: 'q', model: 'claude-haiku-4-5' })
        expect(found.model).toBe('claude-haiku-4-5')
        expect(calls[0]!.body.tools[0].type).toBe('web_search_20250305')
        expect(calls[0]!.body.output_config).toBeUndefined()
        expect(calls[0]!.body.max_tokens).toBe(8192)
    })

    it('a session model with no search tool runs the search on the small model', async () => {
        const { client, calls } = claudeClient([claudeMessage()])
        const found = await anthropicWebSearch({
            client,
            query: 'q',
            model: 'claude-3-opus-20240229',
        })
        expect(found.model).toBe(smallAnthropicModel()!)
        expect(calls[0]!.body.model).toBe(smallAnthropicModel()!)
    })

    it('continues a paused turn with the answer as it is and the same container', async () => {
        const paused = claudeMessage({
            content: [
                { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } },
            ],
            stop_reason: 'pause_turn',
            container: { id: 'container_1', expires_at: '2026-12-16T00:00:00Z' },
            usage: {
                input_tokens: 100,
                output_tokens: 20,
                server_tool_use: { web_search_requests: 1 },
            },
        })
        const { client, calls } = claudeClient([paused, claudeMessage()])
        const usage: SearchUsage[] = []

        const found = await anthropicWebSearch({
            client,
            query: 'q',
            model: 'claude-opus-5-5',
            onUsage: (tokens) => usage.push(tokens),
        })

        expect(found.text).toBe('Bun 1.3 shipped in October 2026.')
        expect(calls).toHaveLength(2)
        expect(calls[0]!.body.container).toBeUndefined()
        expect(calls[1]!.body.container).toBe('container_1')
        expect(calls[1]!.body.messages).toEqual([
            { role: 'user', content: 'q' },
            { role: 'assistant', content: paused.content },
        ])
        // the tokens of both answers are reported
        expect(usage.map((tokens) => tokens.promptTokens)).toEqual([100, 9000])
    })

    it('stops continuing a turn that never ends', async () => {
        const paused = claudeMessage({
            content: [
                {
                    type: 'web_search_tool_result',
                    content: [searchResult('https://a.example/', 'A')],
                },
            ],
            stop_reason: 'pause_turn',
        })
        const { client, calls } = claudeClient([paused])
        const found = await anthropicWebSearch({ client, query: 'q', model: 'claude-opus-5-5' })
        expect(calls).toHaveLength(4)
        expect(found.sources).toEqual([{ title: 'A', url: 'https://a.example/' }])
    })

    it('throws when the model answers without a search, after the tokens are reported', async () => {
        const { client } = claudeClient([
            claudeMessage({
                content: [{ type: 'text', text: 'From memory.' }],
                usage: {
                    input_tokens: 50,
                    output_tokens: 5,
                    server_tool_use: { web_search_requests: 0 },
                },
            }),
        ])
        const usage: SearchUsage[] = []
        await expect(
            anthropicWebSearch({
                client,
                query: 'q',
                model: 'claude-opus-5-5',
                onUsage: (t) => usage.push(t),
            })
        ).rejects.toThrow('Claude answered without a web search.')
        expect(usage).toHaveLength(1)
        expect(usage[0]!.promptTokens).toBe(50)
    })

    it('throws the error code of a search that failed', async () => {
        const { client } = claudeClient([
            claudeMessage({
                content: [
                    {
                        type: 'web_search_tool_result',
                        content: {
                            type: 'web_search_tool_result_error',
                            error_code: 'too_many_requests',
                        },
                    },
                    { type: 'text', text: 'The search is not available.' },
                ],
            }),
        ])
        await expect(
            anthropicWebSearch({ client, query: 'q', model: 'claude-opus-5-5' })
        ).rejects.toThrow('Claude web search failed: too_many_requests.')
    })

    it('throws on a refusal', async () => {
        const { client } = claudeClient([claudeMessage({ content: [], stop_reason: 'refusal' })])
        await expect(
            anthropicWebSearch({ client, query: 'q', model: 'claude-opus-5-5' })
        ).rejects.toThrow('Claude declined this search.')
    })

    it('tries the basic tool once when the api refuses the newer one', async () => {
        const badRequest = Anthropic.APIError.generate(
            400,
            {
                type: 'error',
                error: { type: 'invalid_request_error', message: 'unknown tool type' },
            },
            'unknown tool type',
            new Headers()
        )
        expect(badRequest).toBeInstanceOf(Anthropic.BadRequestError)
        const { client, calls } = claudeClient([badRequest, claudeMessage()])

        const found = await anthropicWebSearch({ client, query: 'q', model: 'claude-opus-5-5' })

        expect(found.text).toBe('Bun 1.3 shipped in October 2026.')
        expect(calls.map((call) => call.body.tools[0].type)).toEqual([
            'web_search_20260318',
            'web_search_20250305',
        ])
    })

    it('does not retry another error, and not a refused basic tool', async () => {
        const overloaded = claudeClient([new Error('529 overloaded')])
        await expect(
            anthropicWebSearch({ client: overloaded.client, query: 'q', model: 'claude-opus-5-5' })
        ).rejects.toThrow('529 overloaded')
        expect(overloaded.calls).toHaveLength(1)

        const badRequest = Anthropic.APIError.generate(400, {}, 'bad', new Headers())
        const basic = claudeClient([badRequest])
        await expect(
            anthropicWebSearch({ client: basic.client, query: 'q', model: 'claude-haiku-4-5' })
        ).rejects.toThrow()
        expect(basic.calls).toHaveLength(1)
    })
})

describe('anthropicProvider.webSearch', () => {
    const saved = { ...process.env }
    afterEach(() => {
        for (const key of [
            'ANTHROPIC_BASE_URL',
            'ANTHROPIC_AUTH_TOKEN',
            'CLAUDE_CODE_OAUTH_TOKEN',
        ]) {
            if (saved[key] === undefined) delete process.env[key]
            else process.env[key] = saved[key]
        }
    })

    it("is there on Anthropic's own api with an api key", () => {
        expect(typeof anthropicProvider(undefined, 'sk-ant-api03-test').webSearch).toBe('function')
        expect(
            typeof anthropicProvider('https://api.anthropic.com', 'sk-ant-api03-test').webSearch
        ).toBe('function')
        expect(typeof new AnthropicProvider('sk-ant-api03-test').webSearch).toBe('function')
        expect(
            typeof createByokProvider({ provider: 'anthropic', apiKey: 'sk-ant-api03-test' })
                .webSearch
        ).toBe('function')
    })

    it('is absent on a compatible api, a gateway and a custom base url', () => {
        expect(anthropicProvider('https://api.kimi.com/coding', 'key').webSearch).toBeUndefined()
        expect(
            anthropicProvider('https://gateway.example.com/anthropic', 'sk-ant-api03-test')
                .webSearch
        ).toBeUndefined()
        expect('webSearch' in anthropicProvider('http://localhost:4000', 'key')).toBe(false)
        expect(new AnthropicProvider('http://localhost', 'test-key').webSearch).toBeUndefined()
        expect(
            createByokProvider({ provider: 'kimi', apiKey: 'kimi-key' }).webSearch
        ).toBeUndefined()
        expect(
            createByokProvider({ provider: 'thinkingmachines', apiKey: 'tm-key' }).webSearch
        ).toBeUndefined()
    })

    it('is absent when the environment moves the client to another endpoint', () => {
        process.env.ANTHROPIC_BASE_URL = 'https://litellm.example.com'
        expect(anthropicProvider(undefined, 'sk-ant-api03-test').webSearch).toBeUndefined()
    })

    it('is absent on a sign-in token', () => {
        expect(anthropicProvider(undefined, 'sk-ant-oat01-token').webSearch).toBeUndefined()
        expect(anthropicProvider(undefined, 'Bearer token').webSearch).toBeUndefined()
        expect(
            anthropicProvider(undefined, 'sk-ant-api03-test', {
                'anthropic-beta': 'claude-code-20250219,oauth-2024-06-20',
            }).webSearch
        ).toBeUndefined()

        process.env.ANTHROPIC_AUTH_TOKEN = 'token-from-env'
        expect(anthropicProvider(undefined, undefined).webSearch).toBeUndefined()
        expect(anthropicProvider(undefined, 'sk-ant-api03-test').webSearch).toBeUndefined()
    })

    it('is absent with no key, and for a client whose endpoint or key cannot be read', () => {
        expect(anthropicProvider(undefined, undefined).webSearch).toBeUndefined()
        const bare: any = { messages: { create: async () => claudeMessage() } }
        expect(anthropicProvider(undefined, 'sk-ant-api03-test', bare).webSearch).toBeUndefined()
        const noKey: any = { ...bare, baseURL: 'https://api.anthropic.com' }
        expect(anthropicProvider(undefined, undefined, noKey).webSearch).toBeUndefined()
    })

    /** a client for both calls: a search answer, and the stream events of a chat answer */
    const searchAndChatClient = (searchAnswer: Record<string, unknown>) => {
        const searchCalls: any[] = []
        const client: any = {
            baseURL: 'https://api.anthropic.com',
            apiKey: 'sk-ant-api03-test',
            authToken: null,
            messages: {
                create: async (body: any) => {
                    if (!body.stream) {
                        searchCalls.push(body)
                        return searchAnswer
                    }
                    return (async function* () {
                        yield {
                            type: 'message_start',
                            message: {
                                usage: { input_tokens: 1200, cache_read_input_tokens: 800 },
                            },
                        }
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: '' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'text_delta', text: 'Done.' },
                        }
                        yield {
                            type: 'message_delta',
                            delta: { stop_reason: 'end_turn' },
                            usage: { output_tokens: 40 },
                        }
                    })()
                },
            },
        }
        return { client, searchCalls }
    }

    it('searches on the session model and reports the search tokens with the next answer', async () => {
        const { client, searchCalls } = searchAndChatClient(claudeMessage())
        const provider = anthropicProvider(undefined, undefined, client)

        const found = await provider.webSearch!('bun 1.3', { model: 'anthropic/claude-sonnet-5.5' })
        // the tool gets the contract of LLMProvider.webSearch: text and sources only
        expect(Object.keys(found)).toEqual(['text', 'sources'])
        expect(found.text).toBe('Bun 1.3 shipped in October 2026.')
        expect(searchCalls[0].model).toBe('claude-sonnet-5-5')

        const usageOf = async () =>
            (
                await collect(provider.stream([{ role: 'user', content: 'go on' }], [], 'system'))
            ).filter((chunk) => chunk.type === 'usage')

        // the search tokens first, then the answer's own chunk: the last one is the context size
        expect(await usageOf()).toEqual([
            {
                type: 'usage',
                promptTokens: 9000,
                completionTokens: 300,
                cacheCreationInputTokens: undefined,
                cacheReadInputTokens: undefined,
                promptTokensExcludeCache: true,
                kind: 'search',
                model: 'claude-sonnet-5-5',
                webSearches: 1,
            },
            {
                type: 'usage',
                promptTokens: 1200,
                completionTokens: 40,
                cacheCreationInputTokens: undefined,
                cacheReadInputTokens: 800,
                promptTokensExcludeCache: true,
            },
        ])
        // reported once
        expect(await usageOf()).toHaveLength(1)
    })

    it('reports the tokens of two searches together, also of a search that failed', async () => {
        const { client } = searchAndChatClient(
            claudeMessage({
                content: [{ type: 'text', text: 'From memory.' }],
                usage: {
                    input_tokens: 70,
                    output_tokens: 7,
                    server_tool_use: { web_search_requests: 0 },
                },
            })
        )
        const provider = anthropicProvider(undefined, undefined, client)
        await expect(provider.webSearch!('q', { model: 'claude-opus-5-5' })).rejects.toThrow()
        await expect(provider.webSearch!('q2', { model: 'claude-opus-5-5' })).rejects.toThrow()

        const usage = (await collect(provider.stream([{ role: 'user', content: 'hi' }]))).filter(
            (chunk) => chunk.type === 'usage'
        )
        expect(usage).toHaveLength(2)
        expect(usage[0]).toMatchObject({ promptTokens: 140, completionTokens: 14 })
    })

    it('a copy of the provider with another id keeps the search and its token count', async () => {
        const { client } = searchAndChatClient(claudeMessage())
        const provider = { ...anthropicProvider(undefined, undefined, client), id: 'renamed' }
        await provider.webSearch!('q', { model: 'claude-opus-5-5' })
        const usage = (await collect(provider.stream([{ role: 'user', content: 'hi' }]))).filter(
            (chunk) => chunk.type === 'usage'
        )
        expect(usage).toHaveLength(2)
    })
})

/* ------------------------------ gemini ------------------------------ */

const geminiAnswer = (overrides: Record<string, unknown> = {}) => ({
    candidates: [
        {
            content: {
                role: 'model',
                parts: [
                    { text: 'planning the search', thought: true },
                    { text: 'Bun 1.3 shipped ' },
                    { text: 'in October 2026.' },
                ],
            },
            finishReason: 'STOP',
            groundingMetadata: {
                webSearchQueries: ['bun 1.3 release date'],
                groundingChunks: [
                    {
                        web: {
                            uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                            title: 'bun.sh',
                        },
                    },
                    {
                        web: {
                            uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def',
                            title: 'github.com',
                        },
                    },
                    {
                        web: {
                            uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                            title: 'bun.sh',
                        },
                    },
                    { retrievedContext: { uri: 'gs://bucket/doc' } },
                ],
                groundingSupports: [],
            },
        },
    ],
    usageMetadata: {
        promptTokenCount: 40,
        toolUsePromptTokenCount: 5000,
        candidatesTokenCount: 120,
        thoughtsTokenCount: 60,
        totalTokenCount: 5220,
    },
    ...overrides,
})

const geminiClient = (answer: Record<string, unknown> | Error) => {
    const calls: any[] = []
    const client: any = {
        vertexai: false,
        apiClient: { getBaseUrl: () => 'https://generativelanguage.googleapis.com/' },
        models: {
            generateContent: async (params: any) => {
                calls.push(params)
                if (answer instanceof Error) throw answer
                return answer
            },
            generateContentStream: async () =>
                (async function* () {
                    yield {
                        candidates: [{ content: { parts: [{ text: 'Done.' }] } }],
                        usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 30 },
                    }
                })(),
        },
    }
    return { client: client as GoogleGenAI, calls }
}

describe('parseGeminiSearchResponse', () => {
    it('reads the text without the thoughts, and the pages of the grounding chunks once', () => {
        expect(parseGeminiSearchResponse(geminiAnswer())).toEqual({
            text: 'Bun 1.3 shipped in October 2026.',
            sources: [
                {
                    title: 'bun.sh',
                    url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                },
                {
                    title: 'github.com',
                    url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def',
                },
            ],
            searched: true,
            finishReason: 'STOP',
        })
    })

    it('an answer with no grounding is not a search', () => {
        const parsed = parseGeminiSearchResponse({
            candidates: [{ content: { parts: [{ text: 'From memory.' }] }, finishReason: 'STOP' }],
        })
        expect(parsed).toEqual({
            text: 'From memory.',
            sources: [],
            searched: false,
            finishReason: 'STOP',
        })
    })

    it('a search with queries and no page still counts as a search', () => {
        const parsed = parseGeminiSearchResponse({
            candidates: [
                {
                    content: { parts: [{ text: 'Nothing found.' }] },
                    groundingMetadata: { webSearchQueries: ['x'] },
                },
            ],
        })
        expect(parsed.searched).toBe(true)
        expect(parsed.sources).toEqual([])
    })

    it('takes an empty or odd answer', () => {
        for (const response of [
            undefined,
            null,
            {},
            { candidates: [] },
            { candidates: [{ finishReason: 'SAFETY' }] },
        ]) {
            const parsed = parseGeminiSearchResponse(response)
            expect(parsed.text).toBe('')
            expect(parsed.sources).toEqual([])
            expect(parsed.searched).toBe(false)
        }
    })
})

describe('the model of a Gemini search', () => {
    it('Gemini text models search, other ids do not', () => {
        for (const model of [
            'gemini-3.8-flash',
            'gemini-3.5-flash-lite',
            'gemini-3.1-pro-preview',
            'gemini-flash-latest',
            'gemini-4-argon',
            'google/gemini-2.5-pro',
        ]) {
            expect(geminiModelSearches(model)).toBe(true)
        }
        for (const model of [
            'gemma-4-31b-it',
            'gemini-2.5-computer-use-preview-10-2025',
            'gemini-omni-1.2-flash',
            'gemini-3.1-pro-preview-customtools',
            'gpt-5.5',
        ]) {
            expect(geminiModelSearches(model)).toBe(false)
        }
    })

    it('the small model is a Flash model from the model catalog', () => {
        const small = smallGeminiModel()
        expect(small).toBeDefined()
        expect(MODEL_CATALOG.providers.google!.models.map((model) => model.id)).toContain(small!)
        expect(small).toContain('flash')
        expect(geminiModelSearches(small!)).toBe(true)
    })

    it('keeps the session model when it can search, else takes the small model', () => {
        expect(pickGeminiSearchModel('gemini-3.1-pro-preview')).toBe('gemini-3.1-pro-preview')
        expect(pickGeminiSearchModel('google/gemini-3.8-flash')).toBe('gemini-3.8-flash')
        for (const model of [undefined, 'gemma-4-31b-it', 'gemini-omni-1.2-flash']) {
            expect(pickGeminiSearchModel(model)).toBe(smallGeminiModel()!)
        }
    })
})

describe('geminiWebSearch', () => {
    it('sends one generateContent request with the Google Search tool', async () => {
        const { client, calls } = geminiClient(geminiAnswer())
        const controller = new AbortController()
        const usage: SearchUsage[] = []

        const found = await geminiWebSearch({
            client,
            query: 'bun 1.3 release',
            model: 'gemini-3.8-flash',
            signal: controller.signal,
            onUsage: (tokens) => usage.push(tokens),
        })

        expect(found.text).toBe('Bun 1.3 shipped in October 2026.')
        expect(found.sources).toHaveLength(2)
        expect(found.model).toBe('gemini-3.8-flash')
        expect(calls).toHaveLength(1)
        expect(calls[0].model).toBe('gemini-3.8-flash')
        expect(calls[0].contents).toBe('bun 1.3 release')
        expect(calls[0].config.tools).toEqual([{ googleSearch: {} }])
        expect(calls[0].config.abortSignal).toBe(controller.signal)
        expect(typeof calls[0].config.systemInstruction).toBe('string')
        // the pages the search read are input tokens, the thoughts are output tokens
        expect(usage).toEqual([
            {
                promptTokens: 5040,
                completionTokens: 180,
                cacheReadInputTokens: undefined,
                model: 'gemini-3.8-flash',
            },
        ])
    })

    it('a session model with no search tool runs the search on the small model', async () => {
        const { client, calls } = geminiClient(geminiAnswer())
        const found = await geminiWebSearch({ client, query: 'q', model: 'gemma-4-31b-it' })
        expect(found.model).toBe(smallGeminiModel()!)
        expect(calls[0].model).toBe(smallGeminiModel()!)
    })

    it('throws when the model answers without a search, after the tokens are reported', async () => {
        const { client } = geminiClient({
            candidates: [{ content: { parts: [{ text: 'From memory.' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 4 },
        })
        const usage: SearchUsage[] = []
        await expect(
            geminiWebSearch({
                client,
                query: 'q',
                model: 'gemini-3.8-flash',
                onUsage: (t) => usage.push(t),
            })
        ).rejects.toThrow('Gemini answered without a Google search.')
        expect(usage).toEqual([
            {
                promptTokens: 30,
                completionTokens: 4,
                cacheReadInputTokens: undefined,
                model: 'gemini-3.8-flash',
            },
        ])
    })

    it('throws when a grounded answer is empty, with the reason it stopped', async () => {
        const { client } = geminiClient({
            candidates: [
                {
                    content: { parts: [] },
                    finishReason: 'SAFETY',
                    groundingMetadata: { webSearchQueries: ['x'] },
                },
            ],
        })
        await expect(
            geminiWebSearch({ client, query: 'q', model: 'gemini-3.8-flash' })
        ).rejects.toThrow('Gemini search stopped: SAFETY.')
    })

    it('passes an api error on', async () => {
        const { client } = geminiClient(new Error('429 quota'))
        await expect(
            geminiWebSearch({ client, query: 'q', model: 'gemini-3.8-flash' })
        ).rejects.toThrow('429 quota')
    })
})

describe('geminiProvider.webSearch', () => {
    const saved = { ...process.env }
    afterEach(() => {
        for (const key of [
            'GEMINI_API_KEY',
            'GOOGLE_GEMINI_BASE_URL',
            'GOOGLE_GENAI_USE_VERTEXAI',
        ]) {
            if (saved[key] === undefined) delete process.env[key]
            else process.env[key] = saved[key]
        }
    })

    it("is there on Google's own Gemini API with a key", () => {
        expect(typeof geminiProvider('test-gemini-key').webSearch).toBe('function')
        expect(typeof new GeminiProvider('test-gemini-key').webSearch).toBe('function')
        const byok = createByokProvider({ provider: 'google', apiKey: 'test-gemini-key' })
        expect(byok.id).toBe('google')
        expect(typeof byok.webSearch).toBe('function')
    })

    it('is absent with no key: the placeholder key cannot search', () => {
        delete process.env.GEMINI_API_KEY
        expect(geminiProvider().webSearch).toBeUndefined()
        expect('webSearch' in geminiProvider()).toBe(false)
        expect(new GeminiProvider().webSearch).toBeUndefined()
    })

    it('is absent on Vertex, on another base url and for a client that cannot be read', () => {
        const vertex = new GoogleGenAI({
            vertexai: true,
            project: 'p',
            location: 'us-central1',
            apiKey: undefined,
        })
        expect(geminiProvider('test-gemini-key', vertex).webSearch).toBeUndefined()

        const gateway = new GoogleGenAI({
            apiKey: 'k',
            httpOptions: { baseUrl: 'https://gateway.example.com' },
        })
        expect(geminiProvider('test-gemini-key', gateway).webSearch).toBeUndefined()

        process.env.GOOGLE_GEMINI_BASE_URL = 'https://proxy.example.com'
        expect(geminiProvider('test-gemini-key').webSearch).toBeUndefined()
        delete process.env.GOOGLE_GEMINI_BASE_URL

        const bare: any = {
            models: { generateContentStream: async () => (async function* () {})() },
        }
        expect(geminiProvider('test-gemini-key', bare).webSearch).toBeUndefined()
    })

    it('isGeminiApi reads the endpoint of the client', () => {
        expect(isGeminiApi(new GoogleGenAI({ apiKey: 'k', vertexai: false }))).toBe(true)
        expect(isGeminiApi({ vertexai: false, apiClient: { getBaseUrl: () => 'not a url' } })).toBe(
            false
        )
        expect(
            isGeminiApi({
                vertexai: false,
                apiClient: {
                    getBaseUrl: () => {
                        throw new Error('x')
                    },
                },
            })
        ).toBe(false)
        expect(
            isGeminiApi({
                apiClient: { getBaseUrl: () => 'https://generativelanguage.googleapis.com/' },
            })
        ).toBe(false)
        expect(isGeminiApi(null)).toBe(false)
    })

    it('searches on the session model and reports the search tokens with the next answer', async () => {
        const { client, calls } = geminiClient(geminiAnswer())
        const provider = geminiProvider('test-gemini-key', client)

        const found = await provider.webSearch!('bun 1.3', { model: 'google/gemini-3.8-flash' })
        expect(Object.keys(found)).toEqual(['text', 'sources'])
        expect(found.text).toBe('Bun 1.3 shipped in October 2026.')
        expect(calls[0].model).toBe('gemini-3.8-flash')

        const usageOf = async () =>
            (await collect(provider.stream([{ role: 'user', content: 'go on' }]))).filter(
                (chunk) => chunk.type === 'usage'
            )
        expect(await usageOf()).toEqual([
            {
                type: 'usage',
                promptTokens: 5040,
                completionTokens: 180,
                cacheCreationInputTokens: undefined,
                cacheReadInputTokens: undefined,
                kind: 'search',
                model: 'gemini-3.8-flash',
            },
            { type: 'usage', promptTokens: 700, completionTokens: 30 },
        ])
        expect(await usageOf()).toHaveLength(1)
    })
})

describe('the search token ledger', () => {
    it('adds searches up and is empty after it is read', () => {
        const ledger = createSearchUsageLedger()
        expect(ledger.take()).toBeNull()
        ledger.add({ promptTokens: 100, completionTokens: 10, cacheReadInputTokens: 5 })
        ledger.add({ promptTokens: 50, completionTokens: 1, cacheCreationInputTokens: 7 })
        ledger.add(null)
        ledger.add({ promptTokens: 0, completionTokens: 0 })
        expect(ledger.take()).toEqual({
            promptTokens: 150,
            completionTokens: 11,
            cacheCreationInputTokens: 7,
            cacheReadInputTokens: 5,
        })
        expect(ledger.take()).toBeNull()
    })
})
