import { describe, expect, it } from 'bun:test'

import { parseTuiError } from '../../src/utils/error-parser'

describe('parseTuiError Utility (Unit)', () => {
    it('passes the message, cause and hint through without rewriting sentences', () => {
        const parsed = parseTuiError(
            'You are out of December credits.',
            '402 payment required',
            'Add credits at https://app.trydecember.com/settings/billing, or use your own key with /login.'
        )

        expect(parsed.message).toBe('You are out of December credits.')
        expect(parsed.cause).toBe('402 payment required')
        expect(parsed.hint).toBe(
            'Add credits at https://app.trydecember.com/settings/billing, or use your own key with /login.'
        )
    })

    it('keeps a single-line error message as-is with no invented hint', () => {
        const parsed = parseTuiError('Connection error.')

        expect(parsed.message).toBe('Connection error.')
        expect(parsed.cause).toBeUndefined()
        expect(parsed.hint).toBeUndefined()
    })

    it('splits a multiline error without explicit parts into first line message and cause', () => {
        const raw =
            'Gemini did not find the model gpt-4o.\n404 Not Found\nPick another model with /model.'
        const parsed = parseTuiError(raw)

        expect(parsed.message).toBe('Gemini did not find the model gpt-4o.')
        expect(parsed.cause).toBe('404 Not Found\nPick another model with /model.')
        expect(parsed.hint).toBeUndefined()
    })

    it('strips Error, Details, Action, and markdown prefixes from parts', () => {
        const parsed = parseTuiError(
            '**Error:** Database connection failed',
            'Details: Connection terminated by peer',
            '**Action:** Check connection string'
        )

        expect(parsed.message).toBe('Database connection failed')
        expect(parsed.cause).toBe('Connection terminated by peer')
        expect(parsed.hint).toBe('Check connection string')
    })
})
