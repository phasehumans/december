import { describe, expect, test } from 'bun:test'

import {
    DEFAULT_REASONING_LEVEL,
    DEFAULT_WALLET_MODEL,
    isPickableReasoningLevel,
    REASONING_LABELS,
    REASONING_LEVELS,
    resolveWalletModel,
    WALLET_HELPER_MODEL,
    WALLET_MODELS,
    WALLET_PROVIDER,
    walletModelLabel,
    walletModelRefusal,
} from '../../src/reasoning'
import {
    DEFAULT_SESSION_RUN_CONFIG,
    isSessionEffort,
    readSessionEffort,
    readSessionRunConfig,
} from '../../src/session-config'

describe('the reasoning levels a user can pick', () => {
    test('Low, Medium, High, Extra high and Max, lowest first', () => {
        expect([...REASONING_LEVELS]).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
        expect(REASONING_LEVELS.map((level) => REASONING_LABELS[level])).toEqual([
            'Low',
            'Medium',
            'High',
            'Extra high',
            'Max',
        ])
    })

    test('a new session starts on Medium', () => {
        expect(DEFAULT_REASONING_LEVEL).toBe('medium')
        expect(DEFAULT_SESSION_RUN_CONFIG).toEqual({
            planFirst: false,
            effort: 'medium',
            openPullRequest: false,
        })
    })

    test('off and the old speeds are not levels a user picks', () => {
        for (const value of ['off', 'fast', 'deep', 'minimal', 'MEDIUM', '', null, 3]) {
            expect(isPickableReasoningLevel(value)).toBe(false)
            expect(isSessionEffort(value)).toBe(false)
        }
        for (const level of REASONING_LEVELS) {
            expect(isPickableReasoningLevel(level)).toBe(true)
        }
    })
})

describe('readSessionEffort: the level saved on a session or sent with a prompt', () => {
    test('a level stays as it is', () => {
        for (const level of REASONING_LEVELS) {
            expect(readSessionEffort(level)).toBe(level)
        }
    })

    test('a session saved before levels keeps working: fast is Low, deep is High', () => {
        expect(readSessionEffort('fast')).toBe('low')
        expect(readSessionEffort('deep')).toBe('high')
    })

    test('off, unknown values and other types read as no level', () => {
        for (const value of ['off', 'minimal', 'Medium', '', undefined, null, 1, {}]) {
            expect(readSessionEffort(value)).toBeUndefined()
        }
    })
})

describe('readSessionRunConfig: the run config saved on a session', () => {
    test('an old config with a speed reads the speed as a level', () => {
        expect(readSessionRunConfig({ planFirst: true, effort: 'deep' })).toEqual({
            planFirst: true,
            effort: 'high',
            openPullRequest: false,
        })
        expect(readSessionRunConfig({ effort: 'fast', openPullRequest: true })).toEqual({
            planFirst: false,
            effort: 'low',
            openPullRequest: true,
        })
    })

    test('a missing or bad level takes the fallback', () => {
        expect(readSessionRunConfig({ effort: 'turbo' }).effort).toBe('medium')
        expect(readSessionRunConfig(null)).toEqual(DEFAULT_SESSION_RUN_CONFIG)
        expect(
            readSessionRunConfig(
                { effort: 'nonsense' },
                { planFirst: true, effort: 'xhigh', openPullRequest: false }
            ).effort
        ).toBe('xhigh')
    })
})

describe('the Claude models December credits run', () => {
    test('credits run on Anthropic, Opus 5.5 by default and Haiku 5.5 for small calls', () => {
        expect(WALLET_PROVIDER).toBe('anthropic')
        expect(DEFAULT_WALLET_MODEL).toBe('claude-opus-5-5')
        expect(WALLET_HELPER_MODEL).toBe('claude-haiku-5-5')
        // the prompt box lists the default first
        expect(WALLET_MODELS.map((m) => m.id)).toEqual([
            'claude-opus-5-5',
            'claude-fable-5-2',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ])
    })

    test('every credits model is one resolveWalletModel keeps', () => {
        for (const { id } of WALLET_MODELS) {
            expect(resolveWalletModel(id)).toBe(id)
        }
        expect(resolveWalletModel(WALLET_HELPER_MODEL)).toBe(WALLET_HELPER_MODEL)
    })

    test('a model id is read without case, spaces or a provider prefix', () => {
        expect(resolveWalletModel('  claude-opus-5-5  ')).toBe('claude-opus-5-5')
        expect(resolveWalletModel('Anthropic/Claude-Haiku-5-5')).toBe('claude-haiku-5-5')
        expect(resolveWalletModel('')).toBe('claude-opus-5-5')
        expect(resolveWalletModel(null)).toBe('claude-opus-5-5')
    })

    test('a Claude-looking id with no price, and models of other providers, are refused', () => {
        for (const model of [
            'claude-made-up-9',
            'gemini-3.8-flash',
            'google/gemini-2.5-pro',
            'gpt-5.1',
            'openrouter/auto',
            'deepseek-v4',
        ]) {
            expect(resolveWalletModel(model)).toBeNull()
        }
    })

    test('the label of a credits model is its full name; another id stays as it is', () => {
        expect(walletModelLabel('claude-opus-5-5')).toBe('Claude Opus 5.5')
        expect(walletModelLabel('claude-sonnet-5-5')).toBe('Claude Sonnet 5.5')
        expect(walletModelLabel('claude-haiku-5-5')).toBe('Claude Haiku 5.5')
        expect(walletModelLabel('claude-fable-5-2')).toBe('Claude Fable 5.2')
        expect(walletModelLabel('claude-opus-5')).toBe('claude-opus-5')
    })

    test('the refusal names the model and says how to run it', () => {
        const message = walletModelRefusal('  gemini-3.8-flash ')
        expect(message).toContain('"gemini-3.8-flash"')
        expect(message).toContain('December credits run Claude models only')
        expect(message).toContain('your own key')
        // no em dash in UI text (AGENTS.md)
        expect(message).not.toContain(String.fromCharCode(0x2014))
    })
})
