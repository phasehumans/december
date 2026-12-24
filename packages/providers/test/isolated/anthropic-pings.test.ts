import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { anthropicProvider } from '../../src/providers/anthropic'
import { openaiProvider } from '../../src/providers/openai'

// The real SDKs against a local server: no provider is called
const encoder = new TextEncoder()
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

let server: ReturnType<typeof Bun.serve>
let closed = 0

beforeAll(() => {
    server = Bun.serve({
        port: 0,
        fetch(request) {
            const path = new URL(request.url).pathname
            const body = new ReadableStream({
                async start(controller) {
                    const send = (text: string) => controller.enqueue(encoder.encode(text))
                    if (path.endsWith('/chat/completions')) {
                        const chunk = (delta: object, extra = {}) =>
                            `data: ${JSON.stringify({
                                choices: [{ index: 0, delta, finish_reason: null }],
                                ...extra,
                            })}\n\n`
                        send(chunk({}, { december_heartbeat: true }))
                        send(chunk({ content: 'hi' }))
                        send('data: [DONE]\n\n')
                        controller.close()
                        return
                    }
                    send(sse('message_start', { type: 'message_start', message: { usage: {} } }))
                    for (let i = 0; i < 3; i++) {
                        await wait(30)
                        send(sse('ping', { type: 'ping' }))
                    }
                    await wait(30)
                    if (path.startsWith('/broken')) {
                        send(sse('error', { type: 'error', error: { type: 'overloaded_error' } }))
                    } else {
                        send(
                            sse('content_block_delta', {
                                type: 'content_block_delta',
                                index: 0,
                                delta: { type: 'text_delta', text: 'done' },
                            })
                        )
                        send(sse('message_stop', { type: 'message_stop' }))
                    }
                    controller.close()
                },
                cancel() {
                    closed++
                },
            })
            return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
        },
    })
})

afterAll(() => {
    void server.stop(true)
})

const ask = (base: string) =>
    anthropicProvider(`http://localhost:${server.port}${base}`, 'test-key').stream(
        [{ role: 'user', content: 'hi' }],
        undefined,
        undefined,
        { model: 'claude-opus-5-5' }
    )

describe('a silent thought keeps the stream alive (#705)', () => {
    it('gives a heartbeat for each ping, while it still waits for the next event', async () => {
        const seen: { type: string; at: number }[] = []
        const start = performance.now()
        for await (const chunk of ask('')) {
            seen.push({ type: chunk.type, at: performance.now() - start })
        }
        const text = seen.findIndex((c) => c.type === 'text')
        // message_start, then the three pings, all before the text
        expect(seen.slice(0, text).map((c) => c.type)).toEqual(Array(4).fill('heartbeat'))
        // the first ping came long before the text, not together with it
        expect(seen[text]!.at - seen[1]!.at).toBeGreaterThan(40)
    })

    it('still throws the error of the provider after pings', async () => {
        const run = async () => {
            for await (const _ of ask('/broken')) {
                // drained
            }
        }
        await expect(run()).rejects.toThrow('overloaded_error')
    })

    it('closes the request when the reader stops during the silence', async () => {
        const before = closed
        for await (const chunk of ask('')) if (chunk.type === 'heartbeat') break
        for (let i = 0; i < 50 && closed === before; i++) await wait(10)
        expect(closed).toBe(before + 1)
    })

    it('reads the heartbeat of the credits server', async () => {
        const types: string[] = []
        const stream = openaiProvider(`http://localhost:${server.port}`, 'test-key').stream(
            [{ role: 'user', content: 'hi' }],
            undefined,
            undefined,
            { model: 'claude-opus-5-5' }
        )
        for await (const chunk of stream) types.push(chunk.type)
        expect(types.slice(0, 2)).toEqual(['heartbeat', 'text'])
    })
})
