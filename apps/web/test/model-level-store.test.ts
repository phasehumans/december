import { beforeEach, describe, expect, it } from 'bun:test'

import {
    DEFAULT_SELECTION,
    getModelSelection,
    levelsForModel,
    useModelSelection,
} from '../src/features/home/model-selection'

// the store behind every prompt box: the model, who pays for it and how much it reasons
const store = () => useModelSelection.getState()

const CREDITS_HAIKU = {
    model: 'claude-haiku-5-5',
    provider: 'anthropic',
    source: 'CREDITS' as const,
}
const KEY_GPT = { model: 'gpt-5.1', provider: 'openai', source: 'OWN_KEY' as const }
const KEY_LLAMA = { model: 'llama-3.3-70b-versatile', provider: 'groq', source: 'OWN_KEY' as const }

beforeEach(() => {
    // the store is shared across tests in one bun process
    store().reset()
})

describe('the start of the model selection', () => {
    it('starts on December credits with Claude Sonnet 5.5 at Medium, with no pick and no key', () => {
        expect(store()).toMatchObject({
            model: 'claude-sonnet-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
            level: 'medium',
            userChosen: false,
            lastOwnKey: null,
            lastWalletModel: 'claude-sonnet-5-5',
        })
        expect(DEFAULT_SELECTION).toEqual({
            model: 'claude-sonnet-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
        })
    })

    it('getModelSelection gives the model, the provider, the source and the level only', () => {
        store().select(KEY_GPT)
        store().setLevel('low')
        expect(getModelSelection()).toEqual({
            model: 'gpt-5.1',
            provider: 'openai',
            source: 'OWN_KEY',
            level: 'low',
        })
    })
})

describe('applyDefault', () => {
    it('applies a saved default before the user picks, and does not count as a pick', () => {
        store().applyDefault(KEY_GPT)
        expect(store()).toMatchObject({
            model: 'gpt-5.1',
            provider: 'openai',
            source: 'OWN_KEY',
            userChosen: false,
            lastOwnKey: { model: 'gpt-5.1', provider: 'openai' },
        })
        // a second default still applies, because the user picked nothing yet
        store().applyDefault(CREDITS_HAIKU)
        expect(store()).toMatchObject({ model: 'claude-haiku-5-5', source: 'CREDITS' })
    })

    it('never overrides a model the user picked', () => {
        store().select(CREDITS_HAIKU)
        store().applyDefault(KEY_GPT)
        expect(store()).toMatchObject({
            model: 'claude-haiku-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
            userChosen: true,
            lastOwnKey: null,
        })
    })

    it('never overrides a level the user picked either, once a model is picked', () => {
        store().select(CREDITS_HAIKU)
        store().setLevel('max')
        // gpt-5.1 has no Max: a default that applied would move the level to High
        store().applyDefault(KEY_GPT)
        expect(store().level).toBe('max')
    })

    it('fits the level to the default model when it applies', () => {
        store().setLevel('max')
        store().applyDefault(KEY_GPT)
        expect(store().level).toBe('high')
    })

    it('a credits default with a model of another provider takes the last credits model', () => {
        store().applyDefault({ model: 'gpt-5.1', provider: 'openai', source: 'CREDITS' })
        expect(store()).toMatchObject({
            model: 'claude-sonnet-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
            userChosen: false,
        })
    })
})

describe('reset', () => {
    it('goes back to the start: credits, Sonnet 5.5, Medium, no pick, no remembered models', () => {
        store().select(CREDITS_HAIKU)
        store().select(KEY_GPT)
        store().setLevel('low')
        expect(store().userChosen).toBe(true)

        store().reset()
        expect(store()).toMatchObject({
            model: 'claude-sonnet-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
            level: 'medium',
            userChosen: false,
            lastOwnKey: null,
            lastWalletModel: 'claude-sonnet-5-5',
        })
    })

    it('after a reset a saved default applies again', () => {
        store().select(CREDITS_HAIKU)
        store().reset()
        store().applyDefault(KEY_GPT)
        expect(store()).toMatchObject({ model: 'gpt-5.1', source: 'OWN_KEY' })
    })
})

describe('switching between credits and a key', () => {
    it('own key, then credits, then the key again: the key model is remembered', () => {
        store().select(KEY_GPT)
        store().select({ model: '', provider: '', source: 'CREDITS' })
        expect(store()).toMatchObject({
            source: 'CREDITS',
            model: 'claude-sonnet-5-5',
            provider: 'anthropic',
            lastOwnKey: { model: 'gpt-5.1', provider: 'openai' },
        })
        // the switch back reads lastOwnKey
        const last = store().lastOwnKey!
        store().select({ ...last, source: 'OWN_KEY' })
        expect(store()).toMatchObject({ source: 'OWN_KEY', model: 'gpt-5.1', provider: 'openai' })
    })

    it('lastOwnKey follows the last model picked on a key', () => {
        store().select(KEY_GPT)
        store().select(KEY_LLAMA)
        store().select({ model: '', provider: '', source: 'CREDITS' })
        expect(store().lastOwnKey).toEqual({ model: 'llama-3.3-70b-versatile', provider: 'groq' })
    })

    it('a key pick keeps the last credits model for the switch back', () => {
        store().select({ model: 'claude-opus-5-5', provider: 'anthropic', source: 'CREDITS' })
        store().select(KEY_GPT)
        expect(store().lastWalletModel).toBe('claude-opus-5-5')
        store().select({ model: '', provider: '', source: 'CREDITS' })
        expect(store().model).toBe('claude-opus-5-5')
    })

    it('a credits pick with a provider prefix keeps the bare Claude id', () => {
        store().select({
            model: 'anthropic/claude-opus-5-5',
            provider: 'anthropic',
            source: 'CREDITS',
        })
        expect(store()).toMatchObject({
            model: 'claude-opus-5-5',
            provider: 'anthropic',
            lastWalletModel: 'claude-opus-5-5',
        })
    })

    it('credits always run on the anthropic provider, whatever provider the pick names', () => {
        store().select({ model: 'claude-haiku-5-5', provider: 'openai', source: 'CREDITS' })
        expect(store().provider).toBe('anthropic')
    })
})

describe('the reasoning level when the model changes', () => {
    it('keeps the level when the new model has it', () => {
        store().setLevel('low')
        store().select(KEY_GPT)
        expect(store().level).toBe('low')
        store().select({ model: 'claude-opus-5-5', provider: 'anthropic', source: 'CREDITS' })
        expect(store().level).toBe('low')
    })

    it('moves Extra high and Max down to High on a model with Low, Medium and High only', () => {
        store().setLevel('xhigh')
        store().select(KEY_GPT)
        expect(store().level).toBe('high')

        store().reset()
        store().setLevel('max')
        store().select(KEY_GPT)
        expect(store().level).toBe('high')
    })

    it('a level moved down stays down when the next model has more levels', () => {
        store().setLevel('xhigh')
        store().select(KEY_GPT)
        store().select({ model: '', provider: '', source: 'CREDITS' })
        // Claude Sonnet 5.5 has Extra high, but the level was moved to High on gpt-5.1
        expect(store().level).toBe('high')
    })

    it('keeps Max on Claude 4.6, which has Max but no Extra high', () => {
        store().setLevel('max')
        store().select({ model: 'claude-sonnet-4-6', provider: 'anthropic', source: 'OWN_KEY' })
        expect(store().level).toBe('max')
    })

    it('keeps the level as it is on a model with no reasoning control', () => {
        store().setLevel('max')
        store().select(KEY_LLAMA)
        expect(store().level).toBe('max')
        // the next model with levels fits it again
        store().select(KEY_GPT)
        expect(store().level).toBe('high')
    })

    it('setLevel on a model with no levels stores the level as it is', () => {
        store().select(KEY_LLAMA)
        store().setLevel('xhigh')
        expect(store().level).toBe('xhigh')
        expect(getModelSelection().level).toBe('xhigh')
    })
})

describe('levelsForModel', () => {
    it('gives all five levels for the Claude 5.5 models', () => {
        for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']) {
            expect(levelsForModel('anthropic', model)).toEqual([
                'low',
                'medium',
                'high',
                'xhigh',
                'max',
            ])
        }
    })

    it('gives Low, Medium and High for gpt-5.1, also with a provider prefix', () => {
        expect(levelsForModel('openai', 'gpt-5.1')).toEqual(['low', 'medium', 'high'])
        expect(levelsForModel('openrouter', 'openai/gpt-5.1')).toEqual(['low', 'medium', 'high'])
    })

    it('gives no levels for a model with no reasoning control, or no model', () => {
        expect(levelsForModel('anthropic', 'claude-3-5-haiku-latest')).toEqual([])
        expect(levelsForModel('groq', 'llama-3.3-70b-versatile')).toEqual([])
        expect(levelsForModel('anthropic', '')).toEqual([])
    })
})
