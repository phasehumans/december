import { describe, expect, it } from 'bun:test'

import {
    getConfiguredProviders,
    resolveSwitchTarget,
    applyProviderSwitch,
    type DecemberConfig,
} from '../../src/config'

describe('Provider Switch Logic (Unit)', () => {
    it('lists all configured providers across subscriptions, wallet, and BYOK', () => {
        const config: DecemberConfig = {
            activeProvider: 'anthropic',
            activeModel: 'claude-sonnet-4.6',
            authPriority: 'byok',
            lastUsedModels: {
                anthropic: 'claude-sonnet-4.6',
                openai: 'gpt-5.5',
            },
            subscriptions: {
                codex: {
                    provider: 'codex',
                    accessToken: 'token-codex',
                    subscriptionType: 'chatgpt_plus',
                    email: 'dev@example.com',
                },
            },
            decemberToken: 'dec-token-123',
            email: 'user@example.com',
            providers: {
                anthropic: 'sk-ant-123',
                openai: 'sk-openai-123',
            },
        }

        const items = getConfiguredProviders(config)
        expect(items).toHaveLength(4)

        const subItem = items.find((i) => i.value === 'subscription:codex')
        expect(subItem).toBeDefined()
        expect(subItem?.type).toBe('subscription')
        expect(subItem?.label).toBe('ChatGPT (Subscription)')
        expect(subItem?.label).not.toContain('[chatgpt_plus]')
        expect(subItem?.isActive).toBe(false)

        const walletItem = items.find((i) => i.value === 'decemberToken')
        expect(walletItem).toBeDefined()
        expect(walletItem?.type).toBe('december')
        expect(walletItem?.label).toBe('December (Cloud Wallet)')
        expect(walletItem?.isActive).toBe(false)

        const antItem = items.find((i) => i.value === 'provider:anthropic')
        expect(antItem).toBeDefined()
        expect(antItem?.type).toBe('byok')
        expect(antItem?.label).toBe('Anthropic')
        expect(antItem?.label).not.toContain('(API Key)')
        expect(antItem?.isActive).toBe(true)
        expect(antItem?.model).toBe('claude-sonnet-4.6')

        const oaiItem = items.find((i) => i.value === 'provider:openai')
        expect(oaiItem).toBeDefined()
        expect(oaiItem?.type).toBe('byok')
        expect(oaiItem?.isActive).toBe(false)
        expect(oaiItem?.model).toBe('gpt-5.5')
    })

    it('resolves direct switch input prioritizing subscription over BYOK when ambiguous (Option A)', () => {
        const config: DecemberConfig = {
            activeProvider: 'openai',
            authPriority: 'byok',
            subscriptions: {
                codex: {
                    provider: 'codex',
                    accessToken: 'token-codex',
                },
            },
            providers: {
                anthropic: 'sk-ant-123',
                openai: 'sk-openai-123',
            },
        }

        // 'openai' with both a ChatGPT plan and an OpenAI key -> the plan (Option A)
        const resolvedOpenAI = resolveSwitchTarget(config, 'openai')
        expect(resolvedOpenAI?.authPriority).toBe('subscription')
        expect(resolvedOpenAI?.provider).toBe('codex')

        // 'claude' and 'anthropic' are the Anthropic key: there is no Claude plan
        for (const name of ['claude', 'anthropic']) {
            const resolvedClaude = resolveSwitchTarget(config, name)
            expect(resolvedClaude?.authPriority).toBe('byok')
            expect(resolvedClaude?.provider).toBe('anthropic')
        }

        // 'december' when not configured -> undefined
        expect(resolveSwitchTarget(config, 'december')).toBeUndefined()
    })

    it('resolves explicit prefix switch values like subscription:xxx and provider:xxx', () => {
        const config: DecemberConfig = {
            activeProvider: 'codex',
            authPriority: 'subscription',
            subscriptions: {
                codex: { provider: 'codex', accessToken: 't' },
            },
            providers: {
                anthropic: 'sk-ant',
            },
            decemberToken: 'dec-123',
        }

        const byokDirect = resolveSwitchTarget(config, 'provider:anthropic')
        expect(byokDirect?.authPriority).toBe('byok')
        expect(byokDirect?.provider).toBe('anthropic')

        const subDirect = resolveSwitchTarget(config, 'subscription:codex')
        expect(subDirect?.authPriority).toBe('subscription')
        expect(subDirect?.provider).toBe('codex')

        const walletDirect = resolveSwitchTarget(config, 'decemberToken')
        expect(walletDirect?.authPriority).toBe('december')
        expect(walletDirect?.provider).toBe('december_proxy')
    })

    it('applies switch, restoring lastUsedModels when valid and updating activeProvider & authPriority', () => {
        const config: DecemberConfig = {
            activeProvider: 'openai',
            activeModel: 'gpt-4o',
            authPriority: 'byok',
            lastUsedModels: {
                anthropic: 'claude-sonnet-4.6',
                openai: 'gpt-4o',
            },
            providers: {
                anthropic: 'sk-ant',
                openai: 'sk-openai',
            },
        }

        const result = applyProviderSwitch(config, {
            provider: 'anthropic',
            authPriority: 'byok',
        })

        expect(result.config.activeProvider).toBe('anthropic')
        expect(result.config.authPriority).toBe('byok')
        expect(result.config.activeModel).toBe('claude-sonnet-4.6')
        expect(result.config.lastUsedModels?.anthropic).toBe('claude-sonnet-4.6')
    })

    it('falls back to default model if lastUsedModel is missing or invalid for provider', () => {
        const config: DecemberConfig = {
            activeProvider: 'anthropic',
            activeModel: 'claude-sonnet-4.6',
            authPriority: 'byok',
            lastUsedModels: {
                anthropic: 'claude-sonnet-4.6',
                openai: 'invalid-model-name-xyz',
            },
            providers: {
                anthropic: 'sk-ant',
                openai: 'sk-openai',
            },
        }

        const result = applyProviderSwitch(config, {
            provider: 'openai',
            authPriority: 'byok',
        })

        expect(result.config.activeProvider).toBe('openai')
        expect(result.config.activeModel).toBe('gpt-5.6-sol') // default model for openai
        expect(result.config.lastUsedModels?.openai).toBe('gpt-5.6-sol')
    })

    it('smoothly switches between sarvam, stepfun, upstage, and thinkingmachines with model fallbacks', () => {
        let config: DecemberConfig = {
            activeProvider: 'sarvam',
            activeModel: 'sarvam-105b',
            authPriority: 'byok',
            providers: {
                sarvam: 'key-sarvam',
                stepfun: 'key-stepfun',
                upstage: 'key-upstage',
                thinkingmachines: 'key-tinker',
            },
        }

        // Switch to stepfun -> default model step-3.7-flash
        let res = applyProviderSwitch(config, {
            provider: 'stepfun',
            authPriority: 'byok',
        })
        expect(res.config.activeProvider).toBe('stepfun')
        expect(res.config.activeModel).toBe('step-3.7-flash')
        config = res.config

        // Switch to upstage -> default model solar-pro4
        res = applyProviderSwitch(config, {
            provider: 'upstage',
            authPriority: 'byok',
        })
        expect(res.config.activeProvider).toBe('upstage')
        expect(res.config.activeModel).toBe('solar-pro4')
        config = res.config

        // Switch to thinkingmachines -> default model thinkingmachines/Inkling
        res = applyProviderSwitch(config, {
            provider: 'thinkingmachines',
            authPriority: 'byok',
        })
        expect(res.config.activeProvider).toBe('thinkingmachines')
        expect(res.config.activeModel).toBe('thinkingmachines/Inkling')
        config = res.config

        // Switch back to sarvam -> preserves remembered model sarvam-105b
        res = applyProviderSwitch(config, {
            provider: 'sarvam',
            authPriority: 'byok',
        })
        expect(res.config.activeProvider).toBe('sarvam')
        expect(res.config.activeModel).toBe('sarvam-105b')
    })

    it('smoothly switches between xiaomi, xai, and zai with model fallbacks and alias resolution', () => {
        let config: DecemberConfig = {
            activeProvider: 'xai',
            activeModel: 'grok-4.6',
            authPriority: 'byok',
            providers: {
                xai: 'key-xai',
                xiaomi: 'key-xiaomi',
                zai: 'key-zai',
            },
        }

        // Switch to xiaomi via alias 'mimo' -> default model mimo-v2.6-flash
        const targetXiaomi = resolveSwitchTarget(config, 'mimo')
        expect(targetXiaomi).toBeDefined()
        expect(targetXiaomi?.provider).toBe('xiaomi')
        let res = applyProviderSwitch(config, targetXiaomi!)
        expect(res.config.activeProvider).toBe('xiaomi')
        expect(res.config.activeModel).toBe('mimo-v2.6-flash')
        config = res.config

        // Switch to zai via alias 'zhipuai' -> default model glm-5.3-flash
        const targetZai = resolveSwitchTarget(config, 'zhipuai')
        expect(targetZai).toBeDefined()
        expect(targetZai?.provider).toBe('zai')
        res = applyProviderSwitch(config, targetZai!)
        expect(res.config.activeProvider).toBe('zai')
        expect(res.config.activeModel).toBe('glm-5.3-flash')
        config = res.config

        // Switch back to xai -> preserves remembered model grok-4.6
        const targetXai = resolveSwitchTarget(config, 'xai')
        expect(targetXai).toBeDefined()
        expect(targetXai?.provider).toBe('xai')
        res = applyProviderSwitch(config, targetXai!)
        expect(res.config.activeProvider).toBe('xai')
        expect(res.config.activeModel).toBe('grok-4.6')
    })
})
