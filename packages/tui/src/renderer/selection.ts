import { THEME } from '../theme'

import { ScreenBuffer } from './buffer'
import { sliceToWidth } from './cell'
import { lineWrap, type FormattedLine, type TextSegment } from './views/markdown'

/**
 * Text selection with the mouse. The terminal sends the mouse to December (for the wheel),
 * so it does not select text itself: December tracks the drag, draws the selected cells and
 * copies their text on release.
 */

/** One end of a selection, in cells. `row` is a screen row, or a line of the chat history. */
export interface SelectionPoint {
    row: number
    col: number
}

/** A selection in reading order. The cells of both ends are inside it. */
export interface SelectionRange {
    start: SelectionPoint
    end: SelectionPoint
}

/** The columns [from, to) that one segment of a line took when it was drawn */
export interface SegmentSpan {
    from: number
    to: number
    segment: TextSegment
}

/** Where the chat draws a line: its first column, and the column it is cut at */
interface LineLayout {
    x: number
    maxX: number
}

/** The selection between two cells, in whichever order the drag went */
export function selectionRange(a: SelectionPoint, b: SelectionPoint): SelectionRange {
    const inOrder = a.row < b.row || (a.row === b.row && a.col <= b.col)
    return inOrder ? { start: a, end: b } : { start: b, end: a }
}

/**
 * The columns [from, to) of `row` inside the range, or null when the row is outside it.
 * As in a terminal, the first row runs to its end and the last row starts at its left edge.
 */
export function selectedColumns(range: SelectionRange, row: number): [number, number] | null {
    if (row < range.start.row || row > range.end.row) return null
    const from = row === range.start.row ? Math.max(0, range.start.col) : 0
    const to = row === range.end.row ? range.end.col + 1 : Number.POSITIVE_INFINITY
    return [from, to]
}

/**
 * Writes one line of styled text at (x, y), cut at column `maxX`, and gives the columns of
 * each segment. The chat draws its rows with this and a copy reads them back with it, so
 * both agree on the column of every character.
 */
export function writeLine(
    buffer: ScreenBuffer,
    line: FormattedLine,
    x: number,
    y: number,
    maxX: number,
    spans?: SegmentSpan[]
): void {
    let currX = x
    for (const seg of line) {
        if (currX >= maxX) break
        // Clip by terminal columns so wide characters never spill onto the next row
        const text = sliceToWidth(seg.text, maxX - currX)
        if (!text) continue
        const nextX = buffer.write(currX, y, text, seg.style).x
        spans?.push({ from: currX, to: nextX, segment: seg })
        currX = nextX
    }
}

/**
 * Moves the two edges out to whole characters: a wide character (CJK, emoji) takes two
 * cells, and a selection that holds one of them holds the character.
 */
function wholeCells(buffer: ScreenBuffer, y: number, from: number, to: number): [number, number] {
    let start = Math.max(0, from)
    let end = Math.min(buffer.width, to)
    while (start > 0 && start < end && buffer.get(start, y)?.width === 0) start--
    while (end > start && end < buffer.width && buffer.get(end, y)?.width === 0) end++
    return [start, end]
}

function cellsText(buffer: ScreenBuffer, y: number, from: number, to: number): string {
    let text = ''
    for (let x = from; x < to; x++) text += buffer.get(x, y)?.char ?? ''
    return text
}

/** Draws cells [from, to) of a row as selected: the text color, inverted */
function highlightCells(buffer: ScreenBuffer, y: number, from: number, to: number): void {
    for (let x = from; x < to; x++) {
        const cell = buffer.get(x, y)
        if (!cell) continue
        cell.fg = THEME.colors.text
        cell.bg = undefined
        cell.dim = undefined
        cell.inverse = true
    }
}

/** The part of the selected columns that one drawn segment holds, or null */
function selectedPart(
    buffer: ScreenBuffer,
    y: number,
    span: SegmentSpan,
    columns: [number, number]
): [number, number] | null {
    const from = Math.max(span.from, columns[0])
    const to = Math.min(span.to, columns[1])
    if (from >= to) return null
    const [start, end] = wholeCells(buffer, y, from, to)
    return [Math.max(span.from, start), Math.min(span.to, end)]
}

/**
 * Marks the selected text of one chat row that was drawn with writeLine(). Text that a copy
 * leaves out (borders, indents, padding) keeps its look, so the mark shows what is copied.
 */
export function highlightLine(
    buffer: ScreenBuffer,
    y: number,
    spans: SegmentSpan[],
    columns: [number, number] | null
): void {
    if (!columns) return
    for (const span of spans) {
        if (span.segment.copy !== undefined) continue
        const part = selectedPart(buffer, y, span, columns)
        if (part) highlightCells(buffer, y, part[0], part[1])
    }
}

/** Where the text of a screen row ends: the column after its last cell that is not blank */
function rowEnd(buffer: ScreenBuffer, y: number): number {
    let end = buffer.width
    while (end > 0 && buffer.get(end - 1, y)?.char === ' ') end--
    return end
}

/** The selected columns of a screen row as whole characters, without the blank cells at its end */
function screenRowPart(
    buffer: ScreenBuffer,
    range: SelectionRange,
    y: number
): [number, number] | null {
    const columns = selectedColumns(range, y)
    if (!columns) return null
    const [from, to] = wholeCells(buffer, y, columns[0], Math.min(columns[1], rowEnd(buffer, y)))
    return from < to ? [from, to] : null
}

/** Marks a selection of screen cells (any part of the screen that is not the chat) */
export function highlightScreen(buffer: ScreenBuffer, range: SelectionRange): void {
    const last = Math.min(buffer.height - 1, range.end.row)
    for (let y = Math.max(0, range.start.row); y <= last; y++) {
        const part = screenRowPart(buffer, range, y)
        if (part) highlightCells(buffer, y, part[0], part[1])
    }
}

/** Removes blank lines at the start and the end; spaces at the start of a line stay */
function trimBlankLines(text: string): string {
    return text.replace(/^\n+/, '').replace(/\n+$/, '')
}

/**
 * The text of a selection of screen cells, as it is drawn: one line for each row, without
 * the spaces at the end of a row.
 */
export function screenSelectionText(buffer: ScreenBuffer, range: SelectionRange): string {
    const rows: string[] = []
    const last = Math.min(buffer.height - 1, range.end.row)
    for (let y = Math.max(0, range.start.row); y <= last; y++) {
        const part = screenRowPart(buffer, range, y)
        rows.push(part ? cellsText(buffer, y, part[0], part[1]).trimEnd() : '')
    }
    return trimBlankLines(rows.join('\n'))
}

/**
 * The text of a selection of chat lines. `lines` are the lines of rows range.start.row and
 * down. A row that only goes on from the row above (a wrap) joins it with no line break;
 * text that is only drawn (borders, indents, padding) is left out, and so are the spaces at
 * the end of a line.
 */
export function linesSelectionText(
    lines: FormattedLine[],
    range: SelectionRange,
    layout: LineLayout
): string {
    const scratch = new ScreenBuffer(Math.max(1, layout.maxX), 1)
    let text = ''
    let hasRow = false
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!
        const columns = selectedColumns(range, range.start.row + i)
        if (!columns) break

        scratch.clear()
        const spans: SegmentSpan[] = []
        writeLine(scratch, line, layout.x, 0, layout.maxX, spans)
        // A row of a border only (the top of a table) is not a line of the text
        if (spans.length > 0 && spans.every((span) => span.segment.copy === '')) continue

        let rowText = ''
        for (const span of spans) {
            const part = selectedPart(scratch, 0, span, columns)
            if (!part) continue
            rowText += span.segment.copy ?? cellsText(scratch, 0, part[0], part[1])
        }
        rowText = rowText.trimEnd()

        const wrap = hasRow ? lineWrap(line) : undefined
        if (!hasRow) text = rowText
        else if (wrap === undefined) text += `\n${rowText}`
        // Nothing of the row above is selected: the text starts on this row
        else text = text ? text + wrap + rowText : rowText
        hasRow = true
    }
    return trimBlankLines(text)
}
