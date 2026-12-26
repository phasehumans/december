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

    test('a run whose worker is gone offers Try again', () => {
        expect(describeRunError('gone', { code: 'RUN_LOST' })).toEqual({
            title: 'December stopped working on this',
            detail: 'Your work is kept.',
            actions: ['retry'],
        })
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
            actions: ['switch_to_credits', 'replace_key'],
        })
        // a missing key is added, a refused one replaced; a wrong base URL keeps the settings link
        expect(
            describeRunError('no key', {
                code: 'BYOK_KEY_MISSING',
                keyFailure: 'missing_key',
                provider: 'anthropic',
            })
        ).toMatchObject({
            title: 'No Anthropic key saved',
            actions: ['switch_to_credits', 'add_key'],
        })
        expect(
            describeRunError('403', { code: 'BYOK_KEY_FAILED', keyFailure: 'forbidden' }).actions
        ).toEqual(['switch_to_credits', 'replace_key'])
        expect(describeRunError('404', { code: 'ENDPOINT_NOT_FOUND' }).actions).toEqual([
            'api_keys',
        ])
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
        // W2: a run that gives up on its socket is a lost connection, not an unknown error
        expect(describeRunError('Socket reconnection failed after multiple attempts')).toEqual({
            title: 'Connection lost',
            detail: 'The page lost the stream. Reload to see where the run is.',
            actions: ['reload'],
        })
        expect(describeRunError('Error: ECONNRESET')).toEqual({
            title: 'Something went wrong',
            actions: ['retry'],
            raw: 'Error: ECONNRESET',
        })
    })

    test('a failed clone: the first sentence is the title, Retry or Start without repo', () => {
        expect(
            describeRunError('Could not clone acme/web. Branch "release-2" does not exist.', {
                code: 'REPO_CLONE_FAILED',
            })
        ).toEqual({
            title: 'Could not clone acme/web',
            detail: 'Branch "release-2" does not exist.',
            actions: ['retry', 'start_without_repo'],
        })
        // a dot in the repo name is not the end of the sentence
        expect(
            describeRunError("Could not clone acme/web.js. December can't see this repository.", {
                code: 'REPO_CLONE_FAILED',
            })
        ).toMatchObject({
            title: 'Could not clone acme/web.js',
            detail: "December can't see this repository.",
        })
    })

    test('lost access: Reconnect GitHub, then Retry push', () => {
        expect(
            describeRunError(
                'December lost access to acme/web. Your work is saved on december/k3f9 in this computer.',
                { code: 'GIT_ACCESS_LOST' }
            )
        ).toEqual({
            title: 'December lost access to acme/web',
            detail: 'Your work is saved on december/k3f9 in this computer.',
            actions: ['reconnect_github', 'retry_push'],
        })
        expect(
            describeRunError(
                "December can't push to acme/web. Your work is saved on december/k3f9 in this computer.",
                { code: 'GIT_ACCESS_LOST' }
            ).title
        ).toBe("December can't push to acme/web")
    })

    test('only the facts that are set are saved', () => {
        expect(errorFactsOf({ code: 'OVERLOADED', provider: '', keyFailure: undefined })).toEqual({
            code: 'OVERLOADED',
        })
        expect(errorFactsOf(undefined)).toEqual({})
    })
})
