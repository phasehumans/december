import { THEME } from '../../theme'
import { drawText } from '../ui'

import { MenuFooterView } from './menu-footer-view'
import { drawListRow, requestPanelCursor } from './panel'

import type { ScreenBuffer } from '../buffer'

/** Rows of old prompts the panel shows at once */
export const PROMPT_SEARCH_ROWS = 8

export interface PromptSearchViewProps {
    y: number
    width: number
    height: number
    query: string
    matches: string[]
    selectedIndex: number
}

/** Old prompts that hold every word of the query, newest first, each one time (C1) */
export function searchPrompts(newestFirst: string[], query: string): string[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const out: string[] = []
    const seen = new Set<string>()
    for (const prompt of newestFirst) {
        const text = prompt.trim()
        if (!text || seen.has(text)) continue
        seen.add(text)
        const lower = text.toLowerCase()
        if (words.every((word) => lower.includes(word))) out.push(text)
    }
    return out
}

/** The search panel in place of the prompt box (C1) */
export const PromptSearchView = {
    /** The height does not follow the matches, so the chat above stays still while you type */
    getHeight(): number {
        // search row, blank, rows, blank, footer
        return 2 + PROMPT_SEARCH_ROWS + 2
    },

    render(buffer: ScreenBuffer, props: PromptSearchViewProps): void {
        const x = THEME.padding.paddingLeft
        const width = Math.max(20, props.width - x - THEME.padding.paddingRight)
        drawText(buffer, 'Search: ', { x, y: props.y, style: { fg: THEME.colors.muted } })
        const end = drawText(buffer, props.query, {
            x: x + 8,
            y: props.y,
            maxWidth: width - 9,
            style: { fg: THEME.colors.text },
        }).x
        requestPanelCursor(end, props.y)

        const rowsY = props.y + 2
        if (props.matches.length === 0) {
            drawText(buffer, props.query ? 'No prompts match.' : 'No prompts yet.', {
                x: x + 2,
                y: rowsY,
                style: { fg: THEME.colors.dim },
            })
        }
        const start = Math.max(0, props.selectedIndex - PROMPT_SEARCH_ROWS + 1)
        props.matches.slice(start, start + PROMPT_SEARCH_ROWS).forEach((prompt, i) => {
            drawListRow(buffer, {
                x,
                y: rowsY + i,
                width,
                selected: start + i === props.selectedIndex,
                label: prompt.replace(/\s+/g, ' '),
            })
        })

        MenuFooterView.render(buffer, {
            x: 0,
            y: props.y + props.height - 1,
            width: props.width,
            items: [
                { key: '↑/↓', label: 'navigate' },
                { key: 'enter', label: 'use' },
                { key: 'esc', label: 'dismiss' },
            ],
        })
    },
}
