import { formatProviderName } from '../../constants/providers'
import { THEME } from '../../theme'
import { flashOnChange } from '../motion'
import { drawText } from '../ui'

import { MenuFooterView } from './menu-footer-view'
import { drawPanelTitle } from './panel'

import type { ScreenBuffer } from '../buffer'

export interface SettingItem {
    id: string
    title: string
    value: string
    /** M4.3: one line under the list that explains the selected setting */
    description?: string
}

export interface SettingsMenuViewProps {
    x?: number
    y: number
    width: number
    height: number
    selectedIndex: number
    settings: SettingItem[]
    /** Clock for the flash of a changed value (N1); tests pass a fixed value */
    now?: number
}

/** M4.3: short descriptions, used when a setting has no `description` of its own */
export const SETTING_DESCRIPTIONS: Record<string, string> = {
    provider: 'Which backend runs the model.',
    model: 'The model used for new turns.',
    tool_permission: 'Proceed runs tools at once, ask prompts first. Secret files always prompt.',
    pathguard: 'Blocks system and credential paths, and asks before touching secret files.',
    non_workspace: 'Lets file tools work outside this folder. Shell commands are not limited.',
    thinking_level: 'How much the model reasons. The levels are those of the model.',
    show_thinking: 'The newest thought in the loader, the full text in the chat, or none.',
    steering_mode: 'Messages sent mid-turn are added all at once or one per step.',
    browser_visible: 'Show the browser window or run it hidden.',
    notify: 'Ring the bell or send a desktop notification when December needs you.',
    prompt_suggestions: 'Sometimes offer a next prompt in grey. Tab puts it in the box.',
    account_memory: 'Read and save the memory of your December account. New sessions.',
    account_skills: 'Load the skills saved on your December account. New sessions.',
}

/** the amounts of the session cost limit, in the order that enter goes through them */
export const SESSION_COST_LIMITS = ['off', '$1', '$2', '$5', '$10', '$20', '$50']

/** off -> $1 -> ... -> $50 -> off. An amount that is not in the list goes to off */
export function nextSessionCostLimit(value: string): string {
    const index = SESSION_COST_LIMITS.indexOf(value)
    return SESSION_COST_LIMITS[(index + 1) % SESSION_COST_LIMITS.length]!
}

/**
 * M4.2: the value as the user reads it. The stored value does not change (the toggle logic
 * reads "on", "off", "always-proceed"), only the words on screen.
 */
export function formatSettingValue(item: Pick<SettingItem, 'id' | 'value'>): string {
    const value = item.value ?? ''
    // "none" stays lowercase, like every other value
    if (value === 'none') return value
    if (item.id === 'provider') return formatProviderName(value) || value
    if (item.id === 'browser_visible') {
        if (value === 'on') return 'shown'
        if (value === 'off') return 'hidden'
    }
    // the stored level is `xhigh`: on screen it reads as in the reasoning menu
    if (item.id === 'thinking_level' && value === 'xhigh') return 'extra high'
    return value.replace(/-/g, ' ')
}

/** Label column width: the longest label ("Files outside workspace") plus 3 cells */
const LABEL_WIDTH = 26

export const SettingsMenuView = {
    getHeight(settingsCount = 8): number {
        // Title (1) + gap (1) + items + gap (1) + description (1) + gap (1) + footer (1)
        return 2 + settingsCount + 4
    },

    render(buffer: ScreenBuffer, props: SettingsMenuViewProps): void {
        const x = (props.x ?? 0) + (THEME.padding.paddingLeft ?? 2)
        let y = props.y
        const width = props.width
        const rowWidth = Math.max(0, width - x - 2)

        const now = props.now ?? Date.now()
        drawPanelTitle(buffer, { x, y, title: 'Settings', width: rowWidth })
        y += 2

        for (let i = 0; i < props.settings.length; i++) {
            const item = props.settings[i]
            const isSelected = i === props.selectedIndex
            const rowY = y + i
            const color = isSelected ? THEME.colors.brand : THEME.colors.text

            drawText(buffer, isSelected ? `${THEME.glyphs.selector} ` : '  ', {
                x,
                y: rowY,
                style: { fg: THEME.colors.brand },
            })
            drawText(buffer, item.title, {
                x: x + 2,
                y: rowY,
                maxWidth: LABEL_WIDTH - 1,
                ellipsis: true,
                style: { fg: color },
            })
            // M4.1: no brackets, the value in text color (brand on the selected row).
            // N1: a value that just changed is white for two frames.
            const value = formatSettingValue(item)
            drawText(buffer, value, {
                x: x + 2 + LABEL_WIDTH,
                y: rowY,
                maxWidth: Math.max(0, rowWidth - 2 - LABEL_WIDTH),
                ellipsis: true,
                style: { fg: flashOnChange(`settings:${item.id}`, value, now, color) },
            })
        }

        const footerY = props.y + props.height - 1

        // M4.3: the selected setting's description, one muted line under the list
        const selected = props.settings[props.selectedIndex]
        const description = selected
            ? (selected.description ?? SETTING_DESCRIPTIONS[selected.id])
            : undefined
        const descY = y + props.settings.length + 1
        if (description && descY < footerY - 1) {
            drawText(buffer, description, {
                x,
                y: descY,
                maxWidth: rowWidth,
                ellipsis: true,
                style: { fg: THEME.colors.muted },
            })
        }

        MenuFooterView.render(buffer, {
            x: props.x ?? 0,
            y: footerY,
            width,
            items: [
                { key: '↑/↓', label: 'navigate' },
                { key: 'enter', label: 'select' },
                { key: 'esc', label: 'dismiss' },
            ],
        })
    },
}
