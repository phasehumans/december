import { createSign } from 'node:crypto'

import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI } from '@google/genai'

import { readProviderError } from '../errors.ts'

import { pingAwareFetch } from './anthropic-pings.ts'
import { anthropicProvider, resolveAnthropicModel } from './anthropic.ts'
import { geminiProvider } from './gemini.ts'

import type { LLMProvider } from '../types.ts'

export const VERTEX_DEFAULT_LOCATION = 'us-central1'
/** the multi-region locations of Vertex: requests stay in the United States or in the European Union */
const VERTEX_MULTI_REGIONS = new Set(['us', 'eu'])
const VERTEX_LOCATION_RE = /^(global|us|eu|[a-z]+-[a-z]+\d+)$/
const VERTEX_PROJECT_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/

export interface VertexServiceAccount {
    client_email: string
    private_key: string
    project_id?: string
    token_uri?: string
}

export interface VertexCredential {
    project: string
    location: string
    /** true when the key and the environment name no location: `location` is the default region */
    locationIsDefault?: boolean
    credentials: VertexServiceAccount
}

/**
 * Parses Google Vertex credentials from a Service Account JSON string (optionally carrying
 * `project` / `location` fields, or prefixed as `PROJECT:LOCATION:JSON`).
 */
export function parseVertexCredential(raw?: string): VertexCredential {
    const text = (raw || '').trim()
    if (!text) {
        throw new Error('Paste a Google Vertex Service Account JSON credential.')
    }
    let prefixProject = ''
    let prefixLocation = ''
    let jsonText = text
    if (!text.startsWith('{')) {
        const brace = text.indexOf('{')
        if (brace > 0) {
            const parts = text.slice(0, brace).replace(/:+$/, '').split(':')
            prefixProject = parts[0]?.trim() || ''
            prefixLocation = parts[1]?.trim() || ''
            jsonText = text.slice(brace)
        }
    }
    let parsed: any
    try {
        parsed = JSON.parse(jsonText)
    } catch {
        throw new Error('Google Vertex credential must be valid Service Account JSON.')
    }
    if (!parsed || typeof parsed !== 'object') {
        throw new Error('Google Vertex credential must be a JSON object.')
    }
    const email = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : ''
    const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key.trim() : ''
    if (!email || !privateKey) {
        throw new Error('Service Account JSON must include client_email and private_key.')
    }
    const project = (
        prefixProject ||
        parsed.project ||
        parsed.project_id ||
        process.env.GOOGLE_VERTEX_PROJECT ||
        ''
    ).trim()
    if (!project || !VERTEX_PROJECT_RE.test(project)) {
        throw new Error('Service Account JSON is missing a valid Google Cloud project_id.')
    }
    const location = (
        prefixLocation ||
        parsed.location ||
        process.env.GOOGLE_VERTEX_LOCATION ||
        VERTEX_DEFAULT_LOCATION
    ).trim()
    if (!VERTEX_LOCATION_RE.test(location)) {
        throw new Error(
            'Google Vertex location must be a valid region (e.g. us-central1), global, us or eu.'
        )
    }
    return {
        project,
        location,
        locationIsDefault: !(
            prefixLocation ||
            parsed.location ||
            process.env.GOOGLE_VERTEX_LOCATION
        ),
        credentials: {
            client_email: email,
            private_key: privateKey,
            project_id: project,
            ...(typeof parsed.token_uri === 'string' ? { token_uri: parsed.token_uri } : {}),
        },
    }
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>()

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url')

/** Exchanges a Vertex Service Account credential for an OAuth2 Bearer token */
export async function getVertexAccessToken(
    cred: VertexCredential,
    fetchFn: typeof fetch = fetch
): Promise<string> {
    const cacheKey = `${cred.project}:${cred.credentials.client_email}`
    const cached = tokenCache.get(cacheKey)
    if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token

    const now = Math.floor(Date.now() / 1000)
    const tokenUri = cred.credentials.token_uri || 'https://oauth2.googleapis.com/token'
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    const claims = base64url(
        JSON.stringify({
            iss: cred.credentials.client_email,
            scope: 'https://www.googleapis.com/auth/cloud-platform',
            aud: tokenUri,
            iat: now,
            exp: now + 3600,
        })
    )
    const signingInput = `${header}.${claims}`
    const signer = createSign('RSA-SHA256')
    signer.update(signingInput)
    const signature = signer.sign(cred.credentials.private_key, 'base64url')
    const assertion = `${signingInput}.${signature}`

    const res = await fetchFn(tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
        }).toString(),
        signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`Vertex token exchange failed (${res.status}): ${body.slice(0, 200)}`)
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number }
    if (!json.access_token) throw new Error('Vertex token exchange returned no access_token')
    const expiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000
    tokenCache.set(cacheKey, { token: json.access_token, expiresAt })
    return json.access_token
}

/**
 * The host of a location. "global" has the host with no region. The multi-region locations
 * "us" and "eu" have their own host form. A region has its name in front of the host.
 */
export function vertexHost(location: string): string {
    if (location === 'global') return 'aiplatform.googleapis.com'
    if (VERTEX_MULTI_REGIONS.has(location)) return `aiplatform.${location}.rep.googleapis.com`
    return `${location}-aiplatform.googleapis.com`
}

export function vertexModelsURL(location: string): string {
    return `https://${vertexHost(location)}/v1beta1/publishers/google/models`
}

/** the api version of Claude on Vertex. Vertex takes it in the body, not in a header */
export const VERTEX_ANTHROPIC_VERSION = 'vertex-2023-10-16'

/** a Claude id is a request for a Claude model of the project. Every other id is a Gemini request */
const isClaudeModel = (model?: string): boolean =>
    /^(anthropic\/)?claude/i.test((model || '').trim())

/**
 * The location of Claude requests: the one of the key. A key with no location goes to
 * "global", because a region serves only Claude Sonnet 4.6 and older models.
 */
const vertexClaudeLocation = (cred: VertexCredential): string =>
    cred.locationIsDefault ? 'global' : cred.location

/** the address of the Claude models of the project. The model id and the method follow it */
export function vertexClaudeBaseURL(cred: VertexCredential): string {
    const location = vertexClaudeLocation(cred)
    return `https://${vertexHost(location)}/v1/projects/${cred.project}/locations/${location}/publishers/anthropic/models`
}

/**
 * The model id in the address. The model list names the newer models with "@default", and
 * Vertex documents the plain id for them. An id with a date ("@20251001") stays as it is.
 */
const vertexClaudeModelId = (model: string): string =>
    encodeURIComponent(model.replace(/@default$/, '')).replace(/%40/g, '@')

/**
 * Sends a request of the Anthropic SDK to Vertex. Vertex takes the Messages format with three
 * changes: the model is in the address, the api version is in the body, and the sign-in is
 * the Google token of the service account. Only these headers go out, so nothing that the
 * SDK reads from the environment reaches Google.
 */
const vertexClaudeFetch =
    (cred: VertexCredential, base: string) =>
    async (_input: unknown, init?: RequestInit): Promise<Response> => {
        const { model, ...body } = JSON.parse(String(init?.body ?? '{}'))
        const method = body.stream ? 'streamRawPredict' : 'rawPredict'
        const headers = new Headers({
            'content-type': 'application/json',
            authorization: `Bearer ${await getVertexAccessToken(cred)}`,
        })
        // Vertex reads one anthropic-beta header
        const beta = new Headers(init?.headers).get('anthropic-beta')
        if (beta) headers.set('anthropic-beta', beta)
        return pingAwareFetch(`${base}/${vertexClaudeModelId(String(model))}:${method}`, {
            ...init,
            headers,
            body: JSON.stringify({ anthropic_version: VERTEX_ANTHROPIC_VERSION, ...body }),
        })
    }

/**
 * A project runs a Claude model only after the model is enabled in Model Garden. Until then
 * Vertex answers 403 or 404. The user gets one short text that says what to do, in place of
 * the answer of the api.
 */
const readableVertexClaudeError = (data: {
    error: unknown
    cred: VertexCredential
    model: string
}): unknown => {
    const { error, cred, model } = data
    const { status, message } = readProviderError(error)
    if (status !== 403 && status !== 404) return error
    // a model that needs data sharing says so in its answer: that text is the next step
    if (/requires data sharing/i.test(message)) return error
    const text = [
        `The model ${model} is not enabled for your account.`,
        `Enable it in Vertex AI Model Garden for the project ${cred.project}.`,
    ]
    if (status === 403) {
        text.push('The service account also needs the role roles/aiplatform.user.')
    } else if (VERTEX_MULTI_REGIONS.has(vertexClaudeLocation(cred))) {
        text.push(
            `The location "${vertexClaudeLocation(cred)}" runs only Claude models of version 4.7 and newer.`
        )
    } else if (vertexClaudeLocation(cred) !== 'global') {
        text.push('Claude models newer than Sonnet 4.6 also need "location": "global" in the key.')
    }
    // with no `cause`: the reader of a failure takes the words of a cause for the answer
    return Object.assign(new Error(text.join(' ')), { status })
}

/**
 * Claude on Vertex: the Anthropic provider of this package, with the address and the
 * sign-in of Vertex. Thinking, tool calls, usage and cache fields are read the same way.
 */
function vertexClaudeProvider(cred: VertexCredential): LLMProvider {
    const base = vertexClaudeBaseURL(cred)
    // every option is set: the SDK reads a key, a token and a base url from the environment
    // for each one that is not. The token is a placeholder, the fetch sets the real one
    const client = new Anthropic({
        baseURL: base,
        apiKey: null,
        authToken: 'vertex-service-account',
        fetch: vertexClaudeFetch(cred, base),
        defaultHeaders: {},
    })
    const claude = anthropicProvider(base, undefined, client)
    return {
        ...claude,
        async *stream(messages, tools, systemPrompt, modelOptions, signal) {
            // the token first: a failed Google sign-in must not read as a connection error
            await getVertexAccessToken(cred)
            try {
                yield* claude.stream(messages, tools, systemPrompt, modelOptions, signal)
            } catch (error) {
                throw readableVertexClaudeError({
                    error,
                    cred,
                    model: resolveAnthropicModel(modelOptions?.model).replace(/@default$/, ''),
                })
            }
        },
    }
}

export function vertexProvider(rawCredential?: string): LLMProvider {
    const parsed = parseVertexCredential(rawCredential)
    const client = new GoogleGenAI({
        vertexai: true,
        project: parsed.project,
        location: parsed.location,
        googleAuthOptions: { credentials: parsed.credentials },
    })
    const gemini = geminiProvider('vertex-oauth', client)
    // made on the first Claude request: a key that only runs Gemini never needs it
    let claude: LLMProvider | undefined
    return {
        ...gemini,
        id: 'vertex',
        stream(messages, tools, systemPrompt, modelOptions, signal) {
            if (!isClaudeModel(modelOptions?.model)) {
                return gemini.stream(messages, tools, systemPrompt, modelOptions, signal)
            }
            claude ??= vertexClaudeProvider(parsed)
            return claude.stream(messages, tools, systemPrompt, modelOptions, signal)
        },
    }
}
