import { describeFailure } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { readFailure } from '../../src/errors'

import rows from './fixtures-failure-rows.json'

import type { FailureKind, FailureSource } from '@december/shared'

/**
 * Real answers from providers and plans, saved from a live check on 2026-12-15 (status,
 * code and sentence; account ids replaced). Each row is: answer in, kind out. A new
 * provider adds its rows to the fixture. No key is needed.
 */
const KINDS: Record<string, FailureKind> = {
    'arcee|402': 'no_balance',
    'cohere|null': 'unknown',
    'cohere|400': 'no_tools',
    'deepinfra|402': 'no_balance',
    'deepinfra|404': 'model_not_found',
    'deepseek|402': 'no_balance',
    'google|503': 'busy',
    'google|null': 'unknown',
    'groq|404': 'model_not_found',
    'groq|400': 'no_tools',
    'minimax|402': 'no_balance',
    'minimax|null': 'network',
    'minimax|404': 'retired',
    'moonshot|429': 'no_balance',
    'novita-ai|403': 'no_balance',
    'nvidia|503': 'busy',
    'nvidia|404': 'off_plan',
    'openrouter|429': 'rate_limit',
    'openrouter|402': 'no_balance',
    'openrouter|502': 'busy',
    'sakana|429': 'no_balance',
    'stepfun|402': 'no_balance',
    'upstage|403': 'no_balance',
    'wafer.ai|402': 'no_balance',
    'xiaomi|402': 'no_balance',
    'zai|429': 'no_balance',
    'gemini|null:404': 'off_plan',
    'gemini|null:503': 'busy',
}

type Row = {
    provider: string
    source: FailureSource
    model: string
    status: number | null
    code: string | null
    message: string
}

const toError = (row: Row) => {
    const error: any = new Error(row.message)
    if (row.status) error.status = row.status
    if (row.code) error.code = row.code
    return error
}

const read = (row: Row) =>
    readFailure(toError(row), {
        provider: row.provider,
        providerName: row.provider,
        model: row.model,
        source: row.source,
        listed: true,
    })

const expectedKind = (row: Row): FailureKind | undefined => {
    if (row.provider === 'copilot') {
        return row.message.includes('for this request') ? 'not_chat' : 'off_plan'
    }
    if (row.provider === 'gemini') {
        return KINDS[`gemini|null:${row.message.match(/\((\d{3})\)/)?.[1]}`]
    }
    return KINDS[`${row.provider}|${row.status}`]
}

describe('readFailure: real answers', () => {
    for (const row of rows as Row[]) {
        it(`${row.provider} ${row.status ?? 'no status'}: ${row.message.slice(0, 50)}`, () => {
            const failure = read(row)
            expect(failure.kind).toBe(expectedKind(row)!)
            // the provider's own sentence is always kept (google: the sentence inside its json)
            expect(row.message).toContain(failure.said)
            expect(failure.said.length).toBeGreaterThan(0)
            const text = describeFailure(failure)
            expect(text.title.length).toBeGreaterThan(0)
            if (failure.kind !== 'unknown') expect(text.said).toBeTruthy()
        })
    }
})

describe('describeFailure: the approved sentences', () => {
    const base = { provider: 'cohere', providerName: 'Cohere', said: 'x', retryable: false }

    it('a model with no tools', () => {
        expect(
            describeFailure({ ...base, kind: 'no_tools', model: 'command-a-vision-07-2025' }, 'web')
        ).toEqual({
            title: 'command-a-vision-07-2025 cannot use tools, and December needs tools.',
            said: 'x',
            action: 'Pick another model.',
        })
    })

    it('a model that is off for the Copilot plan', () => {
        const text = describeFailure(
            {
                ...base,
                kind: 'off_plan',
                provider: 'copilot',
                providerName: 'Copilot',
                source: 'plan',
                modelName: 'Claude Opus 5.5',
            },
            'web'
        )
        expect(text.title).toBe('Claude Opus 5.5 is turned off for your Copilot plan.')
        expect(text.action).toBe(
            'Turn it on in your GitHub Copilot settings, or pick another model.'
        )
    })

    it('a retired model names the next one', () => {
        const text = describeFailure({
            ...base,
            kind: 'retired',
            providerName: 'MiniMax',
            model: 'MiniMax-M2.5',
            fallback: { model: 'MiniMax-M3', name: 'MiniMax-M3' },
        })
        expect(text.title).toBe('MiniMax retired MiniMax-M2.5.')
        expect(text.action).toBe('Switch to MiniMax-M3, or pick another model with /model.')
    })

    it('no balance on a key, on a plan and on credits', () => {
        const key = describeFailure(
            {
                ...base,
                kind: 'no_balance',
                provider: 'novita-ai',
                providerName: 'NovitaAI',
                source: 'key',
            },
            'web'
        )
        expect(key.title).toBe('Your NovitaAI account has no balance.')
        expect(key.action).toContain('https://novita.ai/settings/billing')
        expect(describeFailure({ ...base, kind: 'no_balance', source: 'credits' }).title).toBe(
            'You are out of December credits.'
        )
        expect(describeFailure({ ...base, kind: 'no_balance', source: 'plan' }).title).toBe(
            'Your Cohere plan has no usage left.'
        )
    })
})

describe('readFailure: rules the saved answers do not cover', () => {
    const at = (status: number, message: string, extra: Record<string, unknown> = {}) => {
        const error: any = new Error(message)
        error.status = status
        return readFailure(error, { provider: 'custom', model: 'm-1', ...extra })
    }

    it('a 404 that names no model is a wrong address only on a base URL the user set', () => {
        expect(at(404, 'page not found', { customBaseUrl: true }).kind).toBe('wrong_address')
        expect(at(404, 'page not found').kind).toBe('model_not_found')
        expect(at(404, 'page not found', { listed: true }).kind).toBe('off_plan')
    })

    it('a request that is too long', () => {
        expect(at(400, 'prompt is too long: 250000 tokens > 200000 maximum').kind).toBe('too_long')
    })

    it('openrouter: the real reason comes from the error details', () => {
        const error: any = new Error('Provider returned error')
        error.status = 429
        error.error = {
            message: 'Provider returned error',
            metadata: {
                provider_name: 'Google AI Studio',
                raw: '{"error":{"message":"free model limit reached for today"}}',
            },
        }
        const failure = readFailure(error, { provider: 'openrouter', model: 'google/x:free' })
        expect(failure.kind).toBe('rate_limit')
        expect(failure.said).toBe('Google AI Studio: free model limit reached for today')
    })

    it('a bad key and a busy provider', () => {
        expect(at(401, 'invalid x-api-key').kind).toBe('bad_key')
        expect(at(529, 'Overloaded').kind).toBe('busy')
        expect(at(529, 'Overloaded').retryable).toBe(true)
    })
})
