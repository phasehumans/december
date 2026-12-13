import { describe, expect, it } from 'bun:test'

import { getModelDetails, modelReadsImages } from '../../src/model-metadata'
import { normalizeForAnthropic } from '../../src/normalizer/anthropic'
import { normalizeForGemini } from '../../src/normalizer/gemini'
import { normalizeForOpenAI } from '../../src/normalizer/openai'
import { codexResponsesProvider } from '../../src/providers/codex'

import type { Message } from '../../src/types'

const SHOT = { mediaType: 'image/png' as const, data: 'iVBORw0KGgo=' }
const JPEG = { mediaType: 'image/jpeg' as const, data: '/9j/4AAQ' }

/** an assistant turn with two parallel tool calls, the first returning a screenshot */
const withScreenshot = (): Message[] => [
    { role: 'user', content: 'open the app' },
    {
        role: 'assistant',
        content: '',
        toolCalls: [
            { id: 'call_1', name: 'computer', input: '{"action":"screenshot"}' },
            { id: 'call_2', name: 'read_file', input: '{"path":"a.ts"}' },
        ],
    },
    {
        role: 'tool',
        content: 'Took a screenshot',
        toolCallId: 'call_1',
        toolName: 'computer',
        images: [SHOT],
    },
    { role: 'tool', content: 'file text', toolCallId: 'call_2', toolName: 'read_file' },
    { role: 'user', content: 'next' },
]

const withoutImages = (): Message[] =>
    withScreenshot().map(({ images: _images, ...message }) => message)

describe('anthropic tool results with images', () => {
    it('sends text and image blocks inside the tool_result', () => {
        const result = normalizeForAnthropic(withScreenshot())
        const toolTurn = result[2]!
        expect(toolTurn.role).toBe('user')
        const blocks = toolTurn.content as any[]
        expect(blocks[0]).toEqual({
            type: 'tool_result',
            tool_use_id: 'call_1',
            content: [
                { type: 'text', text: 'Took a screenshot' },
                {
                    type: 'image',
                    source: { type: 'base64', media_type: 'image/png', data: SHOT.data },
                },
            ],
        })
        expect(blocks[1]).toEqual({
            type: 'tool_result',
            tool_use_id: 'call_2',
            content: 'file text',
        })
    })

    it('sends an image alone when the tool text is empty', () => {
        const messages = withScreenshot()
        messages[2] = { ...messages[2]!, content: '', images: [JPEG] }
        const blocks = normalizeForAnthropic(messages)[2]!.content as any[]
        expect(blocks[0].content).toEqual([
            {
                type: 'image',
                source: { type: 'base64', media_type: 'image/jpeg', data: JPEG.data },
            },
        ])
    })

    it('keeps string-only tool results exactly as before', () => {
        const blocks = normalizeForAnthropic(withoutImages())[2]!.content as any[]
        expect(blocks).toEqual([
            { type: 'tool_result', tool_use_id: 'call_1', content: 'Took a screenshot' },
            { type: 'tool_result', tool_use_id: 'call_2', content: 'file text' },
            // the next user text joins the same user turn, as before
            { type: 'text', text: 'next' },
        ])
    })
})

describe('openai chat completions tool results with images', () => {
    it('keeps the tool messages together and adds one user message with image_url parts', () => {
        const result = normalizeForOpenAI(withScreenshot(), { model: 'gpt-5.5' }) as any[]
        expect(result.map((m) => m.role)).toEqual([
            'user',
            'assistant',
            'tool',
            'tool',
            'user',
            'user',
        ])
        expect(result[2]).toEqual({
            role: 'tool',
            tool_call_id: 'call_1',
            content: 'Took a screenshot',
        })
        expect(result[3]).toEqual({ role: 'tool', tool_call_id: 'call_2', content: 'file text' })
        expect(result[4]).toEqual({
            role: 'user',
            content: [
                { type: 'text', text: 'Images from the computer result (call_1):' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${SHOT.data}` } },
            ],
        })
        expect(result[5]).toEqual({ role: 'user', content: 'next' })
    })

    it('puts images in the user message for models without tool calls', () => {
        const result = normalizeForOpenAI(withScreenshot(), {
            model: 'deepseek-reasoner',
            supportsTools: false,
        }) as any[]
        const toolText = result.find(
            (m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'text'
        )
        expect(toolText.content[0].text).toContain('[Tool Result for computer]: Took a screenshot')
        expect(toolText.content[1]).toEqual({
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${SHOT.data}` },
        })
    })

    it('keeps string-only tool results exactly as before', () => {
        const result = normalizeForOpenAI(withoutImages(), { model: 'gpt-5.5' }) as any[]
        expect(result.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'tool', 'user'])
        expect(result[2]).toEqual({
            role: 'tool',
            tool_call_id: 'call_1',
            content: 'Took a screenshot',
        })
        const noTools = normalizeForOpenAI(withoutImages(), {
            model: 'deepseek-reasoner',
            supportsTools: false,
        }) as any[]
        expect(noTools.every((m) => typeof m.content === 'string')).toBe(true)
    })
})

describe('gemini tool results with images', () => {
    it('adds inlineData parts after the function responses of the turn', () => {
        const result = normalizeForGemini(withScreenshot())
        const toolTurn = result[2]!
        expect(toolTurn.role).toBe('user')
        expect(toolTurn.parts).toEqual([
            { functionResponse: { name: 'computer', response: { result: 'Took a screenshot' } } },
            { functionResponse: { name: 'read_file', response: { result: 'file text' } } },
            { inlineData: { mimeType: 'image/png', data: SHOT.data } },
            { text: 'next' },
        ])
    })

    it('keeps string-only tool results exactly as before', () => {
        const parts = normalizeForGemini(withoutImages())[2]!.parts!
        expect(parts.some((p: any) => p.inlineData)).toBe(false)
        expect(parts).toHaveLength(3)
    })
})

describe('codex responses tool results with images', () => {
    const captureInput = async (messages: Message[]) => {
        let body: any
        const fetchFn: typeof fetch = async (_url, options) => {
            body = JSON.parse(String(options?.body || '{}'))
            return new Response('data: [DONE]\n\n', {
                status: 200,
                headers: { 'Content-Type': 'text/event-stream' },
            })
        }
        const provider = codexResponsesProvider('token', { fetchFn, accountId: 'acc' })
        for await (const _chunk of provider.stream(messages, [], 'system', { model: 'gpt-5.5' })) {
            // drain
        }
        return body.input as any[]
    }

    it('sends input_image parts in a user message after the function outputs', async () => {
        const input = await captureInput(withScreenshot())
        const types = input.map((item) => item.type + (item.role ? `:${item.role}` : ''))
        expect(types).toEqual([
            'message:user',
            'function_call',
            'function_call',
            'function_call_output',
            'function_call_output',
            'message:user',
            'message:user',
        ])
        expect(input[5].content).toEqual([
            { type: 'input_text', text: 'Images from the computer result (call_1):' },
            { type: 'input_image', image_url: `data:image/png;base64,${SHOT.data}` },
        ])
    })

    it('keeps string-only tool results exactly as before', async () => {
        const input = await captureInput(withoutImages())
        expect(input.filter((item) => item.type === 'message')).toHaveLength(2)
        expect(input.find((item) => item.type === 'function_call_output').output).toBe(
            'Took a screenshot'
        )
    })
})

describe('modelReadsImages', () => {
    it('reads the image input flag from the bundled models.dev details', () => {
        expect(modelReadsImages('claude-opus-4-6', 'anthropic')).toBe(true)
        expect(getModelDetails('anthropic', 'claude-opus-4-6')?.imageInput).toBe(true)
        expect(modelReadsImages('deepseek-v4-pro', 'deepseek')).toBe(false)
        expect(getModelDetails('deepseek', 'deepseek-v4-pro')?.imageInput).toBe(false)
    })

    it('finds a model without its provider and with a provider prefix', () => {
        expect(modelReadsImages('claude-opus-4-6')).toBe(true)
        expect(modelReadsImages('anthropic/claude-opus-4-6')).toBe(true)
        expect(modelReadsImages('deepseek-v4-pro')).toBe(false)
    })

    it('falls back to the family for ids no provider lists, and false for the rest', () => {
        expect(modelReadsImages('claude-sonnet-9-9-unlisted')).toBe(true)
        expect(modelReadsImages('my-local-model')).toBe(false)
        expect(modelReadsImages('')).toBe(false)
    })
})
