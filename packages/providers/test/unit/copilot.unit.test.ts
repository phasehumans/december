import { describe, it, expect } from 'vitest'

import {
    copilotProvider,
    CopilotProvider,
    COPILOT_FALLBACK_MODEL,
} from '../../src/providers/copilot'

describe('Copilot Provider (Unit)', () => {
    /** the model id of the request a mock client receives */
    const requestModelFor = async (modelOptions?: Record<string, any>) => {
        let model: unknown
        const client: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        model = payload.model
                        return (async function* () {
                            // an empty answer
                        })()
                    },
                },
            },
        }
        const provider = copilotProvider('test-copilot-token', { customClient: client })
        for await (const _chunk of provider.stream(
            [{ role: 'user', content: 'hi' }],
            undefined,
            undefined,
            modelOptions
        )) {
            // drain
        }
        return model
    }

    it('sends the picked model id as it is', async () => {
        for (const id of [
            'gpt-4o',
            'gpt-4o-mini',
            'claude-3.5-sonnet',
            'gpt-5.5',
            'gemini-3.1-pro-preview',
            'some-new-model-2026-12-01',
        ]) {
            expect(await requestModelFor({ model: id })).toBe(id)
        }
    })

    it('uses the fallback model only when no model is given', async () => {
        expect(COPILOT_FALLBACK_MODEL).toBe('gpt-4o')
        expect(await requestModelFor()).toBe(COPILOT_FALLBACK_MODEL)
        expect(await requestModelFor({})).toBe(COPILOT_FALLBACK_MODEL)
    })

    it('instantiates CopilotProvider class wrapper and LLMProvider correctly', () => {
        const p1 = copilotProvider('test-copilot-token')
        expect(p1.id).toBe('copilot')
        expect(typeof p1.stream).toBe('function')

        const p2 = new CopilotProvider('test-copilot-token')
        expect(p2.id).toBe('copilot')
        expect(typeof p2.stream).toBe('function')
    })

    it('transforms model options and streams correctly with mock client', async () => {
        let capturedPayload: any = null

        const mockClient: any = {
            chat: {
                completions: {
                    create: async (payload: any) => {
                        capturedPayload = payload
                        return (async function* () {
                            yield {
                                usage: { prompt_tokens: 25, completion_tokens: 15 },
                            }
                            yield {
                                choices: [
                                    {
                                        delta: {
                                            reasoning_content: 'Let me think...',
                                            content: 'Hello from Copilot!',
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
                                                    id: 'call_abc123',
                                                    function: {
                                                        name: 'bash',
                                                        arguments: '{"cmd":"ls"}',
                                                    },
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

        const provider = copilotProvider('mock-copilot-token', {
            customClient: mockClient,
            integrationId: 'vscode-chat',
        })

        const stream = provider.stream(
            [{ role: 'user', content: 'Say hi' }],
            undefined,
            'You are a helpful assistant',
            { model: 'gpt-4o' }
        )

        const chunks = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(capturedPayload.model).toBe('gpt-4o')
        expect(capturedPayload.stream).toBe(true)
        expect(capturedPayload.messages[0]).toEqual({
            role: 'system',
            content: 'You are a helpful assistant',
        })
        expect(capturedPayload.messages[1]).toEqual({
            role: 'user',
            content: 'Say hi',
        })

        expect(chunks).toContainEqual({
            type: 'thinking_delta',
            text: 'Let me think...',
        })
        expect(chunks).toContainEqual({
            type: 'text',
            text: 'Hello from Copilot!',
        })
        expect(chunks).toContainEqual({
            type: 'tool_call_delta',
            id: 'call_abc123',
            name: 'bash',
            inputDelta: '{"cmd":"ls"}',
        })
        expect(chunks).toContainEqual({
            type: 'usage',
            promptTokens: 25,
            completionTokens: 15,
        })
    })

    it('dynamically refreshes token via getToken hook before stream invocation', async () => {
        let getTokenCalled = 0
        const mockClient: any = {
            chat: {
                completions: {
                    create: async () => {
                        return (async function* () {
                            yield { choices: [{ delta: { content: 'Token refreshed OK' } }] }
                        })()
                    },
                },
            },
        }

        const provider = copilotProvider('initial-token', {
            customClient: mockClient,
            getToken: async () => {
                getTokenCalled++
                return 'refreshed-token-123'
            },
        })

        const stream = provider.stream([{ role: 'user', content: 'hello' }])
        const chunks = []
        for await (const chunk of stream) {
            chunks.push(chunk)
        }

        expect(getTokenCalled).toBe(1)
        expect(chunks).toContainEqual({ type: 'text', text: 'Token refreshed OK' })
    })
})
