// runs in its own bun process (see package.json): the integration tests replace the openai
// sdk with mock.module. these tests use the real sdk with a fetch that answers from memory,
// so they check the url, the body, the sse parsing and the error objects of the sdk itself.
import { describe, expect, it } from 'bun:test'
import OpenAI from 'openai'

import { isContextOverflowError } from '../../src/context-window.ts'
import { classifyProviderError } from '../../src/errors.ts'
import { openaiProvider } from '../../src/providers/openai.ts'

import type { Message, ProviderStreamChunk } from '../../src/types.ts'

type Sent = { url: string; method: string; authorization: string | null; body: any }

const sse = (events: any[]) =>
    new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
    })

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })

/** the real sdk client of openai's own endpoint, with a fetch that never leaves the machine */
const wire = (answers: Array<() => Response>) => {
    const sent: Sent[] = []
    const client = new OpenAI({
        baseURL: 'https://api.openai.com/v1',
        apiKey: 'user-own-key-123',
        organization: null,
        project: null,
        maxRetries: 0,
        fetch: async (input: any, init?: RequestInit) => {
            sent.push({
                url: String(input),
                method: String(init?.method),
                authorization: new Headers(init?.headers).get('authorization'),
                body: JSON.parse(String(init?.body || '{}')),
            })
            return answers[Math.min(sent.length - 1, answers.length - 1)]!()
        },
    })
    const provider = openaiProvider(
        'https://api.openai.com/v1',
        'user-own-key-123',
        undefined,
        client
    )
    return { provider, sent }
}

const collect = async (stream: AsyncGenerator<ProviderStreamChunk, void, unknown>) => {
    const chunks: ProviderStreamChunk[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks.filter((c) => c.type !== 'heartbeat')
}

const reasoningItem = {
    id: 'rs_1',
    type: 'reasoning',
    summary: [],
    encrypted_content: 'ENCRYPTED-1',
}
const callItem = {
    id: 'fc_1',
    type: 'function_call',
    call_id: 'call_1',
    name: 'read_file',
    arguments: '{"path":"a.ts"}',
    status: 'completed',
}
const usage = {
    input_tokens: 40,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 12,
    output_tokens_details: { reasoning_tokens: 8 },
    total_tokens: 52,
}

const toolTurn = () =>
    sse([
        { type: 'response.created', response: { id: 'resp_1' } },
        { type: 'response.output_item.added', output_index: 0, item: reasoningItem },
        { type: 'response.output_item.done', output_index: 0, item: reasoningItem },
        {
            type: 'response.output_item.added',
            output_index: 1,
            item: { ...callItem, arguments: '' },
        },
        {
            type: 'response.function_call_arguments.delta',
            output_index: 1,
            delta: '{"path":"a.ts"}',
        },
        { type: 'response.output_item.done', output_index: 1, item: callItem },
        {
            type: 'response.completed',
            response: { id: 'resp_1', output: [reasoningItem, callItem], usage },
        },
    ])

const textTurn = (text: string) => () =>
    sse([
        { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text },
        { type: 'response.completed', response: { id: 'resp_2', usage } },
    ])

const options = { model: 'gpt-5.5', thinkingLevel: 'medium' }
const userTurn: Message = { role: 'user', content: 'Read a.ts' }

describe('OpenAI Responses API over the real sdk', () => {
    it('posts to /v1/responses and carries the reasoning item into the next request', async () => {
        const { provider, sent } = wire([toolTurn, textTurn('a is 1')])

        const first = await collect(provider.stream([userTurn], undefined, 'Be exact', options))
        expect(sent[0]!.url).toBe('https://api.openai.com/v1/responses')
        expect(sent[0]!.method.toUpperCase()).toBe('POST')
        expect(sent[0]!.authorization).toBe('Bearer user-own-key-123')
        expect(sent[0]!.body).toMatchObject({
            model: 'gpt-5.5',
            stream: true,
            store: false,
            include: ['reasoning.encrypted_content'],
            instructions: 'Be exact',
            reasoning: { effort: 'medium', summary: 'auto' },
        })
        expect(first.map((c) => c.type)).toEqual([
            'tool_call_delta',
            'tool_call',
            'usage',
            'provider_blocks',
        ])

        const blocks = first.find((c) => c.type === 'provider_blocks') as Extract<
            ProviderStreamChunk,
            { type: 'provider_blocks' }
        >
        const second = await collect(
            provider.stream(
                [
                    userTurn,
                    {
                        role: 'assistant',
                        content: '',
                        toolCalls: [{ id: 'call_1', name: 'read_file', input: '{"path":"a.ts"}' }],
                        providerBlocks: { provider: blocks.provider, blocks: blocks.blocks },
                    },
                    { role: 'tool', toolCallId: 'call_1', content: 'export const a = 1' },
                ],
                undefined,
                'Be exact',
                options
            )
        )
        expect(second[0]).toEqual({ type: 'text', text: 'a is 1' })
        expect(sent[1]!.body.input.map((item: any) => item.type)).toEqual([
            'message',
            'reasoning',
            'function_call',
            'function_call_output',
        ])
        expect(sent[1]!.body.input[1].encrypted_content).toBe('ENCRYPTED-1')
    })

    it('drops a saved reasoning item the api answers 400 for, and finishes the turn', async () => {
        const refused = () =>
            json(400, {
                error: {
                    message: 'The encrypted content for item rs_1 could not be verified.',
                    type: 'invalid_request_error',
                    param: null,
                    code: 'invalid_encrypted_content',
                },
            })
        const { provider, sent } = wire([refused, textTurn('a is 1')])
        const chunks = await collect(
            provider.stream(
                [
                    userTurn,
                    {
                        role: 'assistant',
                        content: '',
                        toolCalls: [{ id: 'call_1', name: 'read_file', input: '{"path":"a.ts"}' }],
                        providerBlocks: {
                            provider: 'openai',
                            blocks: [
                                {
                                    type: 'response_output',
                                    model: 'gpt-5.5',
                                    items: [reasoningItem, callItem],
                                },
                            ],
                        },
                    },
                    { role: 'tool', toolCallId: 'call_1', content: 'export const a = 1' },
                ],
                undefined,
                'Be exact',
                options
            )
        )
        expect(chunks[0]).toEqual({ type: 'text', text: 'a is 1' })
        expect(sent).toHaveLength(2)
        expect(JSON.stringify(sent[0]!.body)).toContain('ENCRYPTED-1')
        expect(JSON.stringify(sent[1]!.body)).not.toContain('ENCRYPTED-1')
    })

    it('goes on without reasoning summaries when the organization is not verified', async () => {
        const refused = () =>
            json(400, {
                error: {
                    message: 'Your organization must be verified to generate reasoning summaries.',
                    type: 'invalid_request_error',
                    param: 'reasoning.summary',
                    code: 'unsupported_value',
                },
            })
        const { provider, sent } = wire([refused, textTurn('Done')])
        const chunks = await collect(provider.stream([userTurn], undefined, undefined, options))
        expect(chunks[0]).toEqual({ type: 'text', text: 'Done' })
        expect(sent[1]!.body.reasoning).toEqual({ effort: 'medium' })
    })

    it('gives the error kinds the Chat path gives: bad key, rate limit, long context', async () => {
        const failure = async (status: number, error: Record<string, unknown>) => {
            const { provider } = wire([() => json(status, { error })])
            try {
                await collect(provider.stream([userTurn], undefined, undefined, options))
            } catch (caught) {
                return caught as Error
            }
            throw new Error('the stream did not fail')
        }

        const badKey = await failure(401, {
            message: 'Incorrect API key provided.',
            type: 'invalid_request_error',
            code: 'invalid_api_key',
        })
        expect(classifyProviderError(badKey, 'gpt-5.5').kind).toBe('bad_key')

        const rateLimit = await failure(429, {
            message: 'Rate limit reached for gpt-5.5.',
            type: 'requests',
            code: 'rate_limit_exceeded',
        })
        expect(classifyProviderError(rateLimit, 'gpt-5.5').kind).toBe('rate_limit')

        const noCredits = await failure(429, {
            message: 'You exceeded your current quota, please check your plan and billing details.',
            type: 'insufficient_quota',
            code: 'insufficient_quota',
        })
        expect(classifyProviderError(noCredits, 'gpt-5.5').kind).toBe('no_credits')

        const tooLong = await failure(400, {
            message:
                'Your input exceeds the context window of this model. Please adjust your input and try again.',
            type: 'invalid_request_error',
            code: 'context_length_exceeded',
        })
        expect(isContextOverflowError(tooLong.message)).toBe(true)
    })

    it('throws an error event of the stream as an error with its code', async () => {
        const failing = () =>
            sse([
                { type: 'response.created', response: { id: 'resp_1' } },
                {
                    type: 'error',
                    code: 'rate_limit_exceeded',
                    message: 'Rate limit reached for gpt-5.5.',
                    param: null,
                    sequence_number: 1,
                },
            ])
        const { provider } = wire([failing])
        let caught: any
        try {
            await collect(provider.stream([userTurn], undefined, undefined, options))
        } catch (error) {
            caught = error
        }
        expect(caught?.code).toBe('rate_limit_exceeded')
        expect(classifyProviderError(caught, 'gpt-5.5').kind).toBe('rate_limit')
    })

    it('runs a web search as one request that is not a stream', async () => {
        const answer = () =>
            json(200, {
                id: 'resp_3',
                object: 'response',
                status: 'completed',
                error: null,
                output: [
                    {
                        id: 'ws_1',
                        type: 'web_search_call',
                        status: 'completed',
                        action: { type: 'search', queries: ['bun release'] },
                    },
                    {
                        id: 'msg_1',
                        type: 'message',
                        role: 'assistant',
                        status: 'completed',
                        content: [
                            {
                                type: 'output_text',
                                text: 'Bun 1.3 is out.',
                                annotations: [
                                    {
                                        type: 'url_citation',
                                        start_index: 0,
                                        end_index: 15,
                                        title: 'Bun 1.3',
                                        url: 'https://bun.sh/blog/bun-v1.3',
                                    },
                                ],
                            },
                        ],
                    },
                ],
            })
        const { provider, sent } = wire([answer])
        const result = await provider.webSearch!('bun release', { model: 'gpt-5.5' })

        expect(result).toEqual({
            text: 'Bun 1.3 is out.',
            sources: [{ title: 'Bun 1.3', url: 'https://bun.sh/blog/bun-v1.3' }],
        })
        expect(sent).toHaveLength(1)
        expect(sent[0]!.url).toBe('https://api.openai.com/v1/responses')
        expect(sent[0]!.body.tools).toEqual([{ type: 'web_search' }])
        expect(sent[0]!.body.stream).toBeUndefined()
        expect(sent[0]!.body.model).toBe('gpt-5.5')
    })
})
