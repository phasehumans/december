import { describe, expect, test } from 'bun:test'

import { truncateOutput } from '../../src/truncate'

describe('truncateOutput (Unit)', () => {
    test('returns original untruncated text if below maxBytes and maxLines', () => {
        const text = 'Line 1\nLine 2\nLine 3'
        const result = truncateOutput(text, 1000, 10)
        expect(result.truncated).toBe(false)
        expect(result.text).toBe(text)
        expect(result.originalLength).toBe(3)
    })

    test('truncates text exceeding maxLines and inserts truncation marker', () => {
        const lines = Array.from({ length: 300 }, (_, i) => `Line ${i + 1}`).join('\n')
        const result = truncateOutput(lines, 100000, 100)
        expect(result.truncated).toBe(true)
        expect(result.text).toContain('truncated')
        expect(result.text.startsWith('Line 1')).toBe(true)
        expect(result.text.endsWith('Line 300')).toBe(true)
    })

    test('spills unabridged content to temporary file when output is truncated', async () => {
        const fs = await import('node:fs')
        const lines = Array.from({ length: 250 }, (_, i) => `Log line ${i}`).join('\n')
        const result = truncateOutput(lines, 100000, 50)
        expect(result.truncated).toBe(true)
        expect(result.spillPath).toBeDefined()
        expect(result.text).toContain(`Full output spilled to ${result.spillPath}`)
        const spilledContent = fs.readFileSync(result.spillPath!, 'utf8')
        expect(spilledContent).toBe(lines)
        fs.unlinkSync(result.spillPath!)
    })

    // C4, bug 1: one long line was never cut, and came back twice (as the "first half"
    // and as the "last half"): a 2 MB line reached the model as 4 MB
    test('one very long line is capped, not doubled', async () => {
        const fs = await import('node:fs')
        const text = 'x'.repeat(2 * 1024 * 1024)
        const result = truncateOutput(text)
        expect(result.truncated).toBe(true)
        expect(result.text.length).toBeLessThan(2_400)
        expect(result.text).toContain('more characters on this line]')
        expect(fs.readFileSync(result.spillPath!, 'utf8').length).toBe(text.length)
        fs.unlinkSync(result.spillPath!)
    })

    // C4, bug 2: few long lines grew: 150 lines of 51 KB came back as 201 lines of 68 KB
    test('output with few long lines gets smaller, never larger', async () => {
        const fs = await import('node:fs')
        const text = Array.from({ length: 150 }, (_, i) => `${i}:`.padEnd(340, 'y')).join('\n')
        expect(Buffer.byteLength(text)).toBeGreaterThan(50_000)
        const result = truncateOutput(text)
        expect(result.truncated).toBe(true)
        expect(Buffer.byteLength(result.text)).toBeLessThan(Buffer.byteLength(text))
        expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(10_000 + 200)
        expect(result.text.split('\n').length).toBeLessThan(150)
        expect(result.text.startsWith('0:')).toBe(true)
        expect(result.text.endsWith('y')).toBe(true)
        if (result.spillPath) fs.unlinkSync(result.spillPath)
    })

    test('cuts by bytes when the line count is under the limit', async () => {
        const fs = await import('node:fs')
        const text = Array.from({ length: 100 }, (_, i) => `row ${i} `.padEnd(1000, 'z')).join('\n')
        const result = truncateOutput(text, 20_000, 2_000)
        expect(result.truncated).toBe(true)
        expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(20_000 + 200)
        expect(result.text).toContain('lines (')
        expect(result.text.startsWith('row 0 ')).toBe(true)
        expect(result.text).toContain('row 99 ')
        if (result.spillPath) fs.unlinkSync(result.spillPath)
    })

    test('keeps the start and the end within both limits for many short lines', async () => {
        const fs = await import('node:fs')
        const text = Array.from({ length: 5000 }, (_, i) => `l${i}`).join('\n')
        const result = truncateOutput(text, 50_000, 2_000)
        const rows = result.text.split('\n')
        // 1000 from the start, the marker, 1000 from the end
        expect(rows.length).toBe(2001)
        expect(rows[0]).toBe('l0')
        expect(rows[999]).toBe('l999')
        expect(rows[1000]).toContain('3000 lines')
        expect(rows[1001]).toBe('l4000')
        expect(rows[2000]).toBe('l4999')
        if (result.spillPath) fs.unlinkSync(result.spillPath)
    })

    test('a cut that would save nothing returns the text as it is', () => {
        // 201 short lines against a limit of 200: the marker is longer than the line it removes
        const text = Array.from({ length: 201 }, () => 'a').join('\n')
        const result = truncateOutput(text)
        expect(result.truncated).toBe(false)
        expect(result.text).toBe(text)
        expect(result.spillPath).toBeUndefined()
    })

    test('never returns more than it was given', () => {
        const shapes = [
            'x'.repeat(10_001),
            Array.from({ length: 300 }, () => 'short').join('\n'),
            Array.from({ length: 5 }, () => 'w'.repeat(9_000)).join('\n'),
            `${'a'.repeat(30_000)}\n${'b'.repeat(30_000)}`,
            '\n'.repeat(1_000),
            'é'.repeat(20_000),
        ]
        for (const text of shapes) {
            const result = truncateOutput(text)
            expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(Buffer.byteLength(text))
        }
    })

    test('one line larger than the whole budget still shows its start', () => {
        const result = truncateOutput(`${'k'.repeat(1_500)}\ntail`, 600, 10)
        expect(result.text.startsWith('kkk')).toBe(true)
        expect(Buffer.byteLength(result.text)).toBeLessThan(1_500)
    })
})
