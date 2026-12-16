import OpenAI from 'openai'

import { openaiProvider, providerFetch } from './openai.ts'

import type { LLMProvider } from '../types.ts'

const CF_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export interface CloudflareCredential {
    accountId: string
    gatewayId?: string
    apiToken: string
}

/**
 * Parses `ACCOUNT_ID:API_TOKEN` (Workers AI) or `ACCOUNT_ID:GATEWAY_ID:API_TOKEN` (AI Gateway).
 */
export function parseCloudflareCredential(credential?: string): CloudflareCredential {
    const raw = (credential || '').trim()
    const parts = raw ? raw.split(':') : []
    if (parts.length === 2) {
        const accountId = parts[0]!.trim()
        const apiToken = parts[1]!.trim()
        if (!CF_ID_RE.test(accountId) || !apiToken) {
            throw new Error(
                'Enter Cloudflare as ACCOUNT_ID:API_TOKEN or ACCOUNT_ID:GATEWAY_ID:API_TOKEN.'
            )
        }
        return { accountId, apiToken }
    }
    if (parts.length === 3) {
        const accountId = parts[0]!.trim()
        const gatewayId = parts[1]!.trim()
        const apiToken = parts[2]!.trim()
        if (!CF_ID_RE.test(accountId) || !CF_ID_RE.test(gatewayId) || !apiToken) {
            throw new Error(
                'Enter Cloudflare as ACCOUNT_ID:API_TOKEN or ACCOUNT_ID:GATEWAY_ID:API_TOKEN.'
            )
        }
        return { accountId, gatewayId, apiToken }
    }
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim()
    const gatewayId = (process.env.CLOUDFLARE_GATEWAY_ID || '').trim() || undefined
    const apiToken = (
        raw ||
        process.env.CLOUDFLARE_API_KEY ||
        process.env.CLOUDFLARE_API_TOKEN ||
        ''
    ).trim()
    if (!CF_ID_RE.test(accountId) || (gatewayId && !CF_ID_RE.test(gatewayId)) || !apiToken) {
        throw new Error(
            'Enter Cloudflare as ACCOUNT_ID:API_TOKEN or ACCOUNT_ID:GATEWAY_ID:API_TOKEN.'
        )
    }
    return { accountId, ...(gatewayId ? { gatewayId } : {}), apiToken }
}

export function cloudflareBaseURL(cred: CloudflareCredential): string {
    return cred.gatewayId
        ? `https://gateway.ai.cloudflare.com/v1/${cred.accountId}/${cred.gatewayId}/compat`
        : `https://api.cloudflare.com/client/v4/accounts/${cred.accountId}/ai/v1`
}

export function cloudflareProvider(credential?: string): LLMProvider {
    const parsed = parseCloudflareCredential(credential)
    const baseURL = cloudflareBaseURL(parsed)
    const client = new OpenAI({
        baseURL,
        apiKey: parsed.apiToken || 'dummy-key',
        organization: null,
        project: null,
        fetch: providerFetch,
        maxRetries: 0,
    })
    return {
        ...openaiProvider(baseURL, parsed.apiToken, undefined, client),
        id: 'cloudflare',
    }
}
