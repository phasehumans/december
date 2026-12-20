import { describe, expect, test } from 'bun:test'

import { buildSettingsFromConfig } from '../../src/settings-menu'
import {
    STARTER_CHANCE,
    STARTER_PROMPTS,
    UNCOMMITTED_STARTER,
    pickStarterPrompt,
} from '../../src/utils/prompt-starters'

describe('starter prompts (A0.4, Q2-a)', () => {
    test('most new sessions get no starter', () => {
        expect(
            pickStarterPrompt({ hasUncommittedChanges: true, roll: STARTER_CHANCE, pick: 0 })
        ).toBeUndefined()
        expect(pickStarterPrompt({ hasUncommittedChanges: false, roll: 0.9, pick: 0 })).toBe(
            undefined
        )
    })

    test('uncommitted changes win over the list', () => {
        expect(pickStarterPrompt({ hasUncommittedChanges: true, roll: 0, pick: 0.5 })).toBe(
            UNCOMMITTED_STARTER
        )
    })

    test('a clean repo picks from the list', () => {
        expect(pickStarterPrompt({ hasUncommittedChanges: false, roll: 0, pick: 0 })).toBe(
            STARTER_PROMPTS[0]
        )
        expect(pickStarterPrompt({ hasUncommittedChanges: false, roll: 0, pick: 0.999 })).toBe(
            STARTER_PROMPTS[STARTER_PROMPTS.length - 1]
        )
    })
})

describe('prompt suggestions setting (A6-A)', () => {
    const valueOf = (cfg: Record<string, unknown>) =>
        buildSettingsFromConfig({ providers: {}, ...cfg } as any).find(
            (row) => row.id === 'prompt_suggestions'
        )?.value

    test('unset means on', () => {
        expect(valueOf({})).toBe('on')
    })

    test('false means off', () => {
        expect(valueOf({ promptSuggestions: false })).toBe('off')
    })
})
