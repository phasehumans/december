import {
    areCellsEqual,
    areStylesEqual,
    computeSgrTransition,
    extractStyle,
    hasActiveStyle,
    isStableCell,
} from './cell'

import type { ScreenBuffer } from './buffer'
import type { Cell, CellStyle, DiffOptions } from './types'

function isBlankCell(cell: Cell): boolean {
    return cell.char === ' ' && !hasActiveStyle(cell)
}

export function computeDiff(
    front: ScreenBuffer,
    back: ScreenBuffer,
    options?: DiffOptions
): string {
    let body = ''
    let cursorX = -1
    let cursorY = -1
    let activeStyle: CellStyle = {}

    const width = Math.min(front.width, back.width)
    const height = Math.min(front.height, back.height)
    const forceRedraw = Boolean(options?.forceFullRedraw)
    const eraseFirst = Boolean(options?.eraseFirst) && forceRedraw

    for (let y = 0; y < height; y++) {
        // A row with a cell that the terminal may draw wider or narrower than December counts
        // (shaped scripts, joined emoji, wide characters) is drawn whole whenever any of it
        // changes. One changed cell written at its counted column could land beside the
        // text it belongs to; the whole row, written in order, stays in one piece.
        let wholeRow = forceRedraw
        let unstableRow = false
        if (!wholeRow) {
            let changed = false
            for (let x = 0; x < width && !changed; x++) {
                const b = back.get(x, y)
                const f = front.get(x, y)
                if (b && !(f && areCellsEqual(f, b))) changed = true
            }
            if (!changed) continue
            for (let x = 0; x < width && !unstableRow; x++) {
                const b = back.get(x, y)
                const f = front.get(x, y)
                if ((b && !isStableCell(b)) || (f && !isStableCell(f))) unstableRow = true
            }
            wholeRow = unstableRow
        } else if (eraseFirst) {
            for (let x = 0; x < width && !unstableRow; x++) {
                const b = back.get(x, y)
                if (b && !isStableCell(b)) unstableRow = true
            }
        }

        // After a full erase the terminal is blank, so blank cells need no drawing. A row
        // with a cell of uncertain width is still drawn in full: a blank written after
        // such a cell removes what the terminal drew past it.
        const skipBlanks = eraseFirst && !unstableRow

        // A whole row ends with one erase-to-end-of-line in place of its trailing blanks. That
        // also removes anything the terminal drew past the end of the text.
        let drawUntil = width
        if (wholeRow && !skipBlanks) {
            while (drawUntil > 0 && isBlankCell(back.get(drawUntil - 1, y)!)) drawUntil--
        }

        for (let x = 0; x < drawUntil; x++) {
            const backCell = back.get(x, y)
            if (!backCell) continue

            // Continuation cell of a preceding wide character: terminal cursor already advanced
            if (backCell.width === 0) {
                continue
            }

            if (skipBlanks && isBlankCell(backCell)) {
                continue
            }

            // Skip cell if unchanged
            if (!wholeRow) {
                const frontCell = front.get(x, y)
                if (frontCell && areCellsEqual(frontCell, backCell)) continue
            }

            // Move cursor to (x, y) if not already at the expected column on this row
            if (cursorX !== x || cursorY !== y) {
                body += `\x1b[${y + 1};${x + 1}H`
                cursorX = x
                cursorY = y
            }

            // Transition style if cell attributes or colors differ from active style
            const targetStyle = extractStyle(backCell)
            if (!areStylesEqual(activeStyle, targetStyle)) {
                const sgr = computeSgrTransition(activeStyle, targetStyle)
                if (sgr) {
                    body += sgr
                }
                activeStyle = targetStyle
            }

            // Emit character
            const char = backCell.char || ' '
            body += char

            // Advance virtual cursor position
            const cellWidth = backCell.width ?? 1
            cursorX += cellWidth

            // The terminal may have moved its cursor by another amount for this cell, and a
            // cursor at the right boundary may wrap: the next cell sets the position again
            if (cursorX >= width || !isStableCell(backCell)) {
                cursorX = -1
                cursorY = -1
            }
        }

        if (drawUntil < width) {
            if (hasActiveStyle(activeStyle)) {
                body += '\x1b[0m'
                activeStyle = {}
            }
            body += `\x1b[${y + 1};${drawUntil + 1}H\x1b[K`
            cursorX = -1
            cursorY = -1
        }
    }

    // A full erase first removes anything on the terminal that December does not know about
    const prefix = (eraseFirst ? '\x1b[0m\x1b[2J' : '') + (options?.prefix ?? '')
    if (prefix) body = prefix + body
    const hasCellChanges = body.length > 0

    // Reset style at end of frame if any active styles were applied
    if (hasActiveStyle(activeStyle)) {
        body += '\x1b[0m'
    }

    // Position cursor and set visibility if specified
    if (options?.cursor) {
        const cx = Math.max(0, Math.min(width - 1, options.cursor.x))
        const cy = Math.max(0, Math.min(height - 1, options.cursor.y))
        body += `\x1b[${cy + 1};${cx + 1}H`
        if (options.cursor.visible !== undefined) {
            body += options.cursor.visible ? '\x1b[?25h' : '\x1b[?25l'
        }
    }

    if (body.length === 0) {
        return ''
    }

    // When cells are actively redrawn and cursor will be made visible at the end,
    // hide cursor during the redraw to prevent visible cursor jumps and flicker
    const hideCursorDuringPaint = Boolean(options?.cursor?.visible && hasCellChanges)
    const content = hideCursorDuringPaint ? `\x1b[?25l${body}` : body

    if (options?.synchronized) {
        return `\x1b[?2026h${content}\x1b[?2026l`
    }

    return content
}
