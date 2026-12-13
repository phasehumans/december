import { describe, expect, test } from 'bun:test'

import { describeRunError, errorFactsOf } from '../src/features/chat/lib/runError'

describe('the words of an error card', () => {
    test('a worker code names the fix', () => {
        expect(
            describeRunError('Insufficient wallet credits', { code: 'INSUFFICIENT_CREDITS' })
        ).toMatchObject({ title: 'Out of credits', actions: ['add_credits', 'retry'] })
        expect(describeRunError('x', { code: 'NO_MODEL' })).toMatchObject({
            title: 'No model picked',
            actions: [],
        })
        expect(
            describeRunError('Sandbox creation timed out', { code: 'SANDBOX_PROVISION_FAILED' })
        ).toMatchObject({
            title: 'Could not start the sandbox',
            actions: ['retry'],
            raw: 'Sandbox creation timed out',
        })
    })

    test('a provider code names the provider', () => {
        expect(
            describeRunError('529 Overloaded', { code: 'OVERLOADED', providerName: 'Anthropic' })
        ).toMatchObject({
            title: 'The model provider is busy',
            detail: 'Anthropic is overloaded right now. Retry in a moment.',
        })
        expect(
            describeRunError('prompt is too long', { code: 'CONTEXT_TOO_LONG' }).actions
        ).toEqual(['retry', 'new_session'])
    })

    test('an own-key failure offers December credits', () => {
        expect(
            describeRunError('401 invalid x-api-key', {
                code: 'BYOK_KEY_FAILED',
                keyFailure: 'bad_key',
                providerName: 'Anthropic',
            })
        ).toMatchObject({
            title: 'Anthropic refused your API key',
            actions: ['switch_to_credits', 'api_keys'],
        })
        // a card this tab saved before codes
        expect(describeRunError('Invalid key', { action: 'switch_to_credits' }).actions).toContain(
            'switch_to_credits'
        )
        // the provider's id when the run did not send its name
        expect(
            describeRunError('no credit', {
                code: 'BYOK_KEY_FAILED',
                keyFailure: 'no_credits',
                provider: 'groq',
            }).title
        ).toBe('Your Groq account is out of credit')
    })

    test('without a code: credits, a dropped stream, or the raw text under Details', () => {
        expect(describeRunError('Insufficient wallet credits').title).toBe('Out of credits')
        expect(describeRunError('Failed to fetch')).toMatchObject({
            title: 'Connection lost',
            actions: ['reload'],
        })
        expect(describeRunError('Error: ECONNRESET')).toEqual({
            title: 'Something went wrong',
            actions: ['retry'],
            raw: 'Error: ECONNRESET',
        })
    })

    test('only the facts that are set are saved', () => {
        expect(errorFactsOf({ code: 'OVERLOADED', provider: '', keyFailure: undefined })).toEqual({
            code: 'OVERLOADED',
        })
        expect(errorFactsOf(undefined)).toEqual({})
    })
})
