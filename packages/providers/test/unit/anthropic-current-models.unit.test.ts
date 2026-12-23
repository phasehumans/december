import { describe, expect, it } from 'bun:test'

import { anthropicProvider } from '../../src/providers/anthropic'

/** a client that records the request and streams the given events */
const recordingClient = (events: any[] = []) => {
    const calls: any[] = []
    const client: any = {
        messages: {
            create: async (payload: any) => {
                calls.push(payload)
                return (async function* () {
                    for (const event of events) yield event
                })()
            },
        },
    }
    return { client, calls }
}

const drain = async (stream: AsyncGenerator<any>) => {
    const chunks: any[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return chunks
}

const ask = async (modelOptions: Record<string, any>, events: any[] = []) => {
    const { client, calls } = recordingClient(events)
    const provider = anthropicProvider(undefined, undefined, client)
    const chunks = await drain(
        provider.stream([{ role: 'user', content: 'hello' }], undefined, 'system', modelOptions)
    )
    return { payload: calls[0], chunks }
}

describe('Anthropic provider on current Claude models', () => {
    it('sends adaptive thinking and the picked level as effort, no budget and no temperature', async () => {
        const { payload } = await ask({
            model: 'claude-sonnet-5-5',
            thinkingLevel: 'medium',
            temperature: 0.7,
        })
        expect(payload.model).toBe('claude-sonnet-5-5')
        expect(payload.thinking).toEqual({
            type: 'adaptive',
            display: 'summarized',
            block_binding: { prefix_mismatch_behavior: 'drop_block' },
        })
        expect(payload.output_config).toEqual({ effort: 'medium' })
        expect(payload.temperature).toBeUndefined()
        expect(payload.max_tokens).toBe(64000)
    })

    it('never turns thinking off on a model that cannot: off runs at low effort', async () => {
        const { payload } = await ask({ model: 'claude-opus-5-5', thinkingLevel: 'off' })
        expect(payload.thinking).toEqual({
            type: 'adaptive',
            display: 'summarized',
            block_binding: { prefix_mismatch_behavior: 'drop_block' },
        })
        expect(payload.output_config).toEqual({ effort: 'low' })
    })

    it('fits a level the model does not have, and reads the old speeds', async () => {
        const xhighOn46 = await ask({ model: 'claude-sonnet-4-6', thinkingLevel: 'xhigh' })
        expect(xhighOn46.payload.output_config).toEqual({ effort: 'high' })
        const fast = await ask({ model: 'claude-haiku-5-5', thinkingLevel: 'fast' })
        expect(fast.payload.output_config).toEqual({ effort: 'low' })
        const deep = await ask({ model: 'claude-opus-5-5', thinkingLevel: 'deep' })
        expect(deep.payload.output_config).toEqual({ effort: 'high' })
    })

    it('keeps the picked model id: new models are never swapped for Claude 3.7 Sonnet', async () => {
        expect((await ask({ model: 'claude-opus-5' })).payload.model).toBe('claude-opus-5')
        expect((await ask({ model: 'anthropic/claude-opus-5-5' })).payload.model).toBe(
            'claude-opus-5-5'
        )
        expect((await ask({ model: 'claude-opus-4.8' })).payload.model).toBe('claude-opus-4-8')
    })

    it('uses Claude Sonnet 5.5 when no model is named', async () => {
        expect((await ask({})).payload.model).toBe('claude-sonnet-5-5')
    })

    it('keeps the token budget for an older Claude with thinking', async () => {
        const { payload } = await ask({ model: 'claude-3-7-sonnet-latest', thinkingLevel: 'high' })
        expect(payload.thinking).toEqual({ type: 'enabled', budget_tokens: 8192 })
        expect(payload.output_config).toBeUndefined()
    })

    it('reports a refusal as an error, not as an empty answer', async () => {
        const events = [
            { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 0 } } },
            {
                type: 'message_delta',
                delta: { stop_reason: 'refusal' },
                usage: { output_tokens: 1 },
            },
        ]
        await expect(ask({ model: 'claude-opus-5-5' }, events)).rejects.toThrow(/declined/i)
    })
})

describe('Anthropic provider replays the exact content of an answer', () => {
    // one answer: thinking, a tool call, a progress-note thinking block, a second tool call
    const answer = [
        { type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 0 } } },
        {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'thinking', thinking: '', signature: '' },
        },
        {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'thinking_delta', thinking: 'plan it' },
        },
        {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'signature_delta', signature: 'sig-A' },
        },
        { type: 'content_block_stop', index: 0 },
        {
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'tool_use', id: 'tu_1', name: 'read_file', input: {} },
        },
        {
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'input_json_delta', partial_json: '{"path":' },
        },
        {
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'input_json_delta', partial_json: '"a.ts"}' },
        },
        { type: 'content_block_stop', index: 1 },
        {
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'thinking', thinking: '', signature: '' },
        },
        {
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'thinking_delta', thinking: 'now b' },
        },
        {
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'signature_delta', signature: 'sig-B' },
        },
        { type: 'content_block_stop', index: 2 },
        {
            type: 'content_block_start',
            index: 3,
            content_block: { type: 'tool_use', id: 'tu_2', name: 'read_file', input: {} },
        },
        {
            type: 'content_block_delta',
            index: 3,
            delta: { type: 'input_json_delta', partial_json: '{"path":"b.ts"}' },
        },
        { type: 'content_block_stop', index: 3 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 40 } },
    ]
    const expectedBlocks = [
        { type: 'thinking', thinking: 'plan it', signature: 'sig-A' },
        { type: 'tool_use', id: 'tu_1', name: 'read_file', input: { path: 'a.ts' } },
        { type: 'thinking', thinking: 'now b', signature: 'sig-B' },
        { type: 'tool_use', id: 'tu_2', name: 'read_file', input: { path: 'b.ts' } },
    ]

    it('yields every block of the answer, in order, with its signature', async () => {
        const { chunks } = await ask({ model: 'claude-opus-5-5', thinkingLevel: 'high' }, answer)
        const blocks = chunks.find((c) => c.type === 'provider_blocks')
        expect(blocks).toEqual({
            type: 'provider_blocks',
            provider: 'anthropic',
            blocks: expectedBlocks,
        })
    })

    it('sends those blocks back unchanged on the next call', async () => {
        const { client, calls } = recordingClient()
        const provider = anthropicProvider(undefined, undefined, client)
        await drain(
            provider.stream(
                [
                    { role: 'user', content: 'read a and b' },
                    {
                        role: 'assistant',
                        content: '',
                        thinking: 'plan itnow b',
                        thoughtSignature: 'sig-Asig-B',
                        toolCalls: [
                            { id: 'tu_1', name: 'read_file', input: '{"path":"a.ts"}' },
                            { id: 'tu_2', name: 'read_file', input: '{"path":"b.ts"}' },
                        ],
                        providerBlocks: { provider: 'anthropic', blocks: expectedBlocks },
                    } as any,
                    { role: 'tool', toolCallId: 'tu_1', content: 'A' },
                    { role: 'tool', toolCallId: 'tu_2', content: 'B' },
                ],
                undefined,
                'system',
                { model: 'claude-opus-5-5', thinkingLevel: 'high' }
            )
        )
        const assistant = calls[0].messages[1]
        expect(assistant.role).toBe('assistant')
        const withoutCache = assistant.content.map(({ cache_control: _c, ...block }: any) => block)
        expect(withoutCache).toEqual(expectedBlocks)
    })

    it('asks anthropic to drop stale thinking blocks, with the beta header and the old betas kept', async () => {
        const options: any[] = []
        const client: any = {
            _options: {
                defaultHeaders: { 'anthropic-beta': 'claude-code-20250219,oauth-2024-06-20' },
            },
            messages: {
                create: async (_payload: any, requestOptions: any) => {
                    options.push(requestOptions)
                    return (async function* () {})()
                },
            },
        }
        const provider = anthropicProvider(undefined, undefined, client)
        await drain(
            provider.stream([{ role: 'user', content: 'hi' }], undefined, 'system', {
                model: 'claude-opus-5-5',
            })
        )
        expect(options[0].headers['anthropic-beta']).toBe(
            'claude-code-20250219,oauth-2024-06-20,thinking-binding-controls-2026-08-01'
        )
    })

    it('never sends the thinking binding to an anthropic-compatible api', async () => {
        const calls: any[] = []
        const options: any[] = []
        const client: any = {
            messages: {
                create: async (payload: any, requestOptions: any) => {
                    calls.push(payload)
                    options.push(requestOptions)
                    return (async function* () {})()
                },
            },
        }
        const provider = anthropicProvider('https://api.kimi.com/coding', 'key', {}, client)
        await drain(
            provider.stream([{ role: 'user', content: 'hi' }], undefined, 'system', {
                model: 'claude-opus-5-5',
            })
        )
        expect(calls[0].thinking.block_binding).toBeUndefined()
        expect(options[0].headers).toBeUndefined()
    })

    it('no thinking binding on an older model with a thinking budget', async () => {
        const { payload } = await ask({ model: 'claude-sonnet-4-5', thinkingLevel: 'high' })
        expect(payload.thinking.type).toBe('enabled')
        expect(payload.thinking.block_binding).toBeUndefined()
    })

    it('sends a heartbeat for events with nothing to show, so a slow answer does not time out', async () => {
        const { chunks } = await ask({ model: 'claude-opus-5-5' }, [
            { type: 'message_start', message: { usage: { input_tokens: 10 } } },
            {
                type: 'content_block_start',
                index: 0,
                content_block: { type: 'thinking', thinking: '' },
            },
            {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'thinking_delta', thinking: 'hm' },
            },
            { type: 'content_block_stop', index: 0 },
            { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'ok' } },
        ])
        const types = chunks.map((c: any) => c.type)
        expect(types.slice(0, 6)).toEqual([
            'heartbeat',
            'heartbeat',
            'thinking_delta',
            'heartbeat',
            'heartbeat',
            'text',
        ])
    })
})

describe('Anthropic tool input streaming', () => {
    const tools: any[] = [
        { name: 'write', description: 'w', inputSchema: { type: 'object', properties: {} } },
    ]
    const messages: any[] = [{ role: 'user', content: 'hello' }]

    it('asks for tool input as it is written, on the api of Anthropic only', async () => {
        for (const [baseURL, eager] of [
            [undefined, true],
            ['https://api.anthropic.com', true],
            ['https://api.kimi.com/coding', undefined],
        ] as const) {
            const { client, calls } = recordingClient()
            const provider = anthropicProvider(baseURL, undefined, client)
            await drain(provider.stream(messages, tools, 'system', { model: 'claude-opus-5-5' }))
            expect(calls[0].tools[0].eager_input_streaming).toBe(eager)
        }
    })

    it('half a tool input does not fail the stream', async () => {
        const { client } = recordingClient([
            {
                type: 'content_block_start',
                index: 0,
                content_block: { type: 'tool_use', id: 't1', name: 'write', input: {} },
            },
            {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'input_json_delta', partial_json: '{"content":"bod' },
            },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
        ])
        const provider = anthropicProvider(undefined, undefined, client)
        const chunks = await drain(
            provider.stream(messages, tools, 'system', { model: 'claude-opus-5-5' })
        )
        const answer = chunks.find((c) => c.type === 'provider_blocks')
        expect(answer.blocks[0].input).toEqual({ INVALID_JSON: '{"content":"bod' })
    })
})
