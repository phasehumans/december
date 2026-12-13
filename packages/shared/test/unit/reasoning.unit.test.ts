import { describe, expect, test } from 'bun:test'

import {
    DEFAULT_WALLET_MODEL,
    fitReasoningLevel,
    normalizeReasoningLevel,
    reasoningLevelsFor,
    resolveWalletModel,
    WALLET_MODELS,
} from '../../src/reasoning'

describe('reasoningLevelsFor: the levels a model offers', () => {
    test('Claude 5.5 models and Fable 5.2 offer all five levels', () => {
        for (const model of [
            'claude-opus-5-5',
            'claude-fable-5-2',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ]) {
            expect(reasoningLevelsFor({ provider: 'anthropic', model })).toEqual([
                'low',
                'medium',
                'high',
                'xhigh',
                'max',
            ])
        }
    })

    test('Claude 4.6 has no extra high', () => {
        expect(reasoningLevelsFor({ provider: 'anthropic', model: 'claude-sonnet-4-6' })).toEqual([
            'low',
            'medium',
            'high',
            'max',
        ])
    })

    test('an older Claude with thinking offers low, medium, high', () => {
        expect(
            reasoningLevelsFor({ provider: 'anthropic', model: 'claude-3-7-sonnet-latest' })
        ).toEqual(['low', 'medium', 'high'])
    })

    test('a model with no reasoning control offers nothing', () => {
        expect(reasoningLevelsFor({ provider: 'anthropic', model: 'claude-3-5-haiku' })).toEqual([])
        expect(reasoningLevelsFor({ provider: 'openai', model: 'gpt-4o-mini' })).toEqual([])
    })

    test('reasoning models of other providers offer low, medium, high', () => {
        expect(reasoningLevelsFor({ provider: 'openai', model: 'o3-mini' })).toEqual([
            'low',
            'medium',
            'high',
        ])
        expect(reasoningLevelsFor({ provider: 'gemini', model: 'gemini-2.5-pro' })).toEqual([
            'low',
            'medium',
            'high',
        ])
        expect(reasoningLevelsFor({ provider: 'openai', model: 'gpt-5.1' })).toEqual([
            'low',
            'medium',
            'high',
        ])
    })

    test('a model with a fixed reasoning, or none the agent controls, offers no level', () => {
        // r1 always reasons the same: there is no level to pick
        expect(
            reasoningLevelsFor({ provider: 'openrouter', model: 'deepseek/deepseek-r1' })
        ).toEqual([])
        expect(reasoningLevelsFor({ provider: 'openai', model: 'gpt-4o' })).toEqual([])
    })
})

describe('normalizeReasoningLevel: old and unknown values', () => {
    test('the old speeds read as low and high', () => {
        expect(normalizeReasoningLevel('fast')).toBe('low')
        expect(normalizeReasoningLevel('deep')).toBe('high')
    })

    test('a level stays as it is, anything else is undefined', () => {
        expect(normalizeReasoningLevel('xhigh')).toBe('xhigh')
        expect(normalizeReasoningLevel('off')).toBe('off')
        expect(normalizeReasoningLevel('turbo')).toBeUndefined()
        expect(normalizeReasoningLevel(3)).toBeUndefined()
    })
})

describe('fitReasoningLevel: a level the model can take', () => {
    test('a supported level stays', () => {
        expect(fitReasoningLevel(['low', 'medium', 'high'], 'medium')).toBe('medium')
    })

    test('an unsupported level moves to the nearest one below, else above', () => {
        expect(fitReasoningLevel(['low', 'medium', 'high', 'max'], 'xhigh')).toBe('high')
        expect(fitReasoningLevel(['low', 'medium', 'high'], 'max')).toBe('high')
        expect(fitReasoningLevel(['medium', 'high'], 'low')).toBe('medium')
    })

    test('a model with no levels takes none', () => {
        expect(fitReasoningLevel([], 'high')).toBeUndefined()
    })
})

describe('resolveWalletModel: the model a December credits run uses', () => {
    test('the wallet lists Opus 5.5, Fable 5.2, Sonnet 5.5 and Haiku 5.5, Opus first by default', () => {
        expect(WALLET_MODELS.map((m) => m.id)).toEqual([
            'claude-opus-5-5',
            'claude-fable-5-2',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ])
        expect(DEFAULT_WALLET_MODEL).toBe('claude-opus-5-5')
    })

    test('no model, auto and december-auto use the default', () => {
        expect(resolveWalletModel(undefined)).toBe('claude-opus-5-5')
        expect(resolveWalletModel('')).toBe('claude-opus-5-5')
        expect(resolveWalletModel('december-auto')).toBe('claude-opus-5-5')
        expect(resolveWalletModel('auto')).toBe('claude-opus-5-5')
    })

    test('a wallet model or another priced Claude id is kept, prefix removed', () => {
        expect(resolveWalletModel('claude-opus-5-5')).toBe('claude-opus-5-5')
        expect(resolveWalletModel('anthropic/claude-haiku-5-5')).toBe('claude-haiku-5-5')
        expect(resolveWalletModel('claude-sonnet-4-6')).toBe('claude-sonnet-4-6')
    })

    test('a model of another provider or an unpriced id is refused', () => {
        expect(resolveWalletModel('gemini-2.5-pro')).toBeNull()
        expect(resolveWalletModel('gpt-4o')).toBeNull()
        expect(resolveWalletModel('claude-made-up-9')).toBeNull()
    })
})
