import { describe, expect, it } from 'bun:test'

import { cutScrollback, withoutOpenEnd, withoutQueries } from '../../src/terminal-scrollback'

const ESC = '\u001b'

// #664 item 6: a replay started inside an escape sequence
describe('cutScrollback', () => {
    it('keeps short output, and cuts long output after a line break', () => {
        expect(cutScrollback('one\ntwo\n', 8)).toBe('one\ntwo\n')
        expect(cutScrollback('one\ntwo\nthree\n', 8)).toBe('three\n')
        // the limit falls on the start of a line: that line stays
        expect(cutScrollback('one\ntwo\n', 4)).toBe('two\n')
    })

    it('starts at a whole character or sequence when no line break is near', () => {
        const red = `${ESC}[31m`
        const text = `ab🙂${red}cd`
        expect(cutScrollback(text, 9)).toBe(`🙂${red}cd`)
        // inside the emoji, then inside the sequence
        expect(cutScrollback(text, 8)).toBe(`${red}cd`)
        expect(cutScrollback(text, 7)).toBe(`${red}cd`)
        expect(cutScrollback(text, 6)).toBe('cd')
        // a line break too far away is not worth the output before it
        const far = `${'x'.repeat(20_000)}\nend`
        expect(cutScrollback(far, 19_000)).toHaveLength(19_000)
    })

    it('starts at the same clean places for every kind of sequence, wherever the limit falls', () => {
        const units = [
            'a',
            `${ESC}[12;40H`,
            `${ESC}[?1049h`,
            '日',
            `${ESC}]0;a title\u0007`,
            `${ESC}]8;;http://localhost:3000${ESC}\\`,
            `${ESC}Pq#0;1${ESC}\\`,
            `${ESC}(B`,
            `${ESC}7`,
            '🙂',
            `${ESC}[0m`,
            'z',
        ]
        const text = units.join('')
        const clean = units.map((_, index) => units.slice(index).join(''))
        for (let limit = 0; limit <= text.length; limit += 1) {
            expect(['', ...clean]).toContain(cutScrollback(text, limit))
        }
    })

    it('a line break inside a sequence is not a place to cut', () => {
        const picture = `${ESC}Pq one\ntwo\nthree${ESC}\\`
        expect(cutScrollback(`${picture}done`, 15)).toBe('done')
    })

    it('stays right over many small chunks that split the sequences', () => {
        const frame = `${ESC}[1;1H${ESC}[38;5;200mrow${ESC}[0m`
        const stream = frame.repeat(200)
        let buffer = ''
        for (let at = 0; at < stream.length; at += 7) {
            buffer = cutScrollback(buffer + stream.slice(at, at + 7), 100)
            expect(buffer.length).toBeLessThanOrEqual(100)
            // the start is one of the units of the frame, never the middle of a sequence
            expect([`${ESC}[`, 'row', 'ow', 'w'].some((start) => buffer.startsWith(start))).toBe(
                true
            )
        }
        expect(stream.endsWith(buffer)).toBe(true)
    })

    it('a sequence longer than the limit keeps its start until it ends', () => {
        const open = `${ESC}]52;c;${'A'.repeat(300)}`
        let buffer = cutScrollback(open, 100)
        expect(buffer).toHaveLength(100)
        expect(buffer.startsWith(`${ESC}]`)).toBe(true)
        buffer = cutScrollback(`${buffer}AAAA\u0007$ `, 100)
        expect(buffer).toBe('$ ')
    })

    it('a broken sequence does not stop the cut', () => {
        expect(cutScrollback(`${ESC}[3\u0001x${ESC}${ESC}[0mabc\nend`, 5)).toBe('end')
    })
})

describe('withoutQueries', () => {
    it('drops the questions a terminal would answer again', () => {
        const asks = [
            `${ESC}[6n`,
            `${ESC}[?6n`,
            `${ESC}[5n`,
            `${ESC}[c`,
            `${ESC}[>0c`,
            `${ESC}[?2026$p`,
            `${ESC}[?u`,
            `${ESC}]11;?\u0007`,
            `${ESC}]4;1;?${ESC}\\`,
            `${ESC}P$qm${ESC}\\`,
        ]
        expect(withoutQueries(`a${asks.join('')}b`)).toBe('ab')
    })

    it('keeps colours, moves, titles, modes and a colour that is set', () => {
        const kept = [
            `${ESC}[1;31mred${ESC}[0m`,
            `${ESC}[12;1H`,
            `${ESC}[?1049h`,
            `${ESC}[!p`,
            `${ESC}]0;what is this?\u0007`,
            `${ESC}]11;#000000\u0007`,
            'cost: 6n [c\n',
        ].join('')
        expect(withoutQueries(kept)).toBe(kept)
    })
})

// #664 item 1: output that is read later is added after the saved output
describe('withoutOpenEnd', () => {
    it('keeps output that ends at a whole character or sequence', () => {
        for (const text of [
            '',
            'one\r\n$ ',
            `${ESC}[31mred${ESC}[0m`,
            `title${ESC}]0;x\u0007`,
            '🙂',
        ]) {
            expect(withoutOpenEnd(text)).toBe(text)
        }
    })

    it('drops a sequence that the end cuts off', () => {
        expect(withoutOpenEnd(`$ ${ESC}`)).toBe('$ ')
        expect(withoutOpenEnd(`$ ${ESC}[3`)).toBe('$ ')
        expect(withoutOpenEnd(`$ ${ESC}[38;5;`)).toBe('$ ')
        expect(withoutOpenEnd(`${ESC}[0m$ ${ESC}]0;half a title`)).toBe(`${ESC}[0m$ `)
        expect(withoutOpenEnd(`$ ${ESC}]0;title${ESC}`)).toBe('$ ')
    })
})
