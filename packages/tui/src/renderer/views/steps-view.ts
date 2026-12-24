import { THEME } from '../../theme'
import { classifyTool, formatStepDuration, parseToolInput } from '../../utils/tool-kind'
import { sanitizeText, sliceToWidth } from '../cell'
import { drawText } from '../ui'

import { wrapSegments, type FormattedLine } from './markdown'
import { MenuFooterView, type MenuFooterItem } from './menu-footer-view'
import { diffRowsOf, formatDiffRow, MessageLineCache } from './message-line-cache'
import { drawPanelTitle, requestPanelCursor } from './panel'

import type { ScreenBuffer } from '../buffer'
import type { MessageItem, MessageToolCall } from './message-list-view'

/** Output longer than this is cut, so one log file cannot make the page slow */
const MAX_OUTPUT_LINES = 2000

export interface StepsPage {
    lines: FormattedLine[]
    /** The text of each line, for the search */
    text: string[]
    steps: number
}

function indented(text: string, width: number, color: string): FormattedLine[] {
    const lines = sanitizeText(text).replace(/\s+$/, '').split(/\r?\n/)
    const rows = lines
        .slice(0, MAX_OUTPUT_LINES)
        .flatMap((line) =>
            line.trim()
                ? wrapSegments([{ text: line, style: { fg: color } }], Math.max(10, width - 4))
                : [[]]
        )
        .map((row): FormattedLine => [{ text: '    ', style: {} }, ...row])
    if (lines.length > MAX_OUTPUT_LINES) {
        rows.push([
            {
                text: `    … ${lines.length - MAX_OUTPUT_LINES} more lines`,
                style: { fg: THEME.colors.dim },
            },
        ])
    }
    return rows
}

/** One step with its whole input and output */
function stepLines(tc: MessageToolCall, width: number): FormattedLine[] {
    const failed = tc.status === 'error'
    const running = tc.status === 'running'
    const input = parseToolInput(tc.input)
    const kind = classifyTool(tc.name, tc.command)
    const time = running ? 'running' : formatStepDuration(tc.durationMs)
    const lines: FormattedLine[] = [
        [
            {
                text: `${THEME.glyphs.step} `,
                style: { fg: failed ? THEME.colors.error : THEME.colors.dim },
            },
            { text: tc.name || 'tool', style: { fg: THEME.colors.text } },
            ...(time ? [{ text: `  ${time}`, style: { fg: THEME.colors.dim } }] : []),
            ...(failed ? [{ text: '  failed', style: { fg: THEME.colors.error } }] : []),
        ],
    ]
    const isEdit = kind === 'edit' || kind === 'write'
    const fields = Object.entries(input)
    if (fields.length === 0 && tc.command) {
        lines.push(...indented(tc.command, width, THEME.colors.muted))
    }
    const showsDiff = isEdit && !running && !failed
    for (const [key, value] of fields) {
        // the diff below shows the text of an edit
        if (showsDiff && !/path|file/i.test(key)) continue
        const text = typeof value === 'string' ? value : JSON.stringify(value)
        if (!text) continue
        if (key === 'command') lines.push(...indented(`$ ${text}`, width, THEME.colors.text))
        else if (text.includes('\n')) {
            lines.push(...indented(`${key}:`, width, THEME.colors.muted))
            lines.push(...indented(text, width, THEME.colors.muted))
        } else lines.push(...indented(`${key}: ${text}`, width, THEME.colors.muted))
    }
    if (showsDiff) {
        for (const row of diffRowsOf(tc, kind === 'write')) {
            lines.push(formatDiffRow(row.type, row.text, width, row.lineNo))
        }
    }
    if (tc.output?.trim()) {
        lines.push([])
        lines.push(...indented(tc.output, width, failed ? THEME.colors.error : THEME.colors.muted))
    }
    lines.push([])
    return lines
}

/** The whole chat with nothing cut: full thoughts, and the input and output of each step (C5) */
export function buildStepsPage(messages: MessageItem[], width: number): StepsPage {
    const cache = new MessageLineCache()
    cache.setThinkingDisplay('full')
    const lines: FormattedLine[] = []
    let steps = 0
    for (const message of messages) {
        if (message.toolCall) {
            steps++
            lines.push(...stepLines(message.toolCall, width))
        } else {
            lines.push(...cache.getLines([message], width))
        }
    }
    return { lines, text: lines.map((line) => line.map((seg) => seg.text).join('')), steps }
}

/** The next line that holds the query, from `from` in the direction of `step`, around the end */
export function findStepsMatch(
    text: string[],
    query: string,
    from: number,
    step: 1 | -1
): number | undefined {
    const want = query.toLowerCase()
    if (!want) return undefined
    for (let n = 1; n <= text.length; n++) {
        const at = (((from + n * step) % text.length) + text.length) % text.length
        if (text[at]!.toLowerCase().includes(want)) return at
    }
    return undefined
}

/** Rows of the page that show lines: all but the title, a blank, a blank and the footer */
export function stepsViewport(height: number): number {
    return Math.max(1, height - 4)
}

export interface StepsViewProps {
    width: number
    height: number
    page: StepsPage
    scroll: number
    search?: { query: string; editing: boolean; match?: number }
}

export const StepsView = {
    render(buffer: ScreenBuffer, props: StepsViewProps): void {
        const x = THEME.padding.paddingLeft
        const { page, scroll, search } = props
        const viewport = stepsViewport(props.height)
        const last = Math.min(page.lines.length, scroll + viewport)
        drawPanelTitle(buffer, {
            x,
            y: 0,
            title: 'All steps',
            meta: `${page.steps} ${page.steps === 1 ? 'step' : 'steps'} · line ${last} of ${page.lines.length}`,
            width: props.width - x,
        })

        if (page.lines.length === 0) {
            drawText(buffer, 'Nothing here yet.', { x, y: 2, style: { fg: THEME.colors.dim } })
        }
        page.lines.slice(scroll, scroll + viewport).forEach((line, i) => {
            const y = 2 + i
            if (search?.match === scroll + i) {
                drawText(buffer, THEME.glyphs.selector, {
                    x: 0,
                    y,
                    style: { fg: THEME.colors.brand },
                })
            }
            let cx: number = x
            for (const seg of line) {
                const room = props.width - cx
                if (room <= 0) break
                cx = buffer.write(cx, y, sliceToWidth(seg.text, room), seg.style).x
            }
        })

        const footerY = props.height - 1
        if (search?.editing) {
            drawText(buffer, 'Search: ', { x, y: footerY, style: { fg: THEME.colors.muted } })
            const end = drawText(buffer, search.query, {
                x: x + 8,
                y: footerY,
                style: { fg: THEME.colors.text },
            }).x
            requestPanelCursor(end, footerY)
            return
        }
        const items: MenuFooterItem[] = [
            { key: '↑/↓', label: 'scroll' },
            { key: 'pgup/pgdn', label: 'page' },
            { key: '/', label: 'search' },
        ]
        if (search?.query) items.push({ key: 'n/N', label: 'next / previous' })
        items.push({ key: 'esc', label: 'close' })
        MenuFooterView.render(buffer, { x: 0, y: footerY, width: props.width, items })
    },
}
