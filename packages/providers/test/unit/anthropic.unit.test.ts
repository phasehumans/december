import { describe, expect, it } from 'bun:test'

import { anthropicProvider, AnthropicProvider } from '../../src/providers/anthropic'

describe('Anthropic Provider Adapter (Unit)', () => {
    it('instantiates AnthropicProvider class wrapper correctly', () => {
        const provider = new AnthropicProvider('http://localhost', 'test-key')
        expect(provider.id).toBe('anthropic')
        expect(typeof provider.stream).toBe('function')
    })

    it('attaches cache_control ephemeral directives to system prompt and message history', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            messages: {
                create: async (payload: any) => {
                    capturedPayload = payload
                    return (async function* () {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: 'Hello' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'text_delta', text: ' world!' },
                        }
                    })()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)

        const messages = [
            { role: 'user', content: 'Turn 1 user' },
            { role: 'assistant', content: 'Turn 1 assistant' },
            { role: 'user', content: 'Turn 2 user' },
        ]

        const stream = provider.stream(
            messages,
            [{ name: 'read_file', description: 'Read a file', inputSchema: {} }],
            'System prompt content'
        )

        for await (const _chunk of stream) {
            // Intentionally empty: consuming stream generator to capture payload
        }

        expect(capturedPayload).not.toBeNull()
        expect(Array.isArray(capturedPayload.system)).toBe(true)
        expect(capturedPayload.system[0].cache_control).toEqual({ type: 'ephemeral' })

        const lastMsg = capturedPayload.messages[capturedPayload.messages.length - 1]
        expect(lastMsg).toBeDefined()
        const lastContentBlock = Array.isArray(lastMsg.content)
            ? lastMsg.content[lastMsg.content.length - 1]
            : lastMsg.content
        expect(lastContentBlock.cache_control).toEqual({ type: 'ephemeral' })
    })

    it('marks every breakpoint for 1 hour when asked, and reports the 1-hour writes', async () => {
        let payload: any = null
        const mockClient: any = {
            messages: {
                create: async (sent: any) => {
                    payload = sent
                    return (async function* () {
                        yield {
                            type: 'message_start',
                            message: {
                                usage: {
                                    input_tokens: 3,
                                    cache_creation_input_tokens: 100,
                                    cache_read_input_tokens: 50,
                                    cache_creation: {
                                        ephemeral_5m_input_tokens: 10,
                                        ephemeral_1h_input_tokens: 90,
                                    },
                                },
                            },
                        }
                    })()
                },
            },
        }
        const chunks: any[] = []
        for await (const chunk of anthropicProvider(undefined, undefined, mockClient).stream(
            [
                { role: 'user', content: 'one' },
                { role: 'assistant', content: 'two' },
                { role: 'user', content: 'three' },
                { role: 'assistant', content: 'four' },
                { role: 'user', content: 'five' },
            ],
            [{ name: 'read_file', description: 'Read a file', inputSchema: {} }],
            'System prompt content',
            { model: 'claude-opus-5-5', cacheTtl: '1h' }
        )) {
            chunks.push(chunk)
        }

        const marks = JSON.stringify(payload).match(/"cache_control":\{[^}]*\}/g) ?? []
        expect(marks).toHaveLength(4)
        expect(new Set(marks)).toEqual(new Set(['"cache_control":{"type":"ephemeral","ttl":"1h"}']))
        expect(payload.cacheTtl).toBeUndefined()
        expect(chunks.find((chunk) => chunk.type === 'usage')).toMatchObject({
            cacheCreationInputTokens: 100,
            cacheCreation1hInputTokens: 90,
            cacheReadInputTokens: 50,
        })
    })

    it('calculates thinking budget tokens correctly for thinking levels', async () => {
        const testCases = [
            { thinkingLevel: 'fast', expectedBudget: 2048, expectedMaxTokens: 8192 },
            { thinkingLevel: 'low', expectedBudget: 2048, expectedMaxTokens: 8192 },
            { thinkingLevel: 'medium', expectedBudget: 8192, expectedMaxTokens: 9216 },
            { thinkingLevel: 'high', expectedBudget: 8192, expectedMaxTokens: 9216 },
            { thinkingLevel: 'deep', expectedBudget: 8192, expectedMaxTokens: 9216 },
        ]

        for (const { thinkingLevel, expectedBudget, expectedMaxTokens } of testCases) {
            let capturedPayload: any = null
            const mockClient: any = {
                messages: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {})()
                    },
                },
            }

            const provider = anthropicProvider(undefined, undefined, mockClient)
            const stream = provider.stream(
                [{ role: 'user', content: 'hello' }],
                undefined,
                undefined,
                {
                    // the older models think with a token budget; 4.6 and newer use effort
                    model: 'claude-3-7-sonnet-latest',
                    thinkingLevel,
                }
            )

            for await (const _chunk of stream) {
                // Intentionally empty: consuming stream generator to capture payload
            }

            expect(capturedPayload).not.toBeNull()
            expect(capturedPayload.thinking).toEqual({
                type: 'enabled',
                budget_tokens: expectedBudget,
            })
            expect(capturedPayload.max_tokens).toBe(expectedMaxTokens)
        }
    })

    it('disables thinking when thinkingLevel is off or model is non-reasoning', async () => {
        let capturedPayload: any = null
        const mockClient: any = {
            messages: {
                create: async (payload: any) => {
                    capturedPayload = payload
                    return (async function* () {})()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)

        // 1. Off thinking level disables thinking
        const streamOff = provider.stream(
            [{ role: 'user', content: 'test' }],
            undefined,
            undefined,
            {
                model: 'claude-3-7-sonnet-latest',
                thinkingLevel: 'off',
            }
        )
        for await (const _ of streamOff) {
            // consume stream
        }
        expect(capturedPayload.thinking).toBeUndefined()

        // 2. Non-reasoning model (claude-3-5-sonnet) never sets thinking
        const streamNonReasoning = provider.stream(
            [{ role: 'user', content: 'test' }],
            undefined,
            undefined,
            {
                model: 'claude-3-5-sonnet-20241022',
                thinkingLevel: 'deep',
            }
        )
        for await (const _ of streamNonReasoning) {
            // consume stream
        }
        expect(capturedPayload.thinking).toBeUndefined()
    })

    it('streams text deltas, thinking deltas, tool_use blocks, and usage metadata', async () => {
        const mockClient: any = {
            messages: {
                create: async () => {
                    return (async function* () {
                        yield {
                            type: 'message_start',
                            message: { usage: { input_tokens: 40, output_tokens: 0 } },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'thinking_delta', thinking: 'Analyzing code' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'thinking_delta', thinking: '...' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 1,
                            delta: { type: 'text_delta', text: 'Output:' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 1,
                            delta: { type: 'text_delta', text: ' Done' },
                        }
                        yield {
                            type: 'content_block_start',
                            index: 2,
                            content_block: { id: 'call_1', name: 'read_file', type: 'tool_use' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 2,
                            delta: { type: 'input_json_delta', partial_json: '{"path":"a.ts"}' },
                        }
                        yield {
                            type: 'message_delta',
                            usage: { output_tokens: 15 },
                        }
                    })()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)
        const stream = provider.stream([{ role: 'user', content: 'run' }])

        const chunks: any[] = []
        for await (const chunk of stream) {
            // heartbeats only keep the stream timer alive: tested on their own
            if (chunk.type !== 'heartbeat') chunks.push(chunk)
        }

        expect(chunks).toEqual([
            { type: 'thinking_delta', text: 'Analyzing code' },
            { type: 'thinking_delta', text: '...' },
            { type: 'text', text: 'Output:' },
            { type: 'text', text: ' Done' },
            { type: 'tool_call_delta', id: 'call_1', name: 'read_file', inputDelta: '' },
            { type: 'tool_call_delta', id: 'call_1', inputDelta: '{"path":"a.ts"}' },
            {
                type: 'usage',
                promptTokens: 40,
                completionTokens: 15,
                promptTokensExcludeCache: true,
            },
            // the answer as blocks, for an exact replay (only the started block is known)
            {
                type: 'provider_blocks',
                provider: 'anthropic',
                blocks: [{ id: 'call_1', name: 'read_file', type: 'tool_use', input: {} }],
            },
        ])
    })

    it('omits tools property when tools array is empty or undefined', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            messages: {
                create: async (payload: any) => {
                    capturedPayload = payload
                    return (async function* () {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: 'OK' },
                        }
                    })()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)

        // Case 1: tools is empty array []
        const stream1 = provider.stream([{ role: 'user', content: 'hello' }], [])
        for await (const _ of stream1) {
            // consume
        }
        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.tools).toBeUndefined()

        // Case 2: tools is undefined
        capturedPayload = null
        const stream2 = provider.stream([{ role: 'user', content: 'hello' }], undefined)
        for await (const _ of stream2) {
            // consume
        }
        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.tools).toBeUndefined()
    })

    it('passes thinking content block on assistant messages when thinking is present', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            messages: {
                create: async (payload: any) => {
                    capturedPayload = payload
                    return (async function* () {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: 'OK' },
                        }
                    })()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)
        const messages = [
            { role: 'user', content: 'hello' },
            {
                role: 'assistant',
                content: '',
                thinking: 'Thinking through problem...',
                toolCalls: [{ id: 'tc-1', name: 'read_file', input: '{"path":"CONTEXT.md"}' }],
            },
            { role: 'tool', content: 'context content', toolCallId: 'tc-1' },
        ]

        const stream = provider.stream(messages)
        for await (const _ of stream) {
            // consume
        }

        expect(capturedPayload.messages[1]).toEqual({
            role: 'assistant',
            content: [
                {
                    type: 'thinking',
                    thinking: 'Thinking through problem...',
                },
                {
                    type: 'tool_use',
                    id: 'tc-1',
                    name: 'read_file',
                    input: { path: 'CONTEXT.md' },
                },
            ],
        })
    })

    it('merges consecutive user or system messages to preserve alternating role contract', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            messages: {
                create: async (payload: any) => {
                    capturedPayload = payload
                    return (async function* () {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: 'OK' },
                        }
                    })()
                },
            },
        }

        const provider = anthropicProvider(undefined, undefined, mockClient)
        const messages = [
            { role: 'user', content: 'context prefix' },
            { role: 'user', content: 'actual instruction' },
        ]

        const stream = provider.stream(messages)
        for await (const _ of stream) {
            // consume
        }

        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.messages.length).toBe(1)
        expect(capturedPayload.messages[0].role).toBe('user')
        expect(capturedPayload.messages[0].content).toEqual([
            { type: 'text', text: 'context prefix' },
            { type: 'text', text: 'actual instruction', cache_control: { type: 'ephemeral' } },
        ])
    })

    const getClientAuth = (client: any) => {
        const opts = client?.options || client?._options || client || {}
        return {
            apiKey: opts.apiKey ?? client?.apiKey,
            authToken: opts.authToken ?? client?.authToken,
            headers: opts.defaultHeaders || client?.defaultHeaders || {},
        }
    }

    it('correctly configures API key auth without oauth beta headers for user keys (sk-ant-usr)', () => {
        const userKey = 'sk-ant-usr-mock-test-key-12345'
        const provider = anthropicProvider(undefined, userKey)
        const auth = getClientAuth(provider.api)
        expect(auth.apiKey).toBe(userKey)
        expect(auth.authToken).toBeFalsy()
        expect(auth.headers['anthropic-beta']).toBeUndefined()
    })

    it('correctly configures API key auth without oauth beta headers for workspace keys (sk-ant-api)', () => {
        const apiKey = 'sk-ant-api03-abcdef1234567890'
        const provider = anthropicProvider(undefined, apiKey)
        const auth = getClientAuth(provider.api)
        expect(auth.apiKey).toBe(apiKey)
        expect(auth.authToken).toBeFalsy()
        expect(auth.headers['anthropic-beta']).toBeUndefined()
    })

    it('does not sign in with a Claude plan token, from the key or the environment', () => {
        const auth = getClientAuth(anthropicProvider(undefined, 'sk-ant-oat01-token123456').api)
        expect(auth.authToken).toBeFalsy()
        expect(auth.headers['anthropic-beta']).toBeUndefined()

        const before = process.env.CLAUDE_CODE_OAUTH_TOKEN
        process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-env'
        try {
            const fromEnv = getClientAuth(anthropicProvider(undefined, undefined).api)
            expect(fromEnv.authToken).not.toBe('sk-ant-oat01-env')
        } finally {
            if (before === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
            else process.env.CLAUDE_CODE_OAUTH_TOKEN = before
        }
    })

    it('preserves custom oauth-2024-11-18 beta header for ThinkingMachines proxy', () => {
        const provider = anthropicProvider('https://tinker.thinkingmachines.dev', 'tinker-key', {
            'anthropic-beta': 'oauth-2024-11-18',
        })
        const auth = getClientAuth(provider.api)
        expect(auth.authToken).toBe('tinker-key')
        expect(auth.headers['anthropic-beta']).toBe('oauth-2024-11-18')
    })
})
