import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveModelsRequest } from '@december/providers'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import {
    checkProviderKey,
    clearProviderModelsCache,
    fetchLiveProviderModels,
} from '../../src/utils/models'

const TOKEN_URL = 'https://oauth2.example.test/token'
const LIST_URL = 'https://us-central1-aiplatform.googleapis.com/v1beta1/publishers/google/models'

// a key made for the test: it signs the token request, and no service knows it
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const VERTEX_KEY = JSON.stringify({
    client_email: 'cli-list-bot@my-project-123.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    project_id: 'my-project-123',
    token_uri: TOKEN_URL,
})

/** the list of Google's own models, as Vertex gives it */
const GOOGLE_LIST = {
    publisherModels: [
        { name: 'publishers/google/models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
        { name: 'publishers/google/models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
    ],
}

type Sent = { url: string; init?: RequestInit }

describe('the model list of a Vertex key in the terminal', () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-test-vertex-list-'))
    const previousConfigDir = process.env.DECEMBER_CONFIG_DIR
    let sent: Sent[] = []

    /** answers the token request and the list of Vertex. Any other address is a 401 */
    const fakeFetch = (async (input: any, init?: RequestInit) => {
        const url = String(input)
        sent.push({ url, init })
        if (url === TOKEN_URL) {
            return Response.json({ access_token: 'google-token', expires_in: 3600 })
        }
        if (url === LIST_URL) {
            // Vertex answers 401 to a request with no token
            const token = new Headers(init?.headers).get('authorization')
            if (token !== 'Bearer google-token') {
                return Response.json(
                    { error: { code: 401, status: 'UNAUTHENTICATED' } },
                    { status: 401 }
                )
            }
            return Response.json(GOOGLE_LIST)
        }
        return Response.json({ data: [{ id: 'llama-test-model' }] })
    }) as typeof fetch

    beforeAll(() => {
        process.env.DECEMBER_CONFIG_DIR = configDir
    })

    beforeEach(() => {
        clearProviderModelsCache()
        sent = []
    })

    afterAll(() => {
        clearProviderModelsCache()
        fs.rmSync(configDir, { recursive: true, force: true })
        // the test files of one run share the env
        if (previousConfigDir === undefined) delete process.env.DECEMBER_CONFIG_DIR
        else process.env.DECEMBER_CONFIG_DIR = previousConfigDir
    })

    it('sends the list request with the Google token of the service account', async () => {
        const result = await fetchLiveProviderModels('vertex', VERTEX_KEY, undefined, fakeFetch)

        const list = sent.find((request) => request.url === LIST_URL)!
        expect(new Headers(list.init?.headers).get('authorization')).toBe('Bearer google-token')
        expect(list.init?.method).toBe('GET')
        // the key itself is never sent to the list address
        expect(JSON.stringify(list.init?.headers)).not.toContain('PRIVATE KEY')
        expect(result.ok).toBe(true)
    })

    it('lists the Gemini models and the Claude models of Vertex', async () => {
        const result = await fetchLiveProviderModels('vertex', VERTEX_KEY, undefined, fakeFetch)

        const ids = result.ok === true ? result.models.map((m) => m.value) : []
        expect(ids).toContain('gemini-3.8-flash')
        expect(ids).toContain('gemini-2.5-pro')
        expect(ids).toContain('claude-opus-5-6@default')
        expect(ids).toContain('claude-haiku-4-5@20251001')
    })

    it('accepts the key in the key check, with both families', async () => {
        const check = await checkProviderKey('vertex', VERTEX_KEY, undefined, fakeFetch)

        expect(check.status).toBe('valid')
        const ids = check.status === 'valid' ? check.models.map((m) => m.value) : []
        expect(ids).toContain('gemini-3.8-flash')
        expect(ids).toContain('claude-sonnet-5-6@default')
    })

    it('sends the request of another provider as it is, with no token request', async () => {
        const expected = resolveModelsRequest('groq', 'gsk-test-key')!

        const result = await fetchLiveProviderModels('groq', 'gsk-test-key', undefined, fakeFetch)

        expect(result.ok).toBe(true)
        expect(sent).toHaveLength(1)
        expect(sent[0]!.url).toBe(expected.url)
        expect(sent[0]!.init?.method).toBe(expected.method)
        expect(sent[0]!.init?.headers).toEqual(expected.headers)
        expect(sent[0]!.init?.headers).toHaveProperty('Authorization', 'Bearer gsk-test-key')
        expect(sent[0]!.init?.body).toBe(expected.body)
    })
})
