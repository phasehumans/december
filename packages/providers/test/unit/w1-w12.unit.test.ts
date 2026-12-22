import { PROVIDER_REGISTRY } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import {
    BYOK_PROVIDERS,
    parseAzureCredential,
    parseBedrockCredential,
    parseCloudflareCredential,
    parseModelsResponse,
    parseVertexCredential,
    resolveModelsRequest,
    vertexModelsURL,
} from '../../src/index.ts'

describe('provider registry and W1-W12 providers', () => {
    it('keeps every provider id unique in PROVIDER_REGISTRY', () => {
        const ids = PROVIDER_REGISTRY.map((p) => p.id)
        expect(new Set(ids).size).toBe(ids.length)
        expect(BYOK_PROVIDERS.length).toBe(74)
        expect(BYOK_PROVIDERS.some((p) => p.id === 'custom')).toBe(false)
    })

    it('parses Bedrock API_KEY:REGION and model list (W1)', () => {
        expect(parseBedrockCredential('br-key-123:us-west-2')).toEqual({
            apiKey: 'br-key-123',
            region: 'us-west-2',
        })
        expect(() => parseBedrockCredential('br-key-123:invalid region!')).toThrow()

        const req = resolveModelsRequest('bedrock', 'br-key-123:eu-west-1')
        expect(req?.url).toBe('https://bedrock.eu-west-1.amazonaws.com/foundation-models')
        expect(req?.parser).toBe('bedrock')

        const models = parseModelsResponse('bedrock', {
            modelSummaries: [
                {
                    modelId: 'anthropic.claude-sonnet-4-v1:0',
                    modelName: 'Claude Sonnet 4',
                    outputModalities: ['TEXT'],
                },
                {
                    modelId: 'stability.sdxl',
                    modelName: 'SDXL',
                    outputModalities: ['IMAGE'],
                },
            ],
        })
        expect(models.map((m) => m.value)).toEqual(['anthropic.claude-sonnet-4-v1:0'])
    })

    it('parses Azure RESOURCE:API_KEY and models request (W2)', () => {
        expect(parseAzureCredential('my-azure:secret-key')).toEqual({
            resource: 'my-azure',
            apiKey: 'secret-key',
        })
        expect(() => parseAzureCredential('not a valid host!:key')).toThrow()
        const req = resolveModelsRequest('azure', 'my-azure:secret-key')
        expect(req?.url).toBe('https://my-azure.openai.azure.com/openai/v1/models')
        expect(req?.headers['api-key']).toBe('secret-key')
    })

    it('parses Vertex service account JSON and publisher models (W3)', () => {
        const json = JSON.stringify({
            client_email: 'bot@my-project-123.iam.gserviceaccount.com',
            private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
            project_id: 'my-project-123',
            location: 'europe-west4',
        })
        const parsed = parseVertexCredential(json)
        expect(parsed.project).toBe('my-project-123')
        expect(parsed.location).toBe('europe-west4')
        expect(vertexModelsURL('global')).toBe(
            'https://aiplatform.googleapis.com/v1beta1/publishers/google/models'
        )
        const models = parseModelsResponse('google', {
            publisherModels: [
                {
                    name: 'publishers/google/models/gemini-2.5-flash',
                    displayName: 'Gemini 2.5 Flash',
                },
            ],
        })
        expect(models.map((m) => m.value)).toEqual(['gemini-2.5-flash'])
    })

    it('parses Cloudflare Workers AI and AI Gateway credentials (W5)', () => {
        expect(parseCloudflareCredential('acct123:tok456')).toEqual({
            accountId: 'acct123',
            apiToken: 'tok456',
        })
        expect(parseCloudflareCredential('acct123:gw789:tok456')).toEqual({
            accountId: 'acct123',
            gatewayId: 'gw789',
            apiToken: 'tok456',
        })
        const gwReq = resolveModelsRequest('cloudflare', 'acct123:gw789:tok456')
        expect(gwReq?.url).toBe('https://gateway.ai.cloudflare.com/v1/acct123/gw789/compat/models')

        const workersReq = resolveModelsRequest('cloudflare', 'acct123:tok456')
        expect(workersReq?.parser).toBe('cloudflare')
        const models = parseModelsResponse('cloudflare', {
            result: [
                {
                    name: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
                    task: { name: 'Text Generation' },
                },
                { name: '@cf/black-forest-labs/flux-1', task: { name: 'Text-to-Image' } },
            ],
        })
        expect(models.map((m) => m.value)).toEqual(['@cf/meta/llama-3.3-70b-instruct-fp8-fast'])
    })

    it('resolves models requests for W4, W6, W7, W8, W9, W10, W11', () => {
        expect(resolveModelsRequest('vercel', 'k')?.verifiesKey).toBe(false)
        expect(resolveModelsRequest('opencode', 'k')?.verifiesKey).toBe(false)
        expect(resolveModelsRequest('ollama-cloud', 'k')?.verifiesKey).toBe(false)
        expect(resolveModelsRequest('alibaba-coding-plan', 'k')?.verifiesKey).toBe(false)
        expect(resolveModelsRequest('baseten', 'k')?.url).toBe(
            'https://inference.baseten.co/v1/models'
        )
        expect(resolveModelsRequest('lmstudio', 'k')?.url).toBe('http://127.0.0.1:1234/v1/models')
        expect(resolveModelsRequest('minimax-coding-plan', 'k')).toMatchObject({
            url: 'https://api.minimax.io/anthropic/v1/models',
            parser: 'anthropic',
            verifiesKey: true,
        })
    })
})
