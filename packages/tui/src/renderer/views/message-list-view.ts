import { THEME } from '../../theme'
import {
    highlightLine,
    linesSelectionText,
    selectedColumns,
    selectionRange,
    writeLine,
    type SegmentSpan,
    type SelectionPoint,
} from '../selection'

import { HeaderView, type HeaderViewProps } from './header-view'
import { type FormattedLine } from './markdown'
import { isTurnStart, MessageLineCache } from './message-line-cache'

import type { ScreenBuffer } from '../buffer'

export interface MessageToolCall {
    id: string
    name: string
    command?: string
    input?: any
    status: 'running' | 'success' | 'error'
    output?: string
    durationMs?: number
    startTime?: number
    /** MCP server and original tool name, when the tool comes from an MCP server (F7) */
    mcpServer?: string
    mcpTool?: string
}

export interface MessageItem {
    id?: string
    role: 'user' | 'assistant' | 'error' | 'header' | 'tool' | 'thinking' | string
    type?: string
    timestamp?: number
    /** When a turn summary was added in this session; it settles from it (S2). Not saved. */
    shownAt?: number
    content?: string
    text?: string
    cause?: string
    hint?: string
    toolCall?: MessageToolCall
    durationMs?: number
    isStreaming?: boolean
    /** colour of the status dot for `task_notice` messages */
    tone?: 'success' | 'error' | 'muted'
    /**
     * a `task_notice` that opens a turn: a background task ended while the agent was idle,
     * and its note started the turn (no prompt of the user did)
     */
    startsTurn?: boolean
    usage?: {
        promptTokens?: number
        completionTokens?: number
        cacheReadInputTokens?: number
        cacheReadTokens?: number
    }
    /** End-of-turn line for `turn_summary` messages (L16) */
    summary?: TurnSummary
}

export interface TurnSummary {
    durationMs: number
    outputTokens?: number
    files: { path: string; added: number; removed: number }[]
}

export interface MessageListViewProps {
    x?: number
    y?: number
    width: number
    height: number
    messages: MessageItem[]
    scrollOffset?: number
    isStreaming?: boolean
    headerProps?: HeaderViewProps
    lineCache?: MessageLineCache
    /** Clock for the time of a running step; tests pass a fixed value */
    now?: number
    /** An approval prompt is open for the newest running step (L10) */
    awaitingApproval?: boolean
    /**
     * Total line count when the user scrolled away from the bottom.
     * Lines past this count are shown as new in the scroll pill.
     */
    newLinesAnchor?: number
    /**
     * When following the bottom, lay out only the newest turns that fill the view and leave
     * older uncached turns for MessageLineCache.layoutPending(). The result reports
     * `complete: false` while any are left.
     */
    virtualize?: boolean
    /**
     * Lines drawn after the last line of the history, outside the line cache: the activity
     * line and the plan checklist of the live turn (L20). They scroll with the chat.
     */
    trailingLines?: FormattedLine[]
    /**
     * How tall the live turn was, kept by the app between frames. When a block of the turn
     * gets shorter, blank rows under it hold the rest in place, so no row on screen moves
     * back down (G).
     */
    turnFloor?: TurnFloor
    /** A mouse drag that selects chat text: the selected text is drawn inverted */
    selection?: ChatSelection
}

/**
 * A mouse drag over the chat. The start is a line of the history, so it stays on its text
 * when the chat scrolls. The other end is the cell under the pointer.
 */
export interface ChatSelection {
    /** Where the drag began: `row` is a line of the history, `col` a screen column */
    anchor: SelectionPoint
    /** The screen cell the pointer is on now */
    pointer: { x: number; y: number }
}

export interface MessageListResult {
    totalLines: number
    maxScroll: number
    complete: boolean
    /** The line of the history on the first row of the view */
    scroll: number
    /** The text of props.selection, as a copy takes it */
    selectedText?: () => string
}

export interface TurnFloor {
    /** The first message of the turn the height is of */
    turn?: MessageItem
    width: number
    rows: number
}

const defaultLineCache = new MessageLineCache()

/**
 * Returns lines [start, end) of the segments joined, without joining them. Walks from
 * whichever end is closer, since the view usually shows the newest lines.
 */
function sliceSegments(
    segments: FormattedLine[][],
    start: number,
    end: number,
    totalLines: number
): FormattedLine[] {
    const result: FormattedLine[] = []
    if (start >= end) return result
    if (totalLines - end < start) {
        let segEnd = totalLines
        for (let s = segments.length - 1; s >= 0 && segEnd > start; s--) {
            const segment = segments[s]!
            const offset = segEnd - segment.length
            if (offset < end) {
                const from = Math.max(0, start - offset)
                const to = Math.min(segment.length, end - offset)
                for (let i = to - 1; i >= from; i--) result.push(segment[i]!)
            }
            segEnd = offset
        }
        return result.reverse()
    }
    let offset = 0
    for (const segment of segments) {
        if (offset >= end) break
        const segEnd = offset + segment.length
        if (segEnd > start) {
            const from = Math.max(0, start - offset)
            const to = Math.min(segment.length, end - offset)
            for (let i = from; i < to; i++) result.push(segment[i]!)
        }
        offset = segEnd
    }
    return result
}

export const MessageListView = {
    render(buffer: ScreenBuffer, props: MessageListViewProps): MessageListResult {
        const x = props.x ?? 0
        const y = props.y ?? 0
        const width = props.width
        // Chat lines start at the same left edge as the prompt box and status bar.
        // Layout width is reduced by the same amount, so wrapped text ends where the
        // prompt separator ends.
        const contentX = x + THEME.padding.paddingLeft
        const layoutWidth = Math.max(10, width - THEME.padding.paddingLeft)
        const height = props.height
        const messages = props.messages

        // 1. Collect the history as ordered segments, one per turn. Settled turns come back as
        // shared cached arrays, so a frame never copies every line of a long session.
        const cache = props.lineCache ?? defaultLineCache
        const segments = cache.getLineSegments(messages, layoutWidth, {
            liveTurn: Boolean(props.isStreaming),
            now: props.now ?? Date.now(),
            awaitingApproval: props.awaitingApproval,
            tailLines: props.virtualize && props.scrollOffset === undefined ? height : undefined,
        })
        const complete = cache.isComplete()

        // 0. Non-sticky scrollable header lines go above the oldest turn, so only once every
        // turn is laid out
        if (props.headerProps && complete) {
            segments.unshift(HeaderView.toLines(props.headerProps, layoutWidth))
        }

        // One blank row between the chat and the prompt box: drop blank lines at the very end
        // of the history. Segments are shared cache arrays, so trim copies, never the originals.
        const isBlankLine = (line: FormattedLine) => line.every((seg) => seg.text.trim() === '')
        while (segments.length > 0) {
            const last = segments[segments.length - 1]!
            let end = last.length
            while (end > 0 && isBlankLine(last[end - 1]!)) end--
            if (end === last.length) break
            if (end === 0) {
                segments.pop()
                continue
            }
            segments[segments.length - 1] = last.slice(0, end)
            break
        }

        // L20: the activity line is the last line of the live turn, one blank line under the
        // last row, so it moves down as steps arrive and scrolls away with the chat
        if (props.trailingLines && props.trailingLines.length > 0) {
            const hasHistory = segments.some((segment) => segment.length > 0)
            segments.push(
                hasHistory
                    ? [[{ text: '', style: {} }], ...props.trailingLines]
                    : props.trailingLines
            )
        }

        const floor = props.turnFloor
        if (floor) {
            if (props.isStreaming) {
                let start = Math.max(0, messages.length - 1)
                while (start > 0 && !isTurnStart(messages[start])) start--
                const turn = messages[start]
                // The turn is the last segment, and the trailing lines are one more
                const rows = segments
                    .slice(props.trailingLines?.length ? -2 : -1)
                    .reduce((sum, segment) => sum + segment.length, 0)
                if (floor.turn !== turn || floor.width !== layoutWidth) floor.rows = 0
                floor.turn = turn
                floor.width = layoutWidth
                if (rows < floor.rows) {
                    segments.push(
                        Array.from({ length: floor.rows - rows }, () => [{ text: '', style: {} }])
                    )
                } else {
                    floor.rows = rows
                }
            } else {
                floor.turn = undefined
            }
        }

        let totalLines = 0
        for (const segment of segments) totalLines += segment.length
        const maxScroll = Math.max(0, totalLines - height)
        const scroll =
            props.scrollOffset !== undefined ? Math.min(props.scrollOffset, maxScroll) : maxScroll

        // 2. Slice lines for current visible viewport
        const visibleLines = sliceSegments(segments, scroll, scroll + height, totalLines)

        // The pointer of a drag gives a row of this view, and the scroll gives its line. Under
        // the view, the pointer selects to the end of the last row.
        const layout = { x: contentX, maxX: x + width }
        const pointer = props.selection?.pointer
        const selected =
            props.selection && pointer
                ? selectionRange(props.selection.anchor, {
                      row: scroll + Math.max(0, Math.min(height - 1, pointer.y - y)),
                      col: pointer.y >= y + height ? layout.maxX : pointer.x,
                  })
                : undefined

        let currY = y
        for (let i = 0; i < visibleLines.length && currY < y + height; i++) {
            const line = visibleLines[i]
            if (selected) {
                const spans: SegmentSpan[] = []
                writeLine(buffer, line, layout.x, currY, layout.maxX, spans)
                highlightLine(buffer, currY, spans, selectedColumns(selected, scroll + i))
            } else {
                writeLine(buffer, line, layout.x, currY, layout.maxX)
            }
            currY += 1
        }

        // 3. Scroll pill when the user is scrolled up: new output, or plain history below
        const linesBelow = maxScroll - scroll
        if (linesBelow > 0 && props.scrollOffset !== undefined && height > 2) {
            const newLines =
                props.newLinesAnchor !== undefined
                    ? Math.min(linesBelow, Math.max(0, totalLines - props.newLinesAnchor))
                    : 0
            const plural = (n: number) => (n === 1 ? '' : 's')
            const countText =
                newLines > 0
                    ? `↓ ${newLines} new line${plural(newLines)}`
                    : `↓ ${linesBelow} line${plural(linesBelow)} below`
            const bg = THEME.colors.surface
            const parts = [
                {
                    text: ` ${countText} · `,
                    style: { fg: newLines > 0 ? THEME.colors.text : THEME.colors.muted, bg },
                },
                { text: 'esc ', style: { fg: THEME.colors.brand, bg } },
            ]
            const pillWidth = parts.reduce((sum, part) => sum + part.text.length, 0)
            let pillX = Math.max(x + 2, x + width - pillWidth - 3)
            const pillY = y + height - 1
            for (const part of parts) {
                buffer.write(pillX, pillY, part.text, part.style)
                pillX += part.text.length
            }
        }

        return {
            totalLines,
            maxScroll,
            complete,
            scroll,
            selectedText: selected
                ? () => {
                      const end = Math.min(totalLines, selected.end.row + 1)
                      const lines = sliceSegments(segments, selected.start.row, end, totalLines)
                      return linesSelectionText(lines, selected, layout)
                  }
                : undefined,
        }
    },
}
