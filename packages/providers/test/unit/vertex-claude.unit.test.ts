import { generateKeyPairSync } from 'node:crypto'

import { buildModelsDevSources, reasoningLevelsFor } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { verifyByokKey } from '../../src/byok'
import {
    fetchProviderModelIds,
    parseModelsResponse,
    resolveModelsRequest,
} from '../../src/model-endpoints'
import { getModelDetails } from '../../src/model-metadata'
import { buildModelRecords, pickPreferredRecord } from '../../src/model-records'
import { isAnthropicApi, isVertexClaudeApi } from '../../src/providers/anthropic'
import {
    parseVertexCredential,
    vertexClaudeBaseURL,
    vertexModelsURL,
} from '../../src/providers/vertex'

const ACCOUNT = {
    client_email: 'bot@my-project-123.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
    project_id: 'my-project-123',
}
const keyFor = (location?: string) =>
    JSON.stringify({ ...ACCOUNT, ...(location ? { location } : {}) })

/** the list of Google's own models, as Vertex gives it */
const GOOGLE_LIST = {
    publisherModels: [
        { name: 'publishers/google/models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
        { name: 'publishers/google/models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
        { name: 'publishers/google/models/text-embedding-005' },
    ],
}

describe('Vertex credential', () => {
    it('still reads the project and the location of a service account key', () => {
        const parsed = parseVertexCredential(keyFor('europe-west4'))
        expect(parsed.project).toBe('my-project-123')
        expect(parsed.location).toBe('europe-west4')
        expect(parsed.locationIsDefault).toBe(false)
        expect(parsed.credentials.client_email).toBe(ACCOUNT.client_email)
        expect(parsed.credentials.private_key).toBe(ACCOUNT.private_key.trim())
    })

    it('still reads PROJECT:LOCATION:JSON, and the default region when no location is set', () => {
        const prefixed = parseVertexCredential(`other-project-9:global:${keyFor()}`)
        expect(prefixed.project).toBe('other-project-9')
        expect(prefixed.location).toBe('global')
        expect(prefixed.locationIsDefault).toBe(false)

        const plain = parseVertexCredential(keyFor())
        expect(plain.location).toBe('us-central1')
        expect(plain.locationIsDefault).toBe(true)
    })

    it('still refuses a key with no email, no project or a wrong location', () => {
        expect(() => parseVertexCredential('')).toThrow('Paste a Google Vertex')
        expect(() => parseVertexCredential('{"project_id":"my-project-123"}')).toThrow(
            'client_email and private_key'
        )
        expect(() => parseVertexCredential(keyFor('not a region'))).toThrow('valid region')
    })
})

describe('the address of Claude on Vertex', () => {
    it('is the region host for a region, and the host with no region for "global"', () => {
        expect(vertexClaudeBaseURL(parseVertexCredential(keyFor('us-east5')))).toBe(
            'https://us-east5-aiplatform.googleapis.com/v1/projects/my-project-123/locations/us-east5/publishers/anthropic/models'
        )
        expect(vertexClaudeBaseURL(parseVertexCredential(keyFor('global')))).toBe(
            'https://aiplatform.googleapis.com/v1/projects/my-project-123/locations/global/publishers/anthropic/models'
        )
    })

    it('is "global" for a key with no location, and the Gemini list keeps its region', () => {
        const cred = parseVertexCredential(keyFor())
        expect(vertexClaudeBaseURL(cred)).toBe(
            'https://aiplatform.googleapis.com/v1/projects/my-project-123/locations/global/publishers/anthropic/models'
        )
        expect(vertexModelsURL(cred.location)).toBe(
            'https://us-central1-aiplatform.googleapis.com/v1beta1/publishers/google/models'
        )
    })

    it('counts as an api of Claude for the thinking setting and tool input, not for web search', () => {
        for (const location of ['us-east5', 'global']) {
            const base = vertexClaudeBaseURL(parseVertexCredential(keyFor(location)))
            expect(isVertexClaudeApi(base)).toBe(true)
            expect(isAnthropicApi(base)).toBe(false)
        }
        expect(isVertexClaudeApi(undefined)).toBe(false)
        expect(isVertexClaudeApi('not a url')).toBe(false)
        expect(isVertexClaudeApi('https://api.anthropic.com')).toBe(false)
        expect(isVertexClaudeApi(vertexModelsURL('global'))).toBe(false)
        expect(
            isVertexClaudeApi(
                'https://aiplatform.googleapis.com.evil.test/publishers/anthropic/models'
            )
        ).toBe(false)
    })
})

describe('the model list of Vertex', () => {
    it('holds the Gemini models of the list and the Claude models, Gemini first', () => {
        const request = resolveModelsRequest('vertex', keyFor('global'))!
        expect(request.url).toBe(vertexModelsURL('global'))
        expect(request.parser).toBe('vertex')

        const ids = parseModelsResponse(request.parser, GOOGLE_LIST).map((m) => m.value)
        expect(ids.slice(0, 2)).toEqual(['gemini-3.8-flash', 'gemini-2.5-pro'])
        expect(ids).not.toContain('text-embedding-005')
        // the id form of Vertex: "@default" for the newer models, "@<date>" for the older ones
        expect(ids).toContain('claude-opus-5-6@default')
        expect(ids).toContain('claude-sonnet-5-6@default')
        expect(ids).toContain('claude-haiku-4-5@20251001')
        const claude = ids.slice(2)
        expect(claude.length).toBeGreaterThan(5)
        expect(claude.every((id) => id.startsWith('claude-'))).toBe(true)
        // only chat models that the details hold for Vertex
        expect(claude.every((id) => Boolean(getModelDetails('vertex', id)))).toBe(true)
    })

    it('stays empty when the list of Vertex has no Google model', () => {
        expect(parseModelsResponse('vertex', { publisherModels: [] })).toEqual([])
        expect(parseModelsResponse('vertex', {})).toEqual([])
    })

    it('the alias google-vertex gets the same list', () => {
        const request = resolveModelsRequest('google-vertex', keyFor())!
        expect(request.parser).toBe('vertex')
    })

    it('gives the Claude rows their name, tools and reasoning levels', () => {
        const records = buildModelRecords('vertex', parseModelsResponse('vertex', GOOGLE_LIST))
        const opus = records.find((r) => r.value === 'claude-opus-5-6@default')!
        expect(opus.label).toBe('Claude Opus 5.6')
        expect(opus.tools).toBe(true)
        expect(reasoningLevelsFor({ provider: 'vertex', model: opus.value })).toContain('max')
    })

    it('the list of the Gemini api (AI Studio) has no Claude model', () => {
        const ids = parseModelsResponse('google', GOOGLE_LIST).map((m) => m.value)
        expect(ids).toEqual(['gemini-3.8-flash', 'gemini-2.5-pro'])
    })

    it('reads both families with the token of the service account', async () => {
        const urls: string[] = []
        const fetchFn = (async (input: any, init?: RequestInit) => {
            const url = String(input)
            urls.push(url)
            if (url === 'https://oauth2.example.test/token') {
                return Response.json({ access_token: 'google-token', expires_in: 3600 })
            }
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer google-token')
            return Response.json(GOOGLE_LIST)
        }) as typeof fetch
        // the token request is signed before it is sent: a real key shape is needed
        const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
        const key = JSON.stringify({
            ...ACCOUNT,
            client_email: 'list-bot@my-project-123.iam.gserviceaccount.com',
            private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
            token_uri: 'https://oauth2.example.test/token',
        })

        const listed = await fetchProviderModelIds('vertex', key, undefined, fetchFn)

        expect(listed.ok).toBe(true)
        if (listed.ok === true) {
            expect(listed.ids).toContain('gemini-3.8-flash')
            expect(listed.ids).toContain('claude-opus-5-6@default')
        }
        expect(urls).toEqual([
            'https://oauth2.example.test/token',
            'https://us-central1-aiplatform.googleapis.com/v1beta1/publishers/google/models',
        ])

        // a new key starts on a Gemini model: a Claude model needs one more step in Model Garden
        const verified = await verifyByokKey({ provider: 'vertex', apiKey: key, fetchFn })
        expect(verified.ok).toBe(true)
        if (verified.ok === true) {
            expect(verified.defaultModel).toStartWith('gemini-')
            expect(verified.models).toContain('claude-sonnet-5-6@default')
        }
    })
})

describe('the model a Vertex key starts on', () => {
    const records = buildModelRecords('vertex', parseModelsResponse('vertex', GOOGLE_LIST))

    it('is a Gemini model, also when a Claude model is newer', () => {
        expect(pickPreferredRecord('vertex', records)?.value).toStartWith('gemini-')
        expect(pickPreferredRecord('google-vertex', records)?.value).toStartWith('gemini-')
    })

    it('is the next Gemini model when the first one failed', () => {
        const first = pickPreferredRecord('vertex', records)!.value
        const second = pickPreferredRecord('vertex', records, [first])?.value
        expect(second).toStartWith('gemini-')
        expect(second).not.toBe(first)
    })

    it('is a Claude model only when the list has no other model', () => {
        const claudeOnly = records.filter((r) => r.value.startsWith('claude-'))
        expect(pickPreferredRecord('vertex', claudeOnly)?.value).toStartWith('claude-')
    })

    it('other providers keep their rule', () => {
        const mixed = buildModelRecords('some-new-provider', [
            { label: 'Gemini', value: 'gemini-old', added: '2020-01-01', tools: true },
            { label: 'Claude', value: 'claude-new', added: '2026-12-01', tools: true },
        ])
        expect(pickPreferredRecord('some-new-provider', mixed)?.value).toBe('claude-new')
    })
})

describe('models.dev sources of Vertex', () => {
    it('reads the Google models and the Claude models of Vertex', () => {
        expect(buildModelsDevSources().vertex).toEqual(['google-vertex', 'google-vertex-anthropic'])
    })
})
