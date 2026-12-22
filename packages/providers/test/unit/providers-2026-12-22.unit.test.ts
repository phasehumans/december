import { CLOUD_BYOK_PROVIDERS, findProviderEntry } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { PROVIDER_LOGOS } from '../../../shared/src/provider-logos'
import { createByokProvider } from '../../src/byok'
import { resolveModelsRequest } from '../../src/model-endpoints'
import { dynamicEndpointHeaders, getDynamicEndpoint } from '../../src/providers/dynamic-registry'

// the own-key providers added on 22 Dec 2026 (from models.dev), with the host each one calls
const ADDED: Record<string, string> = {
    nova: 'https://api.nova.amazon.com/v1',
    'ant-ling': 'https://api.ant-ling.com/v1',
    chutes: 'https://llm.chutes.ai/v1',
    'cline-pass': 'https://api.cline.bot/api/v1',
    crusoe: 'https://api.inference.crusoecloud.com/v1',
    digitalocean: 'https://inference.do-ai.run/v1',
    friendli: 'https://api.friendli.ai/serverless/v1',
    kilo: 'https://api.kilo.ai/api/gateway',
    'minimax-cn': 'https://api.minimax.cn/v1',
    'moonshot-cn': 'https://api.moonshot.cn/v1',
    'nano-gpt': 'https://nano-gpt.com/api/v1',
    'opencode-go': 'https://opencode.ai/inference/go/openai/v1',
    ovhcloud: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    poe: 'https://api.poe.com/v1',
    scaleway: 'https://api.scaleway.ai/v1',
    venice: 'https://api.venice.ai/api/v1',
    'volcengine-coding-plan': 'https://ark.cn-beijing.volces.com/api/coding/v3',
    wandb: 'https://api.inference.wandb.ai/v1',
    'xiaomi-token-plan': 'https://token-plan-sgp.xiaomimimo.com/v1',
    zenmux: 'https://zenmux.ai/api/v1',
    bigmodel: 'https://open.bigmodel.cn/api/paas/v4',
    'bigmodel-coding-plan': 'https://open.bigmodel.cn/api/coding/paas/v4',
}

// model lists that answered with no key on 22 Dec 2026, so a 200 does not prove the key works
const PUBLIC_LISTS = new Set([
    'chutes',
    'cline-pass',
    'friendli',
    'kilo',
    'nano-gpt',
    'opencode-go',
    'ovhcloud',
    'poe',
    'venice',
    'zenmux',
])

describe('own-key providers added 22 Dec 2026', () => {
    it('are in the cloud and terminal list with a key page and a logo', () => {
        const ids = new Set(CLOUD_BYOK_PROVIDERS.map((entry) => entry.id))
        for (const id of Object.keys(ADDED)) {
            expect(ids.has(id)).toBe(true)
            expect(findProviderEntry(id)!.keyUrl).toStartWith('https://')
            expect(PROVIDER_LOGOS[id]?.paths.length).toBeGreaterThan(0)
        }
    })

    it('chat and the model list use the same host', () => {
        for (const [id, baseURL] of Object.entries(ADDED)) {
            expect(getDynamicEndpoint(id)?.baseURL).toBe(baseURL)
            expect(resolveModelsRequest(id, 'k')!.url).toBe(`${baseURL}/models`)
        }
    })

    it('marks the lists that answer any key', () => {
        for (const id of Object.keys(ADDED)) {
            expect(resolveModelsRequest(id, 'k')!.verifiesKey).toBe(!PUBLIC_LISTS.has(id))
        }
    })

    it('makes a cloud client for each of them', () => {
        for (const id of Object.keys(ADDED)) {
            expect(createByokProvider({ provider: id, apiKey: 'k' }).id).toBe(id)
        }
    })

    it('sends a new x-opencode-session id with each OpenCode Go client', () => {
        const endpoint = getDynamicEndpoint('opencode-go')!
        const first = dynamicEndpointHeaders(endpoint)!['x-opencode-session']
        const second = dynamicEndpointHeaders(endpoint)!['x-opencode-session']
        expect(first).toMatch(/^[0-9a-f-]{36}$/)
        expect(second).not.toBe(first)
        // other providers keep their fixed headers only
        expect(dynamicEndpointHeaders(getDynamicEndpoint('opencode')!)).toBeUndefined()
    })

    it('keeps the China and Europe Xiaomi Token Plan hosts for config files', () => {
        expect(getDynamicEndpoint('xiaomi-token-plan-cn')?.baseURL).toBe(
            'https://token-plan-cn.xiaomimimo.com/v1'
        )
        expect(getDynamicEndpoint('xiaomi-token-plan-ams')?.baseURL).toBe(
            'https://token-plan-ams.xiaomimimo.com/v1'
        )
    })
})
