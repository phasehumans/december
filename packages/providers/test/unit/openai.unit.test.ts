import { describe, expect, it } from 'bun:test'

import {
    openaiProvider,
    OpenAIProvider,
    supportsReasoningEffort,
    supportsStreamOptions,
} from '../../src/providers/openai'

// an endpoint that speaks the openai format but is not openai's own: it stays on Chat
// Completions. openai's own endpoint uses the Responses API (openai-responses.unit.test.ts)
const CHAT_BASE_URL = 'https://llm.example.test/v1'

describe('OpenAI Provider Adapter (Unit)', () => {
    it('instantiates OpenAIProvider class wrapper correctly', () => {
        const provider = new OpenAIProvider('http://localhost:8000', 'test-key')
        expect(provider.id).toBe('openai')
        expect(typeof provider.stream).toBe('function')
    })

    it('transforms system prompts, messages, tool calls, and reasoning effort accurately', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {
                            yield {
                                usage: { prompt_tokens: 20, completion_tokens: 10 },
                            }
                            yield {
                                choices: [
                                    {
                                        delta: {
                                            content: 'Hello world',
                                            reasoning_content: 'Thinking steps...',
                                        },
                                    },
                                ],
                            }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)

        const messages = [
            { role: 'user', content: 'What is 2+2?' },
            {
                role: 'assistant',
                content: 'Calculation:',
                toolCalls: [{ id: 'tc-1', name: 'calc', input: '{"expr":"2+2"}' }],
            },
            { role: 'tool', content: '4', toolCallId: 'tc-1' },
        ]

        const tools = [{ name: 'calc', description: 'Calculator', inputSchema: {} }]

        const stream = provider.stream(messages, tools, 'System instruction', {
            model: 'o3-mini',
            thinkingLevel: 'high',
        })

        const chunks: any[] = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.model).toBe('o3-mini')
        expect(capturedPayload.reasoning_effort).toBe('high')
        expect(capturedPayload.messages[0]).toEqual({
            role: 'system',
            content: 'System instruction',
        })
        expect(capturedPayload.messages[1]).toEqual({
            role: 'user',
            content: 'What is 2+2?',
        })
        expect(capturedPayload.messages[2]).toEqual({
            role: 'assistant',
            content: 'Calculation:',
            tool_calls: [
                {
                    id: 'tc-1',
                    type: 'function',
                    function: { name: 'calc', arguments: '{"expr":"2+2"}' },
                },
            ],
        })
        expect(capturedPayload.messages[3]).toEqual({
            role: 'tool',
            tool_call_id: 'tc-1',
            content: '4',
        })

        expect(chunks).toEqual([
            { type: 'usage', promptTokens: 20, completionTokens: 10 },
            { type: 'thinking_delta', text: 'Thinking steps...' },
            { type: 'text', text: 'Hello world' },
        ])
    })

    it('maps reasoning effort levels correctly for minimal, low, medium, high', async () => {
        const testCases = [
            { thinkingLevel: 'minimal', expected: 'low' },
            { thinkingLevel: 'low', expected: 'low' },
            { thinkingLevel: 'fast', expected: 'low' },
            { thinkingLevel: 'medium', expected: 'medium' },
            { thinkingLevel: 'xhigh', expected: 'high' },
            { thinkingLevel: 'max', expected: 'high' },
            { thinkingLevel: 'high', expected: 'high' },
            { thinkingLevel: 'deep', expected: 'high' },
            { thinkingLevel: 'auto', expected: undefined },
            { thinkingLevel: 'off', expected: undefined },
        ]

        for (const { thinkingLevel, expected } of testCases) {
            let capturedReasoning: any = null
            const mockClient: any = {
                chat: {
                    completions: {
                        create: async (payload: any) => {
                            capturedReasoning = payload.reasoning_effort
                            return (async function* () {})()
                        },
                    },
                },
            }

            const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)

            const stream = provider.stream(
                [{ role: 'user', content: 'test' }],
                undefined,
                undefined,
                {
                    model: 'o3-mini',
                    thinkingLevel,
                }
            )
            for await (const _ of stream) {
                // Intentionally empty: consuming stream generator to capture reasoning effort payload
            }

            expect(capturedReasoning).toBe(expected)
        }
    })

    it('streams tool call deltas correctly across index mappings', async () => {
        const mockClient: any = {
            chat: {
                completions: {
                    create: async () => {
                        return (async function* () {
                            yield {
                                choices: [
                                    {
                                        delta: {
                                            tool_calls: [
                                                {
                                                    index: 0,
                                                    id: 'call_abc',
                                                    function: { name: 'read_file', arguments: '' },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                            yield {
                                choices: [
                                    {
                                        delta: {
                                            tool_calls: [
                                                {
                                                    index: 0,
                                                    function: { arguments: '{"path":' },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                            yield {
                                choices: [
                                    {
                                        delta: {
                                            tool_calls: [
                                                {
                                                    index: 0,
                                                    function: { arguments: '"foo.txt"}' },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)

        const stream = provider.stream([{ role: 'user', content: 'read file' }])
        const chunks: any[] = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(chunks.length).toBe(3)
        expect(chunks[0]).toEqual({
            type: 'tool_call_delta',
            id: 'call_abc',
            name: 'read_file',
            inputDelta: '',
        })
        expect(chunks[1]).toEqual({
            type: 'tool_call_delta',
            id: 'call_abc',
            inputDelta: '{"path":',
        })
        expect(chunks[2]).toEqual({
            type: 'tool_call_delta',
            id: 'call_abc',
            inputDelta: '"foo.txt"}',
        })
    })

    it('supportsReasoningEffort disables reasoning_effort for Mistral, Groq, and GPT-4o models', () => {
        expect(supportsReasoningEffort('codestral-latest')).toBe(false)
        expect(supportsReasoningEffort('mistral-large-latest')).toBe(false)
        expect(supportsReasoningEffort('magistral-medium-latest')).toBe(false)
        expect(supportsReasoningEffort('kimi-k2.7-code')).toBe(false)
        expect(supportsReasoningEffort('kimi-k2.6')).toBe(false)
        expect(supportsReasoningEffort('kimi-k3')).toBe(true)
        expect(supportsReasoningEffort('gpt-4o')).toBe(false)
        expect(supportsReasoningEffort('gpt-4o-mini')).toBe(false)
        expect(supportsReasoningEffort('o3-mini')).toBe(true)
        expect(supportsReasoningEffort('gpt-5.6-sol')).toBe(true)
        expect(supportsReasoningEffort('custom-model', 'https://api.mistral.ai/v1')).toBe(false)
    })

    it('automatically catches reasoning_effort rejection and retries without reasoning_effort', async () => {
        let attempts = 0
        const capturedPayloads: any[] = []

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        attempts++
                        capturedPayloads.push(payload)
                        if (attempts === 1 && payload.reasoning_effort) {
                            throw new Error(
                                "reasoning_effort low is not supported for this model, supported values: [<ReasoningEffort.high: 'high'>, <ReasoningEffort.none: 'none'>]"
                            )
                        }
                        return (async function* () {
                            yield {
                                choices: [{ delta: { content: 'Recovered response' } }],
                            }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)
        const stream = provider.stream(
            [{ role: 'user', content: 'what is date tday' }],
            undefined,
            undefined,
            {
                model: 'o3-mini',
                thinkingLevel: 'low',
            }
        )

        const chunks: any[] = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(attempts).toBe(2)
        expect(capturedPayloads[0].reasoning_effort).toBe('low')
        expect(capturedPayloads[1].reasoning_effort).toBeUndefined()
        expect(chunks).toEqual([{ type: 'text', text: 'Recovered response' }])
    })

    it('supportsStreamOptions disables stream_options for githubcopilot.com endpoints', () => {
        expect(supportsStreamOptions('https://api.individual.githubcopilot.com')).toBe(false)
        expect(supportsStreamOptions('https://api.githubcopilot.com')).toBe(false)
        expect(supportsStreamOptions('https://api.openai.com/v1')).toBe(true)
        expect(supportsStreamOptions(undefined)).toBe(true)
    })

    it('omits stream_options when baseURL is a Copilot endpoint', async () => {
        let capturedPayload: any = null
        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {
                            yield { choices: [{ delta: { content: 'Copilot OK' } }] }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(
            'https://api.individual.githubcopilot.com',
            'test-token',
            undefined,
            mockClient
        )
        const stream = provider.stream([{ role: 'user', content: 'test' }])
        for await (const _ of stream) {
            // consume
        }

        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.stream_options).toBeUndefined()
    })

    it('automatically catches stream_options rejection and retries without stream_options', async () => {
        let attempts = 0
        const capturedPayloads: any[] = []

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        attempts++
                        capturedPayloads.push(payload)
                        if (attempts === 1 && payload.stream_options) {
                            throw new Error("400 unknown parameter 'stream_options'")
                        }
                        return (async function* () {
                            yield { choices: [{ delta: { content: 'Success after retry' } }] }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)
        const stream = provider.stream([{ role: 'user', content: 'test' }])
        const chunks: any[] = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(attempts).toBe(2)
        expect(capturedPayloads[0].stream_options).toBeDefined()
        expect(capturedPayloads[1].stream_options).toBeUndefined()
        expect(chunks).toEqual([{ type: 'text', text: 'Success after retry' }])
    })

    it('omits tools property when tools array is empty or undefined', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {
                            yield { choices: [{ delta: { content: 'OK' } }] }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)

        // Case 1: tools is empty array []
        const stream1 = provider.stream([{ role: 'user', content: 'hello' }], [])
        for await (const _ of stream1) {
            // consume
        }
        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.tools).toBeUndefined()
        expect('tools' in capturedPayload).toBe(false)

        // Case 2: tools is undefined
        capturedPayload = null
        const stream2 = provider.stream([{ role: 'user', content: 'hello' }], undefined)
        for await (const _ of stream2) {
            // consume
        }
        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.tools).toBeUndefined()
        expect('tools' in capturedPayload).toBe(false)

        // Case 3: tools is non-empty array
        capturedPayload = null
        const stream3 = provider.stream(
            [{ role: 'user', content: 'hello' }],
            [{ name: 'test_tool', description: 'test', inputSchema: {} }]
        )
        for await (const _ of stream3) {
            // consume
        }
        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.tools).toBeDefined()
        expect(capturedPayload.tools.length).toBe(1)
        expect(capturedPayload.tools[0].function.name).toBe('test_tool')
    })

    it('extracts cached_tokens from prompt_tokens_details into cacheReadInputTokens', async () => {
        const mockClient: any = {
            chat: {
                completions: {
                    create: async () => {
                        return (async function* () {
                            yield {
                                usage: {
                                    prompt_tokens: 120,
                                    completion_tokens: 30,
                                    prompt_tokens_details: {
                                        cached_tokens: 80,
                                    },
                                },
                            }
                            yield {
                                choices: [{ delta: { content: 'cached response' } }],
                            }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)
        const stream = provider.stream([{ role: 'user', content: 'test cached' }])
        const chunks: any[] = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(chunks[0]).toEqual({
            type: 'usage',
            promptTokens: 120,
            completionTokens: 30,
            cacheReadInputTokens: 80,
        })
    })

    it('passes reasoning_content on assistant messages when thinking is present', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {
                            yield { choices: [{ delta: { content: 'Done' } }] }
                        })()
                    },
                },
            },
        }

        const provider = openaiProvider(CHAT_BASE_URL, 'test-key', undefined, mockClient)
        const messages = [
            { role: 'user', content: 'hello' },
            {
                role: 'assistant',
                content: '',
                thinking: 'I need to check the project files.',
                toolCalls: [{ id: 'tc-1', name: 'read_file', input: '{"path":"CONTEXT.md"}' }],
            },
            { role: 'tool', content: 'context content', toolCallId: 'tc-1' },
        ]

        const stream = provider.stream(messages)
        for await (const _ of stream) {
            // drain stream
        }

        expect(capturedPayload).not.toBeNull()
        expect(capturedPayload.messages[1]).toEqual({
            role: 'assistant',
            content: '',
            reasoning_content: 'I need to check the project files.',
            tool_calls: [
                {
                    id: 'tc-1',
                    type: 'function',
                    function: { name: 'read_file', arguments: '{"path":"CONTEXT.md"}' },
                },
            ],
        })
    })
})
