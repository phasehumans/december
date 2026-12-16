import Anthropic from '@anthropic-ai/sdk'
import { checkMcpUrl } from '@december/shared'
import OpenAI from 'openai'

import { anthropicProvider } from './anthropic.ts'
import { createGuardedProviderFetch } from './guarded-fetch.ts'
import { openaiProvider } from './openai.ts'

import type { LLMProvider } from '../types.ts'

export type CustomProtocol = 'openai' | 'anthropic'

export interface CustomCredential {
    apiKey: string
    baseUrl: string
    protocol: CustomProtocol
}

const stripSlash = (url: string) => url.replace(/\/+$/, '')

/** Packs custom provider fields into one encrypted-at-rest credential string */
export function encodeCustomCredential(cred: CustomCredential): string {
    return JSON.stringify({
        v: 1,
        apiKey: cred.apiKey.trim(),
        baseUrl: stripSlash(cred.baseUrl.trim()),
        protocol: cred.protocol,
    })
}

/** Parses and validates a custom provider credential string */
export function parseCustomCredential(raw?: string): CustomCredential {
    const text = (raw || '').trim()
    if (!text.startsWith('{')) {
        throw new Error('Custom provider needs a base URL, protocol and API key.')
    }
    let parsed: any
    try {
        parsed = JSON.parse(text)
    } catch {
        throw new Error('Custom provider credential is malformed.')
    }
    const apiKey = typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : ''
    const baseUrl = typeof parsed?.baseUrl === 'string' ? stripSlash(parsed.baseUrl.trim()) : ''
    const protocol: CustomProtocol = parsed?.protocol === 'anthropic' ? 'anthropic' : 'openai'
    if (!apiKey) throw new Error('Enter an API key.')
    const check = checkMcpUrl(baseUrl)
    if (check.ok === false) throw new Error(`Base URL is not allowed: ${check.reason}.`)
    return { apiKey, baseUrl, protocol }
}

/** Extracts the raw API key (for redaction and keyHint) from a stored credential string */
export function unwrapCredentialApiKey(raw: string): string {
    const trimmed = raw.trim()
    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed)
            if (typeof parsed?.apiKey === 'string') return parsed.apiKey.trim()
        } catch {
            // Intentionally swallowed: non-JSON secrets stay as-is
        }
    }
    return trimmed
}

export function customProvider(
    credential: string,
    options: { guarded?: boolean; fetchFn?: typeof fetch } = {}
): LLMProvider {
    const { apiKey, baseUrl, protocol } = parseCustomCredential(credential)
    const guardedFetch =
        options.fetchFn ?? (options.guarded === false ? undefined : createGuardedProviderFetch())

    if (protocol === 'anthropic') {
        // Anthropic SDK appends /v1/messages, so strip a trailing /v1 if the user included it
        const anthropicBase = baseUrl.replace(/\/v1$/, '')
        const client = new Anthropic({
            baseURL: anthropicBase,
            apiKey,
            authToken: null,
            ...(guardedFetch ? { fetch: guardedFetch as any } : {}),
        })
        return {
            ...anthropicProvider(anthropicBase, apiKey, undefined, client),
            id: 'custom',
        }
    }

    const client = new OpenAI({
        baseURL: baseUrl,
        apiKey,
        organization: null,
        project: null,
        ...(guardedFetch ? { fetch: guardedFetch as any } : {}),
        maxRetries: 0,
    })
    return {
        ...openaiProvider(baseUrl, apiKey, undefined, client),
        id: 'custom',
    }
}
