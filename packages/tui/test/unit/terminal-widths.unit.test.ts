import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'

import { afterEach, describe, expect, it } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { ScreenBuffer } from '../../src/renderer/buffer'
import {
    DEFAULT_WIDTH_PROFILE,
    sanitizeText,
    setWidthProfile,
    sliceToWidth,
    stringWidth,
} from '../../src/renderer/cell'
import { computeDiff } from '../../src/renderer/diff'
import { DifferentialScreen } from '../../src/renderer/screen'
import { TerminalController } from '../../src/renderer/terminal'
import { formatMarkdownToLines } from '../../src/renderer/views/markdown'
import { formatDiffRow, formatUserPromptRows } from '../../src/renderer/views/message-line-cache'
import {
    profileFromColumns,
    takeCursorReports,
    WIDTH_PROBE_REPLIES,
    widthProbeSequence,
} from '../../src/renderer/width-probe'
import { captureConsole } from '../../src/utils/console-capture'

afterEach(() => {
    setWidthProfile(DEFAULT_WIDTH_PROFILE)
})

/** Everything the diff sends that is not a CSI sequence */
function drawnText(output: string): string {
    // eslint-disable-next-line no-control-regex
    return output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

function hasControl(text: string): boolean {
    // eslint-disable-next-line no-control-regex
    return /[\x00-\x1f\x7f-\x9f]/.test(text)
}

function fakeTerminal(columns = 20, rows = 4) {
    const written: string[] = []
    const stdout = { write: (d: string) => (written.push(d), true), columns, rows, isTTY: false }
    const stdin = { isTTY: false, on() {}, removeListener() {} }
    const terminal = new TerminalController({
        stdout: stdout as any,
        stdin: stdin as any,
        handleSignals: false,
    })
    return { terminal, written }
}

describe('sanitizeText', () => {
    it('returns clean text as it is', () => {
        const text = 'plain text, with नमस्ते and 你好'
        expect(sanitizeText(text)).toBe(text)
    })

    it('removes color codes and other escape sequences', () => {
        expect(sanitizeText('result: \x1b[31mFAIL\x1b[0m done')).toBe('result: FAIL done')
        expect(sanitizeText('a\x1b[2J\x1b[Hb')).toBe('ab')
        expect(sanitizeText('link \x1b]8;;https://x.dev\x07here\x1b]8;;\x07.')).toBe('link here.')
        expect(sanitizeText('title\x1b]0;hi\x1b\\ end')).toBe('title end')
    })

    it('removes control characters and keeps line breaks', () => {
        expect(sanitizeText('abc\x07def\bghi\x00\x0e')).toBe('abcdefghi')
        expect(sanitizeText('one\ntwo\r\nthree')).toBe('one\ntwo\r\nthree')
    })

    it('expands tabs to the next tab stop of their line', () => {
        expect(sanitizeText('\tx')).toBe('    x')
        expect(sanitizeText('ab\tx')).toBe('ab  x')
        expect(sanitizeText('abcd\tx')).toBe('abcd    x')
        expect(sanitizeText('a\tb\nab\tc')).toBe('a   b\nab  c')
        expect(sanitizeText('你\tx')).toBe('你  x')
    })

    it('joins a letter and its accent into one code point', () => {
        expect(sanitizeText('cafe\u0301')).toBe('caf\u00e9')
    })
})

describe('text reaches the terminal with no control characters', () => {
    function draw(lines: { text: string; style?: any }[][], width = 60): string {
        const back = new ScreenBuffer(width, Math.max(1, lines.length))
        lines.forEach((line, y) => {
            let x = 0
            for (const seg of line) x = back.write(x, y, seg.text, seg.style).x
        })
        return drawnText(computeDiff(new ScreenBuffer(width, Math.max(1, lines.length)), back))
    }

    it('in markdown, code blocks, diff rows and prompts', () => {
        const cases = [
            formatMarkdownToLines('```go\nfunc main() {\n\tfmt.Println("hi")\n}\n```', 60),
            formatMarkdownToLines('name\tvalue\x07 \x1b[31mred\x1b[0m \x1b[2J', 60),
            [formatDiffRow('add', '\tif err != nil {', 60, 12)],
            formatUserPromptRows('col1\tcol2 \x1b[1mbold\x1b[0m', 60),
        ]
        for (const lines of cases) expect(hasControl(draw(lines))).toBe(false)
    })

    it('keeps tab indentation of code as spaces', () => {
        const text = draw(formatMarkdownToLines('```\n\tindented\n```', 60))
        expect(text).toContain('    indented')
    })

    it('the cell writer drops a raw control character and draws a tab as one space', () => {
        const back = new ScreenBuffer(20, 1)
        const end = back.write(0, 0, 'a\tb\x1b[31mc\x07d')
        expect(back.getLine(0).trimEnd()).toBe('a b[31mcd')
        expect(end.x).toBe(9)
        expect(stringWidth('a\tb')).toBe(3)
    })
})

describe('width rules of the terminal', () => {
    it('counts one cell per code point on a per-code-point terminal', () => {
        setWidthProfile({ perCodePoint: true })
        expect(stringWidth('सक्रिय के')).toBe(9)
        expect(stringWidth('मराठी')).toBe(5)
        expect(stringWidth('中文')).toBe(4)
        expect(stringWidth('abc')).toBe(3)
        expect(sliceToWidth('सक्रिय के', 4)).toBe('सक्र')
    })

    it('leaves out emoji selectors and joiners there, and draws a flag as letters', () => {
        setWidthProfile({ perCodePoint: true })
        const back = new ScreenBuffer(30, 1)
        const end = back.write(0, 0, '⚠️ 👨‍👩‍👧 🇮🇳 👍🏽 1️⃣|')
        expect(back.getLine(0).trimEnd()).toBe('⚠ 👨👩👧 IN 👍 1|')
        expect(end.x).toBe(stringWidth('⚠️ 👨‍👩‍👧 🇮🇳 👍🏽 1️⃣|'))
        expect(end.x).toBe(17)
    })

    it('keeps one cell per cluster on other terminals', () => {
        expect(stringWidth('सक्रिय के')).toBe(5)
        expect(stringWidth('👨‍👩‍👧')).toBe(2)
        expect(stringWidth('⚠️')).toBe(2)
    })

    it('follows the measured rules for selectors, joined emoji and Indic text', () => {
        setWidthProfile({ vs16Width: 1, zwjJoined: false })
        expect(stringWidth('⚠️')).toBe(1)
        expect(stringWidth('👨‍👩‍👧')).toBe(6)
        setWidthProfile({ spacingMarkWidth: 1, conjunctSum: true })
        // क + ि, and क + virama + क
        expect(stringWidth('\u0915\u093f')).toBe(2)
        expect(stringWidth('\u0915\u094d\u0915')).toBe(2)
        const back = new ScreenBuffer(10, 1)
        expect(back.write(0, 0, '\u0915\u093fx').x).toBe(3)
        expect(back.get(1, 0)?.width).toBe(0)
    })
})

describe('width probe', () => {
    it('asks for the cursor position once per sample and leaves the row empty', () => {
        const sequence = widthProbeSequence()
        expect(sequence.split('\x1b[6n').length - 1).toBe(WIDTH_PROBE_REPLIES)
        expect(sequence.endsWith('\x1b[1;1H\x1b[2K')).toBe(true)
    })

    it('takes cursor reports out of the input and keeps the keys', () => {
        const taken = takeCursorReports('a\x1b[1;3Rb\x1b[1;10R\x1b[A', 6)
        expect(taken.columns).toEqual([2, 9])
        expect(taken.rest).toBe('ab\x1b[A')
        expect(taken.carry).toBe('')
    })

    it('holds back a report that is cut at the end of a chunk', () => {
        const first = takeCursorReports('x\x1b[1;', 6)
        expect(first.rest).toBe('x')
        expect(first.carry).toBe('\x1b[1;')
        expect(takeCursorReports(`${first.carry}4R`, 6).columns).toEqual([3])
    })

    it('leaves later reports alone once it has all it wanted', () => {
        expect(takeCursorReports('\x1b[1;3R\x1b[1;5R', 1)).toEqual({
            columns: [2],
            rest: '\x1b[1;5R',
            carry: '',
        })
    })

    it('reads the rules of an old ConPTY, of a cluster terminal, and rejects nonsense', () => {
        expect(profileFromColumns([2, 2, 2, 8, 2, 3])).toEqual({
            perCodePoint: true,
            vs16Width: 2,
            zwjJoined: false,
            spacingMarkWidth: 0,
            conjunctSum: false,
        })
        expect(profileFromColumns([2, 1, 1, 2, 2, 2])).toEqual({
            perCodePoint: false,
            vs16Width: 1,
            zwjJoined: true,
            spacingMarkWidth: 1,
            conjunctSum: true,
        })
        expect(profileFromColumns([5, 1, 2, 2, 1, 1])).toBeNull()
        expect(profileFromColumns([2, 1])).toBeNull()
    })
})

describe('diff on rows with characters of uncertain width', () => {
    it('sets the cursor again after a joined or shaped character', () => {
        const back = new ScreenBuffer(12, 1)
        back.write(0, 0, 'aक्रिb')
        const out = computeDiff(new ScreenBuffer(12, 1), back)
        expect(out).toBe('\x1b[1;1Haक्रि\x1b[1;3Hb\x1b[1;4H\x1b[K')
    })

    it('draws the whole row again when any cell of such a row changes', () => {
        const front = new ScreenBuffer(12, 2)
        const back = new ScreenBuffer(12, 2)
        for (const buffer of [front, back]) {
            buffer.write(0, 0, 'के ok')
            buffer.write(0, 1, 'plain row')
        }
        back.write(4, 0, 'x')
        back.write(4, 1, 'x')
        const out = computeDiff(front, back)
        // Row 1 from its first column, row 2 only the changed cell
        expect(out.startsWith('\x1b[1;1Hके\x1b[1;2H okx\x1b[1;6H\x1b[K')).toBe(true)
        expect(out).toContain('\x1b[2;5Hx')
        expect(drawnText(out)).not.toContain('plain')
    })

    it('draws the whole row again when a shaped character goes away', () => {
        const front = new ScreenBuffer(8, 1)
        front.write(0, 0, 'के ab')
        const back = new ScreenBuffer(8, 1)
        back.write(3, 0, 'b')
        const out = computeDiff(front, back)
        expect(out).toBe('\x1b[1;1H   b\x1b[1;5H\x1b[K')
    })

    it('leaves an unchanged row alone', () => {
        const front = new ScreenBuffer(8, 1)
        const back = new ScreenBuffer(8, 1)
        front.write(0, 0, 'के ab')
        back.write(0, 0, 'के ab')
        expect(computeDiff(front, back)).toBe('')
    })
})

describe('full repaint', () => {
    it('erases the terminal first and skips blank cells', () => {
        const back = new ScreenBuffer(10, 2)
        back.write(2, 1, 'hi')
        const out = computeDiff(new ScreenBuffer(10, 2), back, {
            forceFullRedraw: true,
            eraseFirst: true,
        })
        expect(out).toBe('\x1b[0m\x1b[2J\x1b[2;3Hhi')
    })

    it('invalidate() makes the next frame erase and draw everything, once', () => {
        const { terminal, written } = fakeTerminal()
        const screen = new DifferentialScreen({ terminal, synchronized: false })
        screen.write(0, 0, 'hello')
        screen.render()
        written.length = 0

        screen.render()
        expect(written.join('')).toBe('')

        screen.invalidate()
        screen.render()
        expect(written.join('')).toBe('\x1b[0m\x1b[2J\x1b[1;1Hhello')
        written.length = 0
        screen.render()
        expect(written.join('')).toBe('')
    })

    it('turns line wrap off while it owns the screen and on again after', () => {
        const { terminal, written } = fakeTerminal()
        const screen = new DifferentialScreen({ terminal, synchronized: false })
        screen.start()
        expect(written.join('')).toContain('\x1b[?7l')
        written.length = 0
        screen.stop()
        expect(written.join('')).toContain('\x1b[?7h')
    })
})

describe('captureConsole', () => {
    it('sends console output to the log file and puts the console back', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-console-'))
        const logPath = path.join(dir, 'logs', 'tui.log')
        const before = console.warn
        const restore = captureConsole(logPath)
        try {
            console.warn('[gemini provider] candidate reached %s', 'MAX_TOKENS')
            console.error('Agent Loop Error:', new Error('boom').message)
        } finally {
            restore()
        }
        expect(console.warn).toBe(before)
        const log = fs.readFileSync(logPath, 'utf-8')
        expect(log).toContain('warn [gemini provider] candidate reached MAX_TOKENS')
        expect(log).toContain('error Agent Loop Error: boom')
        fs.rmSync(dir, { recursive: true, force: true })
    })
})

describe('the app repairs the screen', () => {
    function startApp(options: Record<string, unknown> = {}) {
        const stdout = new PassThrough()
        const chunks: string[] = []
        stdout.on('data', (d) => chunks.push(d.toString()))
        const terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: stdout as any,
            handleSignals: false,
        })
        const app = new DifferentialApp({ terminal, width: 60, height: 16, ...options })
        app.start()
        chunks.length = 0
        return { app, output: () => chunks.join(''), reset: () => (chunks.length = 0) }
    }

    it('erases the terminal when the message list is replaced (/clear, another session)', () => {
        const { app, output, reset } = startApp()
        app.state.messages.push({ role: 'user', content: 'सक्रिय के' } as any)
        app.render()
        expect(output()).not.toContain('\x1b[2J')
        reset()

        app.state.messages = []
        app.render()
        expect(output()).toContain('\x1b[2J')
        reset()
        app.render()
        expect(output()).not.toContain('\x1b[2J')
        app.stop()
    })

    it('erases and redraws on alt+r, also while a menu is open', () => {
        const { app, output, reset } = startApp()
        app.handleKey('\x1br')
        expect(output()).toContain('\x1b[2J')
        reset()
        app.handleKey('/')
        app.handleKey('\x1br')
        expect(output()).toContain('\x1b[2J')
        expect(app.state.input).toBe('/')
        app.stop()
    })

    it('keeps console output off the screen while it runs', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-console-'))
        const logPath = path.join(dir, 'tui.log')
        const before = console.warn
        const { app, output } = startApp({ consoleLogPath: logPath })
        console.warn('stray warning')
        expect(output()).not.toContain('stray warning')
        app.stop()
        expect(console.warn).toBe(before)
        expect(fs.readFileSync(logPath, 'utf-8')).toContain('warn stray warning')
        fs.rmSync(dir, { recursive: true, force: true })
    })
})
