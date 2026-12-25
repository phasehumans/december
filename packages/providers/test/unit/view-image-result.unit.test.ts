import { describe, expect, it } from 'bun:test'

import { anthropicProvider } from '../../src/providers/anthropic'
import { codexResponsesProvider } from '../../src/providers/codex'
import { copilotProvider } from '../../src/providers/copilot'
import { geminiProvider } from '../../src/providers/gemini'
import { openaiProvider } from '../../src/providers/openai'

import type { LLMProvider, Message } from '../../src/types'

/**
 * A request as the terminal agent sends it after the model opened a picture with view_image:
 * the tool result is the last message, and its picture must be in the request of every
 * kind of provider. Each adapter gets a fake client or a fake fetch, so nothing is sent.
 */
const PICTURE = { mediaType: 'image/jpeg' as const, data: '/9j/4AAQSkZJRg==' }
const RESULT_TEXT = 'The image /repo/shot.png, scaled to fit 1568 pixels.'

const history = (): Message[] => [
    { role: 'user', content: 'what is wrong in shot.png?' },
    {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call_1', name: 'view_image', input: '{"path":"shot.png"}' }],
    },
    {
        role: 'tool',
        content: RESULT_TEXT,
        toolCallId: 'call_1',
        toolName: 'view_image',
        images: [PICTURE],
    },
]

const drain = async (provider: LLMProvider, model: string) => {
    for await (const _chunk of provider.stream(history(), [], 'system', { model })) {
        // only the request matters here
    }
}

const emptyStream = () => (async function* () {})()

describe('the picture of a view_image result reaches each kind of provider', () => {
    it('anthropic messages: an image block inside the tool_result', async () => {
        let payload: any
        const client: any = {
            messages: {
                create: async (body: any) => {
                    payload = body
                    return emptyStream()
                },
            },
        }
        await drain(anthropicProvider(undefined, undefined, client), 'claude-opus-4-6')
        const last = payload.messages.at(-1)
        expect(last.role).toBe('user')
        const result = last.content.find((block: any) => block.type === 'tool_result')
        expect(result.tool_use_id).toBe('call_1')
        expect(result.content[0]).toEqual({ type: 'text', text: RESULT_TEXT })
        expect(result.content[1]).toEqual({
            type: 'image',
            source: { type: 'base64', media_type: 'image/jpeg', data: PICTURE.data },
        })
    })

    it('openai chat completions: a user message with an image_url part after the tool message', async () => {
        let payload: any
        const client: any = {
            chat: {
                completions: {
                    create: async (body: any) => {
                        payload = body
                        return emptyStream()
                    },
                },
            },
        }
        await drain(
            openaiProvider('http://localhost:11434/v1', 'test-key', undefined, client),
            'llava'
        )
        const [tool, pictures] = payload.messages.slice(-2)
        expect(tool).toEqual({ role: 'tool', tool_call_id: 'call_1', content: RESULT_TEXT })
        expect(pictures).toEqual({
            role: 'user',
            content: [
                { type: 'text', text: 'Images from the view_image result (call_1):' },
                {
                    type: 'image_url',
                    image_url: { url: `data:image/jpeg;base64,${PICTURE.data}` },
                },
            ],
        })
    })

    it('gemini: an inlineData part after the function response', async () => {
        let config: any
        const client: any = {
            models: {
                generateContentStream: async (request: any) => {
                    config = request
                    return emptyStream()
                },
            },
        }
        await drain(geminiProvider('test-key', client), 'gemini-2.5-flash')
        const last = config.contents.at(-1)
        expect(last.role).toBe('user')
        expect(last.parts).toEqual([
            { functionResponse: { name: 'view_image', response: { result: RESULT_TEXT } } },
            { inlineData: { mimeType: 'image/jpeg', data: PICTURE.data } },
        ])
    })

    it('openai responses (the ChatGPT sign-in): an input_image part after the function output', async () => {
        let body: any
        const fetchFn: typeof fetch = async (_url, options) => {
            body = JSON.parse(String(options?.body || '{}'))
            return new Response('data: [DONE]\n\n', {
                status: 200,
                headers: { 'Content-Type': 'text/event-stream' },
            })
        }
        await drain(codexResponsesProvider('token', { fetchFn, accountId: 'acc' }), 'gpt-5.5')
        expect(body.input.slice(-2)).toEqual([
            { type: 'function_call_output', call_id: 'call_1', output: RESULT_TEXT },
            {
                type: 'message',
                role: 'user',
                content: [
                    { type: 'input_text', text: 'Images from the view_image result (call_1):' },
                    { type: 'input_image', image_url: `data:image/jpeg;base64,${PICTURE.data}` },
                ],
            },
        ])
    })

    it('copilot: the picture goes out with the header that copilot needs for it', async () => {
        const requests: Array<{ headers: Headers; body: any }> = []
        const realFetch = globalThis.fetch
        globalThis.fetch = (async (_url: any, init?: RequestInit) => {
            requests.push({
                headers: new Headers(init?.headers),
                body: JSON.parse(String(init?.body || '{}')),
            })
            return new Response('data: [DONE]\n\n', {
                status: 200,
                headers: { 'Content-Type': 'text/event-stream' },
            })
        }) as typeof fetch
        try {
            const provider = copilotProvider('test-copilot-token')
            await drain(provider, 'gpt-4o')
            for await (const _chunk of provider.stream(
                [{ role: 'user', content: 'hi' }],
                [],
                'system',
                { model: 'gpt-4o' }
            )) {
                // only the request matters here
            }
        } finally {
            globalThis.fetch = realFetch
        }
        expect(requests).toHaveLength(2)
        expect(requests[0]!.headers.get('copilot-vision-request')).toBe('true')
        expect(JSON.stringify(requests[0]!.body.messages)).toContain(
            `data:image/jpeg;base64,${PICTURE.data}`
        )
        // a request with no picture does not claim to have one
        expect(requests[1]!.headers.get('copilot-vision-request')).toBe(null)
    })
})
