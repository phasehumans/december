import { describe, expect, it } from 'bun:test'

import { parseMouseReport, splitInputSequences } from '../../src/renderer/input-lexer'

describe('Input Lexer (splitInputSequences)', () => {
    it('returns empty array for empty input', () => {
        expect(splitInputSequences('')).toEqual([])
    })

    it('returns single normal character or text chunk unchanged', () => {
        expect(splitInputSequences('a')).toEqual(['a'])
        expect(splitInputSequences('hello world')).toEqual(['hello world'])
    })

    it('splits multiple concatenated SGR mouse wheel events', () => {
        const chunk = '\x1b[<64;50;20M\x1b[<64;50;20M\x1b[<64;50;20M'
        expect(splitInputSequences(chunk)).toEqual([
            '\x1b[<64;50;20M',
            '\x1b[<64;50;20M',
            '\x1b[<64;50;20M',
        ])
    })

    it('splits alternating SGR mouse wheel up and down events', () => {
        const chunk = '\x1b[<64;10;5M\x1b[<65;10;5M'
        expect(splitInputSequences(chunk)).toEqual(['\x1b[<64;10;5M', '\x1b[<65;10;5M'])
    })

    it('splits multiple cursor arrow escape sequences', () => {
        const chunk = '\x1b[A\x1b[A\x1b[A'
        expect(splitInputSequences(chunk)).toEqual(['\x1b[A', '\x1b[A', '\x1b[A'])
    })

    it('handles mixed control characters and escape sequences', () => {
        const chunk = '\x03\x1b[B\r'
        expect(splitInputSequences(chunk)).toEqual(['\x03', '\x1b[B', '\r'])
    })

    it('handles lone Escape key', () => {
        expect(splitInputSequences('\x1b')).toEqual(['\x1b'])
    })

    it('handles SS3 sequences (e.g. \\x1bOA)', () => {
        const chunk = '\x1bOA\x1bOB'
        expect(splitInputSequences(chunk)).toEqual(['\x1bOA', '\x1bOB'])
    })

    it('handles modified arrow keys (e.g. \\x1b[1;2A, \\x1b[1;5B)', () => {
        const chunk = '\x1b[1;2A\x1b[1;5B'
        expect(splitInputSequences(chunk)).toEqual(['\x1b[1;2A', '\x1b[1;5B'])
    })

    it('extracts bracketed paste block as an atomic sequence', () => {
        const chunk = '\x1b[200~const foo = 1;\nconst bar = 2;\x1b[201~'
        expect(splitInputSequences(chunk)).toEqual([
            '\x1b[200~const foo = 1;\nconst bar = 2;\x1b[201~',
        ])
    })
})

describe('Input Lexer (parseMouseReport)', () => {
    const mods = { shift: false, alt: false, ctrl: false }

    it('reads a press, a drag and a release of the left button', () => {
        expect(parseMouseReport('\x1b[<0;10;5M')).toEqual({
            kind: 'press',
            button: 0,
            x: 9,
            y: 4,
            ...mods,
        })
        expect(parseMouseReport('\x1b[<32;11;6M')).toEqual({
            kind: 'drag',
            button: 0,
            x: 10,
            y: 5,
            ...mods,
        })
        expect(parseMouseReport('\x1b[<0;11;6m')).toEqual({
            kind: 'release',
            button: 0,
            x: 10,
            y: 5,
            ...mods,
        })
    })

    it('reads the wheel, with its direction as the button', () => {
        expect(parseMouseReport('\x1b[<64;35;10M')).toMatchObject({ kind: 'wheel', button: 0 })
        expect(parseMouseReport('\x1b[<65;35;10M')).toMatchObject({ kind: 'wheel', button: 1 })
        // shift + wheel is still a wheel, never a press
        expect(parseMouseReport('\x1b[<68;35;10M')).toMatchObject({ kind: 'wheel', shift: true })
    })

    it('reads the other buttons and the modifier keys', () => {
        expect(parseMouseReport('\x1b[<1;1;1M')).toMatchObject({ kind: 'press', button: 1 })
        expect(parseMouseReport('\x1b[<2;1;1M')).toMatchObject({ kind: 'press', button: 2 })
        expect(parseMouseReport('\x1b[<4;1;1M')).toMatchObject({ button: 0, shift: true })
        expect(parseMouseReport('\x1b[<8;1;1M')).toMatchObject({ button: 0, alt: true })
        expect(parseMouseReport('\x1b[<16;1;1M')).toMatchObject({ button: 0, ctrl: true })
        // motion with no button down, and the back button, are not the left button
        expect(parseMouseReport('\x1b[<35;1;1M')).toMatchObject({ kind: 'drag', button: 3 })
        expect(parseMouseReport('\x1b[<128;1;1M')).toMatchObject({ kind: 'press', button: 8 })
    })

    it('counts cells from 0 and never below it', () => {
        expect(parseMouseReport('\x1b[<0;1;1M')).toMatchObject({ x: 0, y: 0 })
        expect(parseMouseReport('\x1b[<0;0;0M')).toMatchObject({ x: 0, y: 0 })
    })

    it('returns null for anything that is not one whole mouse report', () => {
        for (const seq of ['', 'a', '\x1b[A', '\x1b[<0;10M', '\x1b[<0;10;5', '\x1b[<0;10;5Mx']) {
            expect(parseMouseReport(seq)).toBeNull()
        }
    })

    it('reads each report of a burst that the lexer splits', () => {
        const burst = '\x1b[<0;3;2M\x1b[<32;4;2M\x1b[<32;9;3M\x1b[<0;9;3m'
        expect(splitInputSequences(burst).map((seq) => parseMouseReport(seq)?.kind)).toEqual([
            'press',
            'drag',
            'drag',
            'release',
        ])
    })
})
