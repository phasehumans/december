import { supportsModelThinking } from '@december/providers'

import type { ModelFamily, ModelTier } from './types'

export function isReasoningModel(model?: string, thinkingLevel?: string): boolean {
    if (thinkingLevel === 'off') {
        return false
    }
    if (!model) {
        return thinkingLevel !== undefined && thinkingLevel !== 'off'
    }
    return supportsModelThinking(model)
}

export function isCompactModel(model?: string): boolean {
    if (!model) return false
    const lower = model.toLowerCase()

    // Compact or lightweight model identifiers
    const compactKeywords = [
        'haiku',
        'flash-lite',
        'mini',
        'nano',
        '7b',
        '8b',
        '14b',
        'small',
        'fast',
        'flash-8b',
        'inkling-small',
        'ministral-3-14b',
        'gemma-4-26b',
    ]

    return compactKeywords.some((k) => lower.includes(k))
}

export function getModelTier(model?: string, thinkingLevel?: string): ModelTier {
    if (isReasoningModel(model, thinkingLevel)) {
        return 'reasoning'
    }
    if (isCompactModel(model)) {
        return 'compact'
    }
    return 'frontier'
}

export function getModelFamily(model?: string): ModelFamily {
    if (!model) return 'generic'
    const lower = model.toLowerCase()
    if (lower.includes('claude') || lower.includes('anthropic')) return 'anthropic'
    if (lower.includes('gemini') || lower.includes('google') || lower.includes('gemma')) {
        return 'google'
    }
    if (
        lower.includes('openai') ||
        lower.startsWith('gpt') ||
        lower.startsWith('o1') ||
        lower.startsWith('o3') ||
        lower.startsWith('o4')
    ) {
        return 'openai'
    }
    if (lower.includes('deepseek')) return 'deepseek'
    return 'generic'
}
