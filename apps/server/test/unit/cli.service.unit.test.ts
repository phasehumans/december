import { describe, it, expect, spyOn } from 'bun:test'

import { cliDispatcher } from '../../src/modules/cli/cli.dispatcher'
import { cliService } from '../../src/modules/cli/cli.service'
import { usageService } from '../../src/modules/usage/usage.service'

describe('CLI Service - Unit Tests', () => {
    describe('verifyWalletBalance', () => {
        it('should return true if usageService.hasMinimumBalance returns true', async () => {
            spyOn(usageService, 'hasMinimumBalance').mockImplementation((async () => true) as any)

            const result = await cliService.verifyWalletBalance({ userId: 'user-1' })
            expect(result).toBe(true)
        })

        it('should return false if usageService.hasMinimumBalance returns false', async () => {
            spyOn(usageService, 'hasMinimumBalance').mockImplementation((async () => false) as any)

            const result = await cliService.verifyWalletBalance({ userId: 'user-1' })
            expect(result).toBe(false)
        })
    })

    describe('proxyChatCompletions', () => {
        it('streams OpenAI-format SSE chunks and records usage upon completion', async () => {
            const writtenChunks: string[] = []
            const headers: Record<string, string> = {}
            const mockRes = {
                setHeader: (k: string, v: string) => {
                    headers[k] = v
                },
                write: (chunk: string) => {
                    writtenChunks.push(chunk)
                },
                end: () => {},
                writableEnded: false,
                headersSent: true,
            }

            const mockProvider = {
                id: 'mock',
                name: 'Mock Provider',
                stream: async function* () {
                    yield { type: 'heartbeat' }
                    yield { type: 'heartbeat' }
                    yield { type: 'thinking_delta', text: 'Thinking...' }
                    yield { type: 'text', text: 'Hello, World!' }
                    yield {
                        type: 'tool_call_delta',
                        id: 'call_123',
                        name: 'write_file',
                        inputDelta: '{"path":"TASK.md"}',
                    }
                    yield { type: 'usage', promptTokens: 10, completionTokens: 20 }
                },
            }

            spyOn(cliDispatcher, 'resolveServerProvider').mockReturnValue({
                provider: mockProvider as any,
                providerName: 'gemini',
                model: 'gemini-3.6-flash',
            })

            const recordUsageSpy = spyOn(usageService, 'recordUsageEvent').mockImplementation(
                (async () => ({}) as any) as any
            )

            await cliService.proxyChatCompletions({
                userId: 'user-123',
                body: {
                    model: 'gemini-3.6-flash',
                    messages: [{ role: 'user', content: 'test message' }],
                },
                res: mockRes,
            })

            expect(headers['Content-Type']).toBe('text/event-stream')
            // a silent thought is passed on, at most one time in 5 seconds (#705)
            const beats = writtenChunks.filter((c) => c.includes('december_heartbeat'))
            expect(beats).toHaveLength(1)
            expect(JSON.parse(beats[0]!.slice('data: '.length)).choices[0].delta).toEqual({})
            expect(headers['Cache-Control']).toBe('no-cache')
            expect(writtenChunks.some((c) => c.includes('Thinking...'))).toBe(true)
            expect(writtenChunks.some((c) => c.includes('Hello, World!'))).toBe(true)
            expect(writtenChunks.some((c) => c.includes('write_file'))).toBe(true)
            expect(writtenChunks.some((c) => c.includes('data: [DONE]'))).toBe(true)
            expect(recordUsageSpy).toHaveBeenCalled()
        })

        it('preserves december-auto in SSE chunks and records usage under the routed model', async () => {
            const writtenChunks: string[] = []
            const headers: Record<string, string> = {}
            const mockRes: any = {
                setHeader: (k: string, v: string) => {
                    headers[k] = v
                },
                write: (chunk: string) => {
                    writtenChunks.push(chunk)
                },
                end: () => {},
                headersSent: true,
                writableEnded: false,
            }

            const mockProvider = {
                stream: async function* () {
                    yield { type: 'text', text: 'Auto response' }
                    yield { type: 'usage', promptTokens: 15, completionTokens: 25 }
                },
            }

            spyOn(cliDispatcher, 'resolveServerProvider').mockReturnValue({
                provider: mockProvider as any,
                providerName: 'gemini',
                model: 'gemini-3.8-flash',
            })

            const recordUsageSpy = spyOn(usageService, 'recordUsageEvent').mockImplementation(
                (async () => ({}) as any) as any
            )

            await cliService.proxyChatCompletions({
                userId: 'user-456',
                body: {
                    model: 'december-auto',
                    messages: [{ role: 'user', content: 'hello' }],
                },
                res: mockRes,
            })

            expect(writtenChunks.some((c) => c.includes('december-auto'))).toBe(true)
            expect(recordUsageSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'user-456',
                    model: 'gemini-3.8-flash',
                    metadata: {
                        requestedModel: 'december-auto',
                        routedModel: 'gemini-3.8-flash',
                    },
                })
            )
        })
    })
})
