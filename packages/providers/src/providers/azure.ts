import OpenAI from 'openai'

import { openaiProvider, providerFetch } from './openai.ts'

import type { LLMProvider } from '../types.ts'

const AZURE_RESOURCE_RE = /^[a-z0-9][a-z0-9-]{1,62}$/i

export interface AzureCredential {
    resource: string
    apiKey: string
}

/**
 * Parses `RESOURCE_NAME:API_KEY` for Azure OpenAI v1 API.
 * Validates the resource name so the constructed `.openai.azure.com` host is safe.
 */
export function parseAzureCredential(credential?: string): AzureCredential {
    const raw = (credential || '').trim()
    const colon = raw.indexOf(':')
    if (colon > 0) {
        const resource = raw.slice(0, colon).trim()
        const apiKey = raw.slice(colon + 1).trim()
        if (!AZURE_RESOURCE_RE.test(resource)) {
            throw new Error('Azure resource name may contain only letters, numbers and hyphens.')
        }
        if (!apiKey) throw new Error('Enter the Azure credential as RESOURCE_NAME:API_KEY.')
        return { resource, apiKey }
    }
    const envResource = (process.env.AZURE_RESOURCE_NAME || '').trim()
    const envKey = (raw || process.env.AZURE_API_KEY || '').trim()
    if (!envResource || !AZURE_RESOURCE_RE.test(envResource)) {
        throw new Error('Enter the Azure credential as RESOURCE_NAME:API_KEY.')
    }
    return { resource: envResource, apiKey: envKey }
}

export function azureBaseURL(resource: string): string {
    return `https://${resource}.openai.azure.com/openai/v1`
}

export function azureProvider(credential?: string): LLMProvider {
    const { resource, apiKey } = parseAzureCredential(credential)
    const baseURL = azureBaseURL(resource)
    const headers = { 'api-key': apiKey }
    const client = new OpenAI({
        baseURL,
        apiKey: apiKey || 'dummy-key',
        organization: null,
        project: null,
        defaultHeaders: headers,
        fetch: providerFetch,
        maxRetries: 0,
    })
    return {
        ...openaiProvider(baseURL, apiKey, headers, client),
        id: 'azure',
    }
}
