import { PassThrough } from 'node:stream'

import { afterEach, beforeEach, describe, expect, it, type Mock, spyOn } from 'bun:test'

import { DifferentialApp } from '../../src/renderer/app'
import { ScreenBuffer } from '../../src/renderer/buffer'
import { softEdge } from '../../src/renderer/motion'
import {
    highlightLine,
    highlightScreen,
    linesSelectionText,
    screenSelectionText,
    selectedColumns,
    selectionRange,
    writeLine,
    type SegmentSpan,
    type SelectionRange,
} from '../../src/renderer/selection'
import { TerminalController } from '../../src/renderer/terminal'
import {
    formatMarkdownToLines,
    wrapSegments,
    type FormattedLine,
} from '../../src/renderer/views/markdown'
import {
    formatDiffRow,
    formatUserPromptRows,
    MessageLineCache,
} from '../../src/renderer/views/message-line-cache'
import { MessageListView, type MessageItem } from '../../src/renderer/views/message-list-view'
import { THEME } from '../../src/theme'
import * as clipboard from '../../src/utils/clipboard'

/** The chat draws its lines from this column */
const LEFT = THEME.padding.paddingLeft
const LAYOUT = { x: LEFT, maxX: 80 }

/** Every cell of rows 0..lines.length-1 */
const ALL = (lines: FormattedLine[]): SelectionRange => ({
    start: { row: 0, col: 0 },
    end: { row: lines.length - 1, col: 500 },
})

const copyAll = (lines: FormattedLine[], layout = LAYOUT) =>
    linesSelectionText(lines, ALL(lines), layout)

const drawn = (lines: FormattedLine[]) => lines.map((line) => line.map((s) => s.text).join(''))

describe('Mouse selection (model)', () => {
    describe('range', () => {
        it('puts the two ends in reading order, whichever way the drag went', () => {
            const a = { row: 4, col: 10 }
            const b = { row: 2, col: 30 }
            expect(selectionRange(a, b)).toEqual({ start: b, end: a })
            expect(selectionRange(b, a)).toEqual({ start: b, end: a })
            // on one row the column decides
            expect(selectionRange({ row: 1, col: 9 }, { row: 1, col: 3 })).toEqual({
                start: { row: 1, col: 3 },
                end: { row: 1, col: 9 },
            })
        })

        it('gives the columns of each row: first row to its end, last row from its start', () => {
            const range = selectionRange({ row: 2, col: 10 }, { row: 4, col: 6 })
            expect(selectedColumns(range, 1)).toBeNull()
            expect(selectedColumns(range, 2)).toEqual([10, Number.POSITIVE_INFINITY])
            expect(selectedColumns(range, 3)).toEqual([0, Number.POSITIVE_INFINITY])
            // the cell under the pointer is inside the selection
            expect(selectedColumns(range, 4)).toEqual([0, 7])
            expect(selectedColumns(range, 5)).toBeNull()
            expect(
                selectedColumns(selectionRange({ row: 0, col: 3 }, { row: 0, col: 5 }), 0)
            ).toEqual([3, 6])
        })
    })

    describe('text of chat lines', () => {
        it('joins the rows of a wrapped paragraph with no line break', () => {
            const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda'
            const lines = formatMarkdownToLines(text, 20)
            expect(lines.length).toBeGreaterThan(2)
            expect(copyAll(lines)).toBe(text)
        })

        it('joins a long word that was cut in parts with nothing between the parts', () => {
            const url = `https://example.com/${'a'.repeat(50)}`
            const lines = wrapSegments([{ text: `see ${url} now`, style: {} }], 20)
            expect(lines.length).toBeGreaterThan(3)
            expect(copyAll(lines)).toBe(`see ${url} now`)
        })

        it('keeps the line breaks and blank lines that the text has', () => {
            const lines = formatMarkdownToLines('first line\nsecond line\n\nnew paragraph', 60)
            expect(copyAll(lines)).toBe('first line\nsecond line\n\nnew paragraph')
        })

        it('leaves out the indent under a list item and joins its rows', () => {
            const lines = formatMarkdownToLines(
                '- one two three four five six seven eight\n- next',
                20
            )
            expect(drawn(lines)[1]!.startsWith('  ')).toBe(true)
            expect(copyAll(lines)).toBe('• one two three four five six seven eight\n• next')
        })

        it('copies a prompt of the user without its glyph and without the padding of its band', () => {
            const lines = formatUserPromptRows(
                'please explain how the wrap works in this chat\nsecond line',
                40
            )
            // each row is padded to the width of the band
            expect(drawn(lines).at(-1)!.endsWith('  ')).toBe(true)
            expect(copyAll(lines)).toBe(
                'please explain how the wrap works in this chat\nsecond line'
            )
        })

        it('copies code without the indent of the block, and keeps the indent of the code', () => {
            const lines = formatMarkdownToLines('```ts\nfunction a() {\n    return 1\n}\n```', 60)
            expect(drawn(lines)[0]).toBe('  function a() {')
            expect(copyAll(lines)).toBe('function a() {\n    return 1\n}')
        })

        it('copies a table as cells with a tab between them, and no border characters', () => {
            const lines = formatMarkdownToLines(
                '| name | value |\n| --- | --- |\n| alpha | one |\n| beta | two |',
                60
            )
            expect(drawn(lines)[0]).toContain('┌')
            const text = copyAll(lines)
            expect(text).toBe('name\tvalue\nalpha\tone\nbeta\ttwo')
            expect(text).not.toMatch(/[│─┌┐└┘├┤┬┴┼]/)
        })

        it('copies a diff row without its line number and without the padding of its band', () => {
            const lines = [
                formatDiffRow('context', 'const a = 1', 60, 11),
                formatDiffRow('add', 'const b = 2', 60, 12),
            ]
            expect(copyAll(lines)).toBe('  const a = 1\n+ const b = 2')
        })

        it('copies steps, errors and thoughts without their dots and indents', () => {
            const thought =
                'I should look at the files first and then decide what to do about the failing test.'
            const messages: MessageItem[] = [
                { role: 'thinking', content: thought },
                {
                    role: 'tool',
                    toolCall: {
                        id: 't1',
                        name: 'bash',
                        command: 'bun test',
                        input: { command: 'bun test' },
                        status: 'error',
                        output: 'Command failed with exit code 1\nerror: the login test did not pass because the session token was not set in time',
                    },
                },
                { role: 'error', content: 'Something failed', cause: 'the cause', hint: 'a hint' },
            ]
            const cache = new MessageLineCache()
            cache.setThinkingDisplay('full')
            const lines = cache.getLines(messages, 50, { now: 0 })
            const rows = drawn(lines)
            expect(rows.some((row) => row.startsWith(`${THEME.glyphs.step} `))).toBe(true)
            expect(rows.some((row) => row.startsWith('      '))).toBe(true)
            const text = copyAll(lines)
            // the thought and the error line of the command wrap on the screen, not in the copy
            expect(text).toContain(thought)
            expect(text).toContain(
                'error: the login test did not pass because the session token was not set in time'
            )
            expect(text).toContain('\nSomething failed\nthe cause\na hint')
            expect(text).not.toContain(THEME.glyphs.step)
            expect(text).not.toContain(THEME.glyphs.result)
        })

        it('keeps the join of a wrapped row while the end of a reply fades in', () => {
            const line: FormattedLine = [
                { text: '│', style: {}, copy: '\t' },
                { text: 'hello world', style: {}, wrap: ' ' },
            ]
            const edged = softEdge(line, 4, '#111111', '#222222')
            expect(edged.map((seg) => seg.text)).toEqual(['│', 'hel', 'lo w', 'orld'])
            // the marks of a segment that is cut in parts stay on its first part only
            expect(edged.map((seg) => seg.wrap)).toEqual([undefined, ' ', undefined, undefined])
            expect(edged.map((seg) => seg.copy)).toEqual(['\t', undefined, undefined, undefined])
            const cut = softEdge([{ text: 'abcdef', style: {}, copy: '\t' }], 2, '#111111')
            expect(cut.map((seg) => [seg.text, seg.copy])).toEqual([
                ['abcd', '\t'],
                ['ef', ''],
            ])
        })

        it('removes the spaces at the end of every line', () => {
            const lines: FormattedLine[] = [
                [{ text: 'one   ', style: {} }],
                [
                    { text: 'two', style: {} },
                    { text: '    ', style: { bg: '#262629' } },
                ],
            ]
            expect(copyAll(lines)).toBe('one\ntwo')
        })

        it('removes blank lines at the two ends, but not the indent of the first line', () => {
            const lines: FormattedLine[] = [
                [{ text: '', style: {} }],
                [{ text: '    indented', style: {} }],
                [{ text: '', style: {} }],
                [{ text: 'last', style: {} }],
                [{ text: '', style: {} }],
            ]
            expect(copyAll(lines)).toBe('    indented\n\nlast')
        })

        it('takes the selected columns only, on the first and the last row', () => {
            const lines = formatMarkdownToLines('alpha beta gamma\ndelta epsilon zeta', 60)
            // from "beta" on row 0 to "epsilon" on row 1
            const range = selectionRange(
                { row: 0, col: LEFT + 6 },
                { row: 1, col: LEFT + 6 + 'epsilon'.length - 1 }
            )
            expect(linesSelectionText(lines, range, LAYOUT)).toBe('beta gamma\ndelta epsilon')
        })

        it('keeps the columns of wide characters: a cell of a character selects the character', () => {
            const lines = formatMarkdownToLines('你好世界 abc 🎉 end', 60)
            const at = (col: number, to: number) =>
                linesSelectionText(
                    lines,
                    selectionRange({ row: 0, col: LEFT + col }, { row: 0, col: LEFT + to }),
                    LAYOUT
                )
            // 你 is cells 0-1, 好 2-3, 世 4-5, 界 6-7, a space, then abc at 9-11
            expect(at(9, 11)).toBe('abc')
            expect(at(0, 1)).toBe('你')
            // the drag starts on the second cell of 你 and ends on the first cell of 世
            expect(at(1, 4)).toBe('你好世')
            // 🎉 is cells 13-14, so "end" starts at 16
            expect(at(13, 13)).toBe('🎉')
            expect(at(16, 18)).toBe('end')
        })

        it('keeps the columns when the text has bold, code and links', () => {
            const lines = formatMarkdownToLines(
                '**bold** and `code` here [docs](https://x.dev)',
                60
            )
            expect(drawn(lines)[0]).toBe('bold and code here docs (https://x.dev)')
            const range = selectionRange({ row: 0, col: LEFT + 5 }, { row: 0, col: LEFT + 12 })
            expect(linesSelectionText(lines, range, LAYOUT)).toBe('and code')
            expect(copyAll(lines)).toBe('bold and code here docs (https://x.dev)')
        })

        it('takes a selection that starts left of the text and ends right of it', () => {
            const lines = formatMarkdownToLines('short\nlines', 60)
            // the left margin of the chat and the empty cells after the text hold no text
            const range = selectionRange({ row: 0, col: 0 }, { row: 1, col: 79 })
            expect(linesSelectionText(lines, range, LAYOUT)).toBe('short\nlines')
            // a start past the end of the first row takes nothing of that row
            const late = selectionRange({ row: 0, col: 40 }, { row: 1, col: 79 })
            expect(linesSelectionText(lines, late, LAYOUT)).toBe('lines')
        })

        it('takes a selection that ends under the last line', () => {
            const lines = formatMarkdownToLines('one\ntwo', 60)
            const range = selectionRange({ row: 1, col: 0 }, { row: 9, col: 3 })
            // only the lines that exist are given: the caller cuts the range at the end
            expect(linesSelectionText(lines.slice(1), range, LAYOUT)).toBe('two')
        })

        it('starts the text at the first selected row, with no space in front of it', () => {
            const text = 'alpha beta gamma delta epsilon zeta eta theta'
            const lines = formatMarkdownToLines(text, 20)
            const rows = drawn(lines)
            // the first selected row is a wrapped row: nothing joins it to a row above
            expect(linesSelectionText(lines.slice(1), ALL(lines.slice(1)), LAYOUT)).toBe(
                rows.slice(1).join(' ').replace(/\s+/g, ' ').trim()
            )
            // the drag starts after the end of row 0: the text starts on row 1
            const range = selectionRange({ row: 0, col: 70 }, { row: 1, col: 79 })
            expect(linesSelectionText(lines, range, LAYOUT)).toBe(rows[1]!.trim())
        })

        it('copies only what the row shows when a line is cut at the right edge', () => {
            const lines = formatMarkdownToLines('```\nabcdefghijklmnopqrst\n```', 60)
            // 2 columns of margin, 2 of code indent, then 8 columns of text
            expect(copyAll(lines, { x: LEFT, maxX: 12 })).toBe('abcdefgh')
        })
    })

    describe('drawing', () => {
        it('gives the columns of each segment, with wide characters counted as two', () => {
            const buffer = new ScreenBuffer(40, 1)
            const spans: SegmentSpan[] = []
            const line: FormattedLine = [
                { text: '> ', style: {}, copy: '' },
                { text: '你好', style: { bold: true } },
                { text: ' ok', style: {} },
            ]
            writeLine(buffer, line, 2, 0, 40, spans)
            expect(spans.map((s) => [s.from, s.to])).toEqual([
                [2, 4],
                [4, 8],
                [8, 11],
            ])
        })

        it('marks the selected text and not the text that a copy leaves out', () => {
            const buffer = new ScreenBuffer(40, 1)
            const spans: SegmentSpan[] = []
            const line: FormattedLine = [
                { text: '> ', style: {}, copy: '' },
                { text: 'hello', style: { fg: '#89B4F8', dim: true } },
            ]
            writeLine(buffer, line, 2, 0, 40, spans)
            highlightLine(buffer, 0, spans, [0, Number.POSITIVE_INFINITY])
            const marked = Array.from({ length: 40 }, (_, x) => Boolean(buffer.get(x, 0)!.inverse))
            // columns 4-8 hold "hello"; the glyph before it and the empty cells stay as they were
            expect(marked.map((m, x) => (m ? x : -1)).filter((x) => x >= 0)).toEqual([
                4, 5, 6, 7, 8,
            ])
            // one plain look for every selected cell, whatever color the text had
            expect(buffer.get(4, 0)).toMatchObject({ fg: THEME.colors.text, inverse: true })
            expect(buffer.get(4, 0)!.dim).toBeUndefined()
            expect(buffer.get(4, 0)!.char).toBe('h')
        })

        it('marks both cells of a wide character', () => {
            const buffer = new ScreenBuffer(20, 1)
            const spans: SegmentSpan[] = []
            writeLine(buffer, [{ text: 'a你b', style: {} }], 0, 0, 20, spans)
            // only the second cell of 你 is inside the columns
            highlightLine(buffer, 0, spans, [2, 3])
            expect([0, 1, 2, 3].map((x) => Boolean(buffer.get(x, 0)!.inverse))).toEqual([
                false,
                true,
                true,
                false,
            ])
        })
    })

    describe('screen cells', () => {
        const screen = () => {
            const buffer = new ScreenBuffer(20, 4)
            buffer.write(0, 0, '│ Models     │')
            buffer.write(0, 1, '│ 你好 gpt   │')
            buffer.write(2, 3, 'esc close')
            return buffer
        }

        it('copies the cells as they are drawn, without the spaces at the end of a row', () => {
            const buffer = screen()
            const range = selectionRange({ row: 0, col: 2 }, { row: 3, col: 19 })
            expect(screenSelectionText(buffer, range)).toBe(
                'Models     │\n│ 你好 gpt   │\n\n  esc close'
            )
        })

        it('takes whole wide characters and stays inside the screen', () => {
            const buffer = screen()
            // 你 is cells 2-3 and 好 is cells 4-5 of row 1
            expect(
                screenSelectionText(buffer, selectionRange({ row: 1, col: 3 }, { row: 1, col: 4 }))
            ).toBe('你好')
            expect(
                screenSelectionText(
                    buffer,
                    selectionRange({ row: -5, col: 0 }, { row: 99, col: 99 })
                )
            ).toBe('│ Models     │\n│ 你好 gpt   │\n\n  esc close')
        })

        it('marks the selected cells up to the end of the text of each row', () => {
            const buffer = screen()
            highlightScreen(buffer, selectionRange({ row: 2, col: 0 }, { row: 3, col: 19 }))
            const marked = (y: number) =>
                Array.from({ length: 20 }, (_, x) => (buffer.get(x, y)!.inverse ? x : -1)).filter(
                    (x) => x >= 0
                )
            expect(marked(1)).toEqual([])
            expect(marked(2)).toEqual([])
            expect(marked(3)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
        })
    })

    describe('in the message list', () => {
        const messages: MessageItem[] = [
            { role: 'user', content: 'explain the wrap' },
            {
                role: 'assistant',
                content:
                    'Here is a long paragraph that must wrap at the right edge of the chat so the rows can be joined again.\n\nDone.',
            },
        ]
        const rowOf = (buffer: ScreenBuffer, text: string) => {
            for (let y = 0; y < buffer.height; y++) {
                if (buffer.getLine(y).includes(text)) return y
            }
            return -1
        }
        const markedRows = (buffer: ScreenBuffer) => {
            const rows: number[] = []
            for (let y = 0; y < buffer.height; y++) {
                for (let x = 0; x < buffer.width; x++) {
                    if (buffer.get(x, y)!.inverse) {
                        rows.push(y)
                        break
                    }
                }
            }
            return rows
        }

        it('draws the selection and gives its text with wrapped rows joined', () => {
            const plain = new ScreenBuffer(50, 12)
            const first = MessageListView.render(plain, { width: 50, height: 12, messages })
            expect(first.selectedText).toBeUndefined()
            expect(markedRows(plain)).toEqual([])
            const top = rowOf(plain, 'Here is a long')
            const bottom = rowOf(plain, 'Done.')
            expect(bottom - top).toBeGreaterThan(2)

            const buffer = new ScreenBuffer(50, 12)
            const result = MessageListView.render(buffer, {
                width: 50,
                height: 12,
                messages,
                selection: {
                    anchor: { row: first.scroll + top, col: 0 },
                    pointer: { x: 49, y: bottom },
                },
            })
            expect(markedRows(buffer)[0]).toBe(top)
            expect(markedRows(buffer).at(-1)).toBe(bottom)
            expect(result.selectedText?.()).toBe(
                'Here is a long paragraph that must wrap at the right edge of the chat so the rows can be joined again.\n\nDone.'
            )
            // the cells keep their characters: only the look changes
            expect(buffer.getLine(top)).toBe(plain.getLine(top))
        })

        it('keeps the start of the drag on its text when the chat scrolls', () => {
            // each message is one line of text and one blank line: line 20 is message 10
            const many: MessageItem[] = Array.from({ length: 30 }, (_, i) => ({
                role: 'assistant',
                content: `message number ${i}`,
            }))
            const view = (scrollOffset: number) => {
                const buffer = new ScreenBuffer(40, 6)
                const result = MessageListView.render(buffer, {
                    width: 40,
                    height: 6,
                    messages: many,
                    scrollOffset,
                    // the drag began at the end of line 20; the pointer is on row 2, at the left
                    selection: { anchor: { row: 20, col: 39 }, pointer: { x: 0, y: 2 } },
                })
                return { buffer, result }
            }
            // line 20 is on row 2, under the pointer
            const before = view(18)
            expect(before.result.scroll).toBe(18)
            expect(before.result.selectedText?.()).toBe('message number 10')
            expect(markedRows(before.buffer)).toEqual([2])

            // the wheel moves the chat 4 lines up; the pointer stays on row 2 of the screen
            const after = view(14)
            expect(after.result.selectedText?.()).toBe(
                'message number 8\n\nmessage number 9\n\nmessage number 10'
            )
            // rows 2 and 4 show messages 8 and 9; message 10 is now under the view
            expect(markedRows(after.buffer)).toEqual([2, 4])
        })

        it('selects to the end of the last row when the pointer is under the chat', () => {
            const buffer = new ScreenBuffer(50, 12)
            const base = MessageListView.render(new ScreenBuffer(50, 12), {
                width: 50,
                height: 12,
                messages,
            })
            const result = MessageListView.render(buffer, {
                width: 50,
                height: 12,
                messages,
                selection: {
                    anchor: { row: base.scroll, col: 0 },
                    // far under the view, in its first column
                    pointer: { x: 0, y: 30 },
                },
            })
            expect(result.selectedText?.().endsWith('Done.')).toBe(true)
        })
    })
})

describe('Mouse selection (app)', () => {
    const REPLY =
        'Here is a long paragraph that must wrap at the right edge of the chat so the rows can be joined again.'
    // the tests must not write to the clipboard of the machine they run on
    let copy: Mock<typeof clipboard.writeToClipboard>
    let app: DifferentialApp

    const press = (x: number, y: number, button = 0) =>
        app.handleKey(`\x1b[<${button};${x + 1};${y + 1}M`)
    const dragTo = (x: number, y: number, button = 0) =>
        app.handleKey(`\x1b[<${32 + button};${x + 1};${y + 1}M`)
    const release = (x: number, y: number, button = 0) =>
        app.handleKey(`\x1b[<${button};${x + 1};${y + 1}m`)
    const wheelUp = () => app.handleKey('\x1b[<64;10;5M')
    const wheelDown = () => app.handleKey('\x1b[<65;10;5M')
    const copied = () => copy.mock.calls.map((call) => call[0])

    const rowOf = (text: string) => {
        const buffer = app.screen.backBuffer
        for (let y = 0; y < buffer.height; y++) {
            if (buffer.getLine(y).includes(text)) return y
        }
        throw new Error(`"${text}" is not on the screen`)
    }
    const markedText = () => {
        const buffer = app.screen.backBuffer
        const rows: string[] = []
        for (let y = 0; y < buffer.height; y++) {
            let row = ''
            for (let x = 0; x < buffer.width; x++) {
                const cell = buffer.get(x, y)!
                if (cell.inverse) row += cell.char
            }
            if (row) rows.push(row)
        }
        return rows
    }
    const chat = () => {
        app.state.messages.push({ role: 'user', content: 'explain the wrap' })
        app.state.messages.push({ role: 'assistant', content: `${REPLY}\n\nDone.` })
        app.render()
    }
    const history = (count: number) => {
        for (let i = 0; i < count; i++) {
            app.state.messages.push({ role: 'assistant', content: `message number ${i}` })
        }
        app.render()
    }

    beforeEach(() => {
        copy = spyOn(clipboard, 'writeToClipboard').mockReturnValue('copied')
        const terminal = new TerminalController({
            stdin: new PassThrough() as any,
            stdout: new PassThrough() as any,
            handleSignals: false,
        })
        app = new DifferentialApp({ terminal, width: 60, height: 24, cliVersion: '0.4.27' })
        app.start()
    })

    afterEach(() => {
        app.stop()
        copy.mockRestore()
    })

    it('copies the text of a drag over the chat when the button is released', () => {
        chat()
        const top = rowOf('Here is a long')
        const bottom = rowOf('Done.')

        press(0, top)
        expect(markedText()).toEqual([])
        dragTo(59, bottom)
        // the selected text is drawn inverted while the button is down
        expect(markedText().join(' ').replace(/\s+/g, ' ')).toBe(`${REPLY} Done.`)
        expect(copy).not.toHaveBeenCalled()

        release(59, bottom)
        // the rows of the wrapped paragraph are one line again
        expect(copied()).toEqual([`${REPLY}\n\nDone.`])
        expect(app.state.toast).toEqual({
            message: 'Copied selection to clipboard.',
            variant: 'success',
        })
        expect(markedText()).toEqual([])
    })

    it('copies the prompt of the user without the glyph and the band', () => {
        chat()
        const row = rowOf('explain the wrap')
        press(0, row)
        dragTo(59, row)
        release(59, row)
        expect(copied()).toEqual(['explain the wrap'])
    })

    it('takes the last position from the release, and a drag can go up', () => {
        chat()
        const row = rowOf('Done.')
        const col = app.screen.backBuffer.getLine(row).indexOf('Done.')
        press(col + 4, row)
        dragTo(col + 3, row)
        release(col, row)
        expect(copied()).toEqual(['Done.'])
    })

    it('does nothing new on a click with no drag', () => {
        chat()
        const row = rowOf('Done.')
        const before = JSON.stringify({ ...app.state, messages: undefined })
        press(5, row)
        release(5, row)
        expect(copy).not.toHaveBeenCalled()
        expect(app.state.toast).toBeNull()
        expect(markedText()).toEqual([])
        expect(JSON.stringify({ ...app.state, messages: undefined })).toBe(before)
    })

    it('ignores a drag with another button, and a drag over empty cells', () => {
        chat()
        const row = rowOf('Done.')
        press(2, row, 2)
        dragTo(20, row, 2)
        release(20, row, 2)
        expect(copy).not.toHaveBeenCalled()

        // the cells right of "Done." hold no text
        press(30, row)
        dragTo(50, row)
        expect(markedText()).toEqual([])
        release(50, row)
        expect(copy).not.toHaveBeenCalled()
        expect(app.state.toast).toBeNull()
    })

    it('keeps the wheel: it scrolls the chat, also in the middle of a drag', () => {
        history(40)
        expect(app.state.scrollOffset).toBeUndefined()
        wheelUp()
        expect(app.state.isReadingMode).toBe(true)
        const scrolled = app.state.scrollOffset!
        wheelDown()
        expect(app.state.scrollOffset).toBeUndefined()
        expect(app.state.isReadingMode).toBe(false)

        // a drag from the last message up, then the wheel brings older lines under the pointer
        const last = rowOf('message number 39')
        const first = rowOf('message number 37')
        press(30, last)
        dragTo(0, first)
        wheelUp()
        expect(app.state.scrollOffset).toBe(scrolled)
        release(0, first)
        const text = copied()[0]!
        expect(text.endsWith('message number 39')).toBe(true)
        // the pointer was on message 37; 3 lines up is the blank line under message 35
        expect(text.split('\n')[0]).toBe('message number 36')
    })

    it('says what the copy did, and never "copied" when nothing was copied', () => {
        chat()
        const row = rowOf('Done.')
        const select = () => {
            press(0, row)
            dragTo(59, row)
            release(59, row)
            return app.state.toast
        }
        copy.mockReturnValue('sent')
        expect(select()).toEqual({ message: 'Sent to the terminal clipboard.', variant: 'info' })
        copy.mockReturnValue('failed')
        expect(select()).toEqual({ message: 'Could not copy to the clipboard.', variant: 'error' })
    })

    it('ends a drag when a key comes, so a lost release cannot leave a selection', () => {
        chat()
        const row = rowOf('Done.')
        press(0, row)
        dragTo(59, row)
        expect(markedText()).toEqual(['Done.'])
        app.handleKey('a')
        expect(app.state.input).toBe('a')
        expect(markedText()).toEqual([])
        release(59, row)
        expect(copy).not.toHaveBeenCalled()
    })

    it('never passes the motion of a drag to a key handler', () => {
        chat()
        app.handleKey('\x12')
        expect(app.state.activeOverlay).toBe('promptsearch')
        press(3, 3)
        dragTo(8, 3)
        dragTo(9, 4)
        expect(app.state.activeOverlay).toBe('promptsearch')
        expect(app.state.input).toBe('')
    })

    it('reads a mouse report that comes in two chunks, and types none of it', () => {
        history(40)
        const feed = (chunk: string) => (app as any).stdinListener(Buffer.from(chunk))
        const last = rowOf('message number 39')
        const first = rowOf('message number 38')
        const drag = `\x1b[<32;1;${first + 1}M`
        feed(`\x1b[<0;30;${last + 1}M${drag.slice(0, 6)}`)
        feed(`${drag.slice(6)}\x1b[<0;1;${first + 1}`)
        feed('m')
        expect(copied()).toEqual(['message number 38\n\nmessage number 39'])
        expect(app.state.input).toBe('')

        // a wheel report cut in two scrolls one time
        feed('\x1b[<64;10')
        feed(';5M')
        expect(app.state.scrollOffset).toBe((app as any).maxScroll - 3)
        // the first part of a report that never ends is dropped when a key comes
        feed('\x1b[<64;10')
        feed('a')
        expect(app.state.input).toBe('a')
    })

    it('copies the prompt box and other parts of the screen as they are drawn', () => {
        for (const ch of 'fix the login bug') app.handleKey(ch)
        const row = rowOf('fix the login bug')
        const col = app.screen.backBuffer.getLine(row).indexOf('fix')
        press(col, row)
        dragTo(col + 'fix the login'.length - 1, row)
        expect(markedText()).toEqual(['fix the login'])
        release(col + 'fix the login'.length - 1, row)
        expect(copied()).toEqual(['fix the login'])
        expect(app.state.input).toBe('fix the login bug')
    })

    it('selects in a panel, and in the chat over it', () => {
        chat()
        app.state.activeOverlay = 'help'
        app.state.helpActiveTab = 'shortcuts'
        app.render()
        const panelRow = rowOf('Open slash commands')
        const col = app.screen.backBuffer.getLine(panelRow).indexOf('Open')
        press(col, panelRow)
        dragTo(col + 'Open slash'.length - 1, panelRow)
        release(col + 'Open slash'.length - 1, panelRow)
        expect(copied()).toEqual(['Open slash'])

        const chatRow = rowOf('Done.')
        press(0, chatRow)
        dragTo(59, chatRow)
        release(59, chatRow)
        expect(copied()[1]).toBe('Done.')
        expect(app.state.activeOverlay).toBe('help')
    })

    it('moves a panel with the wheel as the arrow keys do', () => {
        app.state.activeOverlay = 'help'
        app.state.helpActiveTab = 'commands'
        app.render()
        expect(app.state.helpCmdSelectedIndex).toBe(0)
        wheelDown()
        wheelDown()
        expect(app.state.helpCmdSelectedIndex).toBe(2)
        wheelUp()
        expect(app.state.helpCmdSelectedIndex).toBe(1)
    })

    it('does not move the answer of an approval panel with the wheel', async () => {
        const answer = app.requestToolPermission({
            toolName: 'run_command',
            commandOrTarget: 'ls',
            diffLines: [],
        })
        expect(app.state.activeOverlay).toBe('tool_permission')
        const selected = app.state.toolPermissionSelectedIndex
        wheelDown()
        wheelUp()
        wheelUp()
        expect(app.state.toolPermissionSelectedIndex).toBe(selected)
        expect(app.state.activeOverlay).toBe('tool_permission')
        app.handleKey('y')
        expect(await answer).toBe('approve')
    })
})
