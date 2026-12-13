import { describe, expect, it } from 'bun:test'

import {
    cleanToolImages,
    isToolOutput,
    pruneToolImages,
    replaceToolImages,
    TOOL_IMAGE_MARKER,
    TOOL_IMAGE_NOT_SHOWN,
} from '../../src/tool-output'

import type { Message, ToolImage } from '../../src/types'

const png = (data: string): ToolImage => ({ mediaType: 'image/png', data })
const toolMessage = (content: string, images?: ToolImage[]): Message => ({
    role: 'tool',
    content,
    toolCallId: `call-${content}`,
    toolName: 'computer',
    ...(images ? { images } : {}),
})

describe('isToolOutput', () => {
    it('tells a tool output from a plain string and other values', () => {
        expect(isToolOutput({ text: 'ok', images: [png('AAAA')] })).toBe(true)
        expect(isToolOutput({ text: 'ok' })).toBe(true)
        expect(isToolOutput('ok')).toBe(false)
        expect(isToolOutput(undefined)).toBe(false)
        expect(isToolOutput({ result: 'ok' })).toBe(false)
        expect(isToolOutput({ text: 'ok', images: 'AAAA' })).toBe(false)
        expect(isToolOutput([{ text: 'ok' }])).toBe(false)
    })
})

describe('cleanToolImages', () => {
    it('keeps png and jpeg, strips a data: prefix and drops the rest', () => {
        const images = cleanToolImages([
            png('AAAA'),
            { mediaType: 'image/jpeg', data: 'data:image/jpeg;base64,BBBB' },
            { mediaType: 'image/gif', data: 'CCCC' },
            { mediaType: 'image/png', data: '' },
            { mediaType: 'image/png' },
            null,
        ])
        expect(images).toEqual([png('AAAA'), { mediaType: 'image/jpeg', data: 'BBBB' }])
        expect(cleanToolImages(undefined)).toEqual([])
    })
})

describe('replaceToolImages', () => {
    it('returns the same list when no message has images', () => {
        const messages = [toolMessage('a'), toolMessage('b')]
        expect(replaceToolImages(messages)).toBe(messages)
    })

    it('replaces each image with the note and keeps the other messages as they are', () => {
        const plain = toolMessage('plain')
        const shot = toolMessage('Clicked at 10, 20', [png('AAAA')])
        const result = replaceToolImages([plain, shot], TOOL_IMAGE_NOT_SHOWN)
        expect(result[0]).toBe(plain)
        expect(result[1]!.images).toBeUndefined()
        expect(result[1]!.content).toBe(`Clicked at 10, 20\n${TOOL_IMAGE_NOT_SHOWN}`)
        // the original message keeps its image
        expect(shot.images).toHaveLength(1)
    })

    it('uses the marker by default and the note alone for an empty text', () => {
        const [saved] = replaceToolImages([toolMessage('', [png('AAAA'), png('BBBB')])])
        expect(saved!.content).toBe(`${TOOL_IMAGE_MARKER}\n${TOOL_IMAGE_MARKER}`)
        expect(JSON.stringify(saved)).not.toContain('AAAA')
    })
})

describe('pruneToolImages', () => {
    it('keeps the newest 3 screenshots and turns the older ones into the marker', () => {
        const messages = [1, 2, 3, 4, 5].map((n) => toolMessage(`shot ${n}`, [png(`IMG${n}`)]))
        const dropped = pruneToolImages(messages, 3)
        expect(dropped).toBe(2)
        expect(messages.map((m) => m.images?.[0]?.data ?? null)).toEqual([
            null,
            null,
            'IMG3',
            'IMG4',
            'IMG5',
        ])
        expect(messages[0]!.content).toBe(`shot 1\n${TOOL_IMAGE_MARKER}`)
        expect(messages[4]!.content).toBe('shot 5')
    })

    it('counts images, not messages, and keeps the last images of a message', () => {
        const older = toolMessage('older', [png('A')])
        const messages = [
            older,
            toolMessage('two', [png('B'), png('C')]),
            toolMessage('one', [png('D')]),
        ]
        expect(pruneToolImages(messages, 2)).toBe(2)
        expect(messages[0]!.images).toBeUndefined()
        expect(messages[1]!.images).toEqual([png('C')])
        expect(messages[1]!.content).toBe(`two\n${TOOL_IMAGE_MARKER}`)
        expect(messages[2]!.images).toEqual([png('D')])
        // the message objects are copied, not changed
        expect(older.images).toHaveLength(1)
    })

    it('leaves text-only messages and short lists alone', () => {
        const messages = [toolMessage('a'), toolMessage('b', [png('B')])]
        const before = [...messages]
        expect(pruneToolImages(messages, 3)).toBe(0)
        expect(messages).toEqual(before)
        expect(messages[0]).toBe(before[0]!)
    })
})
