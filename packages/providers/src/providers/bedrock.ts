import OpenAI from 'openai'

import { openaiProvider, providerFetch } from './openai.ts'

import type { LLMProvider } from '../types.ts'

export const BEDROCK_DEFAULT_REGION = 'us-east-1'
const AWS_REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d+$/

export interface BedrockCredential {
    apiKey: string
    region: string
}

/**
 * Parses `API_KEY:REGION` (or plain `API_KEY`, defaulting region to `AWS_REGION` / `us-east-1`).
 * Validates the region shape so the host name cannot be redirected.
 */
export function parseBedrockCredential(credential?: string): BedrockCredential {
    const raw = (credential || process.env.AWS_BEARER_TOKEN_BEDROCK || '').trim()
    const colon = raw.lastIndexOf(':')
    let apiKey = raw
    let region = (
        process.env.AWS_REGION ||
        process.env.AWS_DEFAULT_REGION ||
        BEDROCK_DEFAULT_REGION
    ).trim()
    if (colon > 0) {
        const candidateRegion = raw.slice(colon + 1).trim()
        if (AWS_REGION_RE.test(candidateRegion)) {
            apiKey = raw.slice(0, colon).trim()
            region = candidateRegion
        } else if (!AWS_REGION_RE.test(candidateRegion) && candidateRegion) {
            throw new Error(
                'Bedrock region looks wrong. Enter the key as API_KEY:REGION (for example, us-east-1).'
            )
        }
    }
    if (!AWS_REGION_RE.test(region)) {
        region = BEDROCK_DEFAULT_REGION
    }
    return { apiKey, region }
}

export function bedrockBaseURL(region: string): string {
    return `https://bedrock-runtime.${region}.amazonaws.com/openai/v1`
}

export function bedrockModelsURL(region: string): string {
    return `https://bedrock.${region}.amazonaws.com/foundation-models`
}

export function bedrockProvider(credential?: string, regionOverride?: string): LLMProvider {
    const parsed = parseBedrockCredential(credential)
    const region =
        regionOverride && AWS_REGION_RE.test(regionOverride) ? regionOverride : parsed.region
    const baseURL = bedrockBaseURL(region)
    const client = new OpenAI({
        baseURL,
        apiKey: parsed.apiKey || 'dummy-key',
        organization: null,
        project: null,
        fetch: providerFetch,
        maxRetries: 0,
    })
    return {
        ...openaiProvider(baseURL, parsed.apiKey, undefined, client),
        id: 'bedrock',
    }
}
