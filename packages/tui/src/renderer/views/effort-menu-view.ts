import {
    DEFAULT_REASONING_LEVEL,
    REASONING_LABELS,
    fitReasoningLevel,
    normalizeReasoningLevel as normalizeSharedLevel,
} from '@december/shared'

import { THEME } from '../../theme'
import { drawText } from '../ui'

import { MenuFooterView } from './menu-footer-view'
import { drawEmpty, drawPanelTitle } from './panel'

import type { ScreenBuffer } from '../buffer'
import type {
    PickableReasoningLevel,
    ReasoningLevel as SharedReasoningLevel,
} from '@december/shared'

/** the level the terminal saves and sends: the same scale as the cloud (Low to Max) */
export type ReasoningLevel = SharedReasoningLevel

/** the level of a session whose user picked none (the agent's default for most models) */
export const DEFAULT_REASONING_OPTION: PickableReasoningLevel = DEFAULT_REASONING_LEVEL

export interface ReasoningOption {
    label: string
    value: PickableReasoningLevel
}

/** the rows of the menu: the levels of the model in use, lowest first, named as in the cloud */
export function reasoningOptions(levels: readonly PickableReasoningLevel[]): ReasoningOption[] {
    return levels.map((value) => ({ label: REASONING_LABELS[value], value }))
}

/**
 * A saved or typed level as a level of the scale. The old speeds still read: fast and
 * minimal are low, deep is high, auto is the default. Every real level stays as it is.
 */
export function normalizeReasoningLevel(level?: string): ReasoningLevel {
    if (!level) return DEFAULT_REASONING_OPTION
    const l = level.toLowerCase().trim()
    if (l === 'minimal') return 'low'
    if (l === 'auto') return DEFAULT_REASONING_OPTION
    if (l === 'extra high' || l === 'extra-high' || l === 'extrahigh') return 'xhigh'
    return normalizeSharedLevel(l) ?? DEFAULT_REASONING_OPTION
}

/** the level of the model that a saved level runs at: the nearest one the model has */
export function effectiveReasoningLevel(
    levels: readonly PickableReasoningLevel[],
    level?: string
): PickableReasoningLevel | undefined {
    return fitReasoningLevel(levels, normalizeReasoningLevel(level))
}

/** the name of a level on the status line and in toasts: "Extra high" */
export function reasoningLabel(level?: string): string {
    const normalized = normalizeReasoningLevel(level)
    return normalized === 'off' ? 'Off' : REASONING_LABELS[normalized]
}

/** a model whose reasoning is part of the model: it reasons, and there is no level to set */
export function isFixedReasoningModel(model?: string): boolean {
    if (!model) return false
    const lower = model.toLowerCase().replace(/\s+/g, '-').trim()
    return (
        lower.includes('deepseek-reasoner') ||
        lower.includes('deepseek-r1') ||
        lower.includes('r1-1776') ||
        lower.includes('qwq')
    )
}

/** controllable: the model has levels. fixed: it reasons with no setting. none: no reasoning */
export function getReasoningSupportType(
    model: string | undefined,
    levels: readonly PickableReasoningLevel[]
): 'controllable' | 'fixed' | 'none' {
    if (levels.length > 0) return 'controllable'
    return isFixedReasoningModel(model) ? 'fixed' : 'none'
}

export interface EffortMenuViewProps {
    x?: number
    y: number
    width: number
    height?: number
    modelLabel?: string
    currentLevel?: string
    selectedIndex: number
    /** the levels of the model in use, lowest first. Empty: the model has none to set */
    levels: readonly PickableReasoningLevel[]
    reasoningSupport?: 'controllable' | 'fixed' | 'none'
}

/** M7.2: the one line for a model with no reasoning setting */
export function fixedReasoningMessage(support: 'fixed' | 'none', modelLabel?: string): string {
    const model = modelLabel || 'This model'
    return support === 'fixed'
        ? `${model} uses fixed reasoning. There is nothing to set.`
        : `${model} has no reasoning setting. There is nothing to set.`
}

export const EffortMenuView = {
    getHeight(
        reasoningSupport: 'controllable' | 'fixed' | 'none' | undefined,
        levelCount: number
    ): number {
        if (reasoningSupport === 'none' || reasoningSupport === 'fixed' || levelCount === 0) {
            // Title (1) + gap (1) + message (1) + gap (1) + footer (1)
            return 5
        }
        // Title (1) + margin (1) + options + margin (1) + footer (1)
        return 4 + levelCount
    },

    render(buffer: ScreenBuffer, props: EffortMenuViewProps): void {
        const x = (props.x ?? 0) + (THEME.padding.paddingLeft ?? 2)
        let y = props.y
        const width = props.width
        const rowWidth = Math.max(0, width - x - 2)
        const options = reasoningOptions(props.levels)
        const support = props.reasoningSupport ?? (options.length > 0 ? 'controllable' : 'none')

        // G2: title "Reasoning", then the model in muted
        drawPanelTitle(buffer, {
            x,
            y,
            title: 'Reasoning',
            meta: props.modelLabel,
            width: rowWidth,
        })
        y += 2

        const footerY = props.y + (props.height ?? this.getHeight(support, options.length)) - 1

        // M7.2: models with no reasoning setting get one dim line
        if (support === 'none' || support === 'fixed' || options.length === 0) {
            drawEmpty(
                buffer,
                x,
                y,
                fixedReasoningMessage(support === 'fixed' ? 'fixed' : 'none', props.modelLabel),
                rowWidth
            )
            MenuFooterView.render(buffer, {
                x: props.x ?? 0,
                y: footerY,
                width,
                items: [{ key: 'esc', label: 'close' }],
            })
            return
        }

        const current = effectiveReasoningLevel(props.levels, props.currentLevel)

        for (let i = 0; i < options.length; i++) {
            const opt = options[i]!
            const isSelected = i === props.selectedIndex
            const rowY = y + i

            drawText(buffer, isSelected ? `${THEME.glyphs.selector} ` : '  ', {
                x,
                y: rowY,
                style: { fg: THEME.colors.brand },
            })
            // the row is the name of the level and nothing else, as in the cloud
            drawText(buffer, opt.label, {
                x: x + 2,
                y: rowY,
                style: { fg: isSelected ? THEME.colors.brand : THEME.colors.text },
            })
            if (opt.value === current) {
                drawText(buffer, '  current', {
                    x: x + 2 + opt.label.length,
                    y: rowY,
                    style: { fg: THEME.colors.muted },
                })
            }
        }

        MenuFooterView.render(buffer, {
            x: props.x ?? 0,
            y: footerY,
            width,
            items: [
                { key: '↑/↓', label: 'navigate' },
                { key: 'enter', label: 'select' },
                { key: 'esc', label: 'close' },
            ],
        })
    },
}
