import { generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'bun:test'

import { fetchProviderModelIds, resolveModelsRequest } from '../../src/model-endpoints'
import { isAnthropicApi, isVertexClaudeApi } from '../../src/providers/anthropic'
import {
    parseVertexCredential,
    vertexClaudeBaseURL,
    vertexHost,
    vertexModelsURL,
    vertexProvider,
} from '../../src/providers/vertex'

const PROJECT = 'my-project-123'
const TOKEN_URL = 'https://oauth2.example.test/token'

// a key made for the tests: it signs the token request, and no service knows it
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

const keyFor = (location?: string) =>
    JSON.stringify({
        client_email: `locations-bot-${location || 'none'}@${PROJECT}.iam.gserviceaccount.com`,
        private_key: PRIVATE_KEY,
        project_id: PROJECT,
        token_uri: TOKEN_URL,
        ...(location ? { location } : {}),
    })

/** the host that Google documents for each kind of location */
const HOSTS: Record<string, string> = {
    us: 'aiplatform.us.rep.googleapis.com',
    eu: 'aiplatform.eu.rep.googleapis.com',
    global: 'aiplatform.googleapis.com',
    'europe-west4': 'europe-west4-aiplatform.googleapis.com',
}

describe('the locations of a Vertex key', () => {
    it('takes the multi-region locations "us" and "eu"', () => {
        for (const location of ['us', 'eu']) {
            const parsed = parseVertexCredential(keyFor(location))
            expect(parsed.location).toBe(location)
            expect(parsed.locationIsDefault).toBe(false)
        }
        expect(parseVertexCredential(`${PROJECT}:eu:${keyFor()}`).location).toBe('eu')
    })

    it('still takes "global" and a region', () => {
        expect(parseVertexCredential(keyFor('global')).location).toBe('global')
        expect(parseVertexCredential(keyFor('europe-west4')).location).toBe('europe-west4')
        expect(parseVertexCredential(keyFor()).location).toBe('us-central1')
    })

    it('still refuses a location that Vertex does not have', () => {
        const junk = ['usa', 'EU', 'eu.rep', 'us/../x', 'asia', 'us-', 'us central1', 'eu:8080']
        for (const location of junk) {
            expect(() => parseVertexCredential(keyFor(location))).toThrow('valid region')
        }
    })
})

describe('the host of a Vertex location', () => {
    it('is the documented host for "us", "eu", "global" and a region', () => {
        for (const [location, host] of Object.entries(HOSTS)) {
            expect(vertexHost(location)).toBe(host)
        }
    })

    it('is in the address of a Claude request', () => {
        for (const [location, host] of Object.entries(HOSTS)) {
            const base = vertexClaudeBaseURL(parseVertexCredential(keyFor(location)))
            expect(base).toBe(
                `https://${host}/v1/projects/${PROJECT}/locations/${location}/publishers/anthropic/models`
            )
            // the thinking setting and tool input streaming stay on at every location
            expect(isVertexClaudeApi(base)).toBe(true)
            expect(isAnthropicApi(base)).toBe(false)
        }
    })

    it('does not count a look-alike host as Claude on Vertex', () => {
        const path = '/v1/projects/p/locations/us/publishers/anthropic/models'
        for (const host of [
            'aiplatform.us.rep.googleapis.com.evil.test',
            'aiplatform.asia.rep.googleapis.com',
            'evil.rep.googleapis.com',
            'xaiplatform.googleapis.com',
        ]) {
            expect(isVertexClaudeApi(`https://${host}${path}`)).toBe(false)
        }
    })

    it('is in the address of a Gemini request', () => {
        for (const [location, host] of Object.entries(HOSTS)) {
            // the Google client builds the address: this reads what it will call
            const client = vertexProvider(keyFor(location)).api
            expect(client.apiClient.getBaseUrl()).toBe(`https://${host}/`)
            expect(client.apiClient.getProject()).toBe(PROJECT)
            expect(client.apiClient.getLocation()).toBe(location)
        }
    })

    it('is in the address of the model list', async () => {
        for (const [location, host] of Object.entries(HOSTS)) {
            const listUrl = `https://${host}/v1beta1/publishers/google/models`
            expect(vertexModelsURL(location)).toBe(listUrl)
            expect(resolveModelsRequest('vertex', keyFor(location))!.url).toBe(listUrl)

            const urls: string[] = []
            const fetchFn = (async (input: any, init?: RequestInit) => {
                const url = String(input)
                urls.push(url)
                if (url === TOKEN_URL) {
                    return Response.json({ access_token: 'google-token', expires_in: 3600 })
                }
                expect(new Headers(init?.headers).get('authorization')).toBe('Bearer google-token')
                return Response.json({
                    publisherModels: [{ name: 'publishers/google/models/gemini-2.5-pro' }],
                })
            }) as typeof fetch

            const listed = await fetchProviderModelIds(
                'vertex',
                keyFor(location),
                undefined,
                fetchFn
            )

            expect(listed.ok).toBe(true)
            // the token step is the same at every location
            expect(urls).toEqual([TOKEN_URL, listUrl])
        }
    })
})
