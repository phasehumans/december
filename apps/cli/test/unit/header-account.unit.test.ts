import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { geminiAdapter } from '../../src/auth/subscriptions/adapters/gemini'
import { getHeaderAccount } from '../../src/config'

const idTokenFor = (email: string) =>
    `header.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.signature`

describe('chat header account line', () => {
    const december = { decemberToken: 'dec-token', email: 'me@december.dev' }

    it('shows the subscription email when a subscription is in use', () => {
        expect(
            getHeaderAccount(december, {
                authMethod: 'subscription',
                subscription: {
                    provider: 'gemini',
                    accessToken: 'ya29.x',
                    email: 'me@gmail.com',
                    source: 'oauth_login',
                },
            })
        ).toBe('me@gmail.com')
    })

    it('shows the GitHub handle for Copilot', () => {
        expect(
            getHeaderAccount(december, {
                authMethod: 'subscription',
                subscription: {
                    provider: 'copilot',
                    accessToken: 'tid=1',
                    accountName: 'octocat',
                    source: 'oauth_login',
                },
            })
        ).toBe('@octocat')
    })

    it('shows no line for a subscription without a saved email, never the December one', () => {
        expect(
            getHeaderAccount(december, {
                authMethod: 'subscription',
                subscription: { provider: 'gemini', accessToken: 'ya29.x', source: 'env' },
            })
        ).toBeUndefined()
    })

    it('shows the December email for December credits and own keys', () => {
        expect(getHeaderAccount(december, { authMethod: 'december' })).toBe('me@december.dev')
        expect(getHeaderAccount(december, { authMethod: 'byok' })).toBe('me@december.dev')
    })

    it('shows no line for own keys when not signed in to December', () => {
        expect(getHeaderAccount({ email: 'old@december.dev' }, { authMethod: 'byok' })).toBe(
            undefined
        )
    })
})

describe('Gemini local import email', () => {
    let home: string
    let originalEnv: NodeJS.ProcessEnv

    beforeEach(async () => {
        originalEnv = { ...process.env }
        home = path.join(os.tmpdir(), `december-header-account-${Date.now()}-${Math.random()}`)
        await fs.mkdir(path.join(home, '.gemini', 'antigravity-cli'), { recursive: true })
        process.env.HOME = home
        delete process.env.ANTIGRAVITY_TOKEN
        delete process.env.GEMINI_OAUTH_TOKEN
        delete process.env.GOOGLE_OAUTH_TOKEN
        delete process.env.GOOGLE_APPLICATION_CREDENTIALS
    })

    afterEach(async () => {
        process.env = originalEnv
        await fs.rm(home, { recursive: true, force: true })
    })

    it('reads id_token_email from the Antigravity token file', async () => {
        await fs.writeFile(
            path.join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
            JSON.stringify({
                token: { access_token: 'ya29.a', refresh_token: '1//r' },
                id_token_email: 'anti@gmail.com',
            })
        )
        const bundle = await geminiAdapter.detectLocal()
        expect(bundle?.email).toBe('anti@gmail.com')
    })

    it('reads the email inside an id_token', async () => {
        await fs.writeFile(
            path.join(home, '.gemini', 'credentials.json'),
            JSON.stringify({
                access_token: 'ya29.b',
                refresh_token: '1//r',
                id_token: idTokenFor('jwt@gmail.com'),
            })
        )
        const bundle = await geminiAdapter.detectLocal()
        expect(bundle?.email).toBe('jwt@gmail.com')
    })

    it('falls back to the active Gemini CLI account', async () => {
        await fs.writeFile(
            path.join(home, '.gemini', 'credentials.json'),
            JSON.stringify({ access_token: 'ya29.c', refresh_token: '1//r' })
        )
        await fs.writeFile(
            path.join(home, '.gemini', 'google_accounts.json'),
            JSON.stringify({ active: 'cli@gmail.com', old: [] })
        )
        const bundle = await geminiAdapter.detectLocal()
        expect(bundle?.email).toBe('cli@gmail.com')
    })
})
