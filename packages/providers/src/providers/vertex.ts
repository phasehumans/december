import { createSign } from 'node:crypto'

import { GoogleGenAI } from '@google/genai'

import { geminiProvider } from './gemini.ts'

import type { LLMProvider } from '../types.ts'

export const VERTEX_DEFAULT_LOCATION = 'us-central1'
const VERTEX_LOCATION_RE = /^(global|[a-z]+-[a-z]+\d+)$/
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
            'Google Vertex location must be a valid region (e.g. us-central1 or global).'
        )
    }
    return {
        project,
        location,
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

export function vertexModelsURL(location: string): string {
    const host =
        location === 'global'
            ? 'aiplatform.googleapis.com'
            : `${location}-aiplatform.googleapis.com`
    return `https://${host}/v1beta1/publishers/google/models`
}

export function vertexProvider(rawCredential?: string): LLMProvider {
    const parsed = parseVertexCredential(rawCredential)
    const client = new GoogleGenAI({
        vertexai: true,
        project: parsed.project,
        location: parsed.location,
        googleAuthOptions: { credentials: parsed.credentials },
    })
    return {
        ...geminiProvider('vertex-oauth', client),
        id: 'vertex',
    }
}
