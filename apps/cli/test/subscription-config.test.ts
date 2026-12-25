import fs from 'node:fs/promises'

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
    getProviderConfig,
    getAuthStatus,
    hadSavedClaudePlan,
    saveConfig,
    loadConfig,
} from '../src/config'

describe('Subscription Config & Priority Resolution Hierarchy (Unit)', () => {
    let originalEnv: NodeJS.ProcessEnv

    beforeEach(() => {
        originalEnv = { ...process.env }
        delete process.env.CLAUDE_CODE_OAUTH_TOKEN
        delete process.env.COPILOT_TOKEN
    })

    afterEach(() => {
        process.env = originalEnv
        vi.restoreAllMocks()
    })

    it('resolves subscription when authPriority is subscription or default with subscription configured', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                subscriptions: {
                    copilot: {
                        provider: 'copilot',
                        accessToken: 'tid=copilot-session-token',
                        subscriptionType: 'copilot',
                        expiresAt: Date.now() + 3600 * 1000,
                    },
                },
                activeProvider: 'copilot',
                providers: { openai: 'sk-byok-key' },
                decemberToken: 'dec-token',
            })
        })

        const providerConfig = await getProviderConfig()
        expect(providerConfig).toBeDefined()
        expect(providerConfig?.provider).toBe('copilot')
        expect(providerConfig?.authMethod).toBe('subscription')
        expect(providerConfig?.apiKey).toBe('tid=copilot-session-token')
    })

    it('respects authPriority: byok over subscription', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                authPriority: 'byok',
                subscriptions: {
                    copilot: {
                        provider: 'copilot',
                        accessToken: 'tid=copilot-token',
                        subscriptionType: 'copilot',
                    },
                },
                activeProvider: 'anthropic',
                providers: { anthropic: 'sk-ant-byok-key' },
            })
        })

        const providerConfig = await getProviderConfig()
        expect(providerConfig?.authMethod).toBe('byok')
        expect(providerConfig?.provider).toBe('anthropic')
        expect(providerConfig?.apiKey).toBe('sk-ant-byok-key')
    })

    it('resolves BYOK for OpenAI when activeProvider is openai and codex subscription exists', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                authPriority: 'byok',
                subscriptions: {
                    codex: {
                        provider: 'codex',
                        accessToken: 'sk-openai-oauth-token',
                        subscriptionType: 'chatgpt_plus',
                    },
                },
                activeProvider: 'openai',
                providers: { openai: 'sk-openai-byok-key' },
            })
        })

        const providerConfig = await getProviderConfig()
        expect(providerConfig?.authMethod).toBe('byok')
        expect(providerConfig?.provider).toBe('openai')
        expect(providerConfig?.apiKey).toBe('sk-openai-byok-key')
    })

    it('respects authPriority: december over subscription and byok', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                authPriority: 'december',
                subscriptions: {
                    copilot: { provider: 'copilot', accessToken: 'tid-token' },
                },
                providers: { openai: 'sk-openai' },
                decemberToken: 'dec-token-123',
            })
        })

        const providerConfig = await getProviderConfig()
        expect(providerConfig?.authMethod).toBe('december')
        expect(providerConfig?.provider).toBe('december_proxy')
        expect(providerConfig?.apiKey).toBe('dec-token-123')
    })

    it('getAuthStatus reflects active subscriptions', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                subscriptions: {
                    codex: { provider: 'codex', accessToken: 'tok1' },
                    copilot: { provider: 'copilot', accessToken: 'tok2' },
                },
                providers: { openai: 'sk-openai' },
                authPriority: 'subscription',
            })
        })

        const status = await getAuthStatus()
        expect(status.hasSubscription).toBe(true)
        expect(status.hasByok).toBe(true)
        expect(status.hasDecember).toBe(false)
        expect(status.subscriptions).toEqual(['codex', 'copilot'])
    })

    it('saves config with restricted 0600 file permissions for security', async () => {
        const mkdirSpy = vi.spyOn(fs, 'mkdir').mockResolvedValue(undefined as any)
        const writeFileSpy = vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined as any)
        const chmodSpy = vi.spyOn(fs, 'chmod').mockResolvedValue(undefined as any)

        await saveConfig({
            subscriptions: {
                codex: { provider: 'codex', accessToken: 'sk-secret' },
            },
            providers: {},
        })

        expect(writeFileSpy).toHaveBeenCalled()
        expect(chmodSpy).toHaveBeenCalledWith(expect.stringContaining('config.json'), 0o600)
    })

    it('self-heals missing activeProvider to subscription when no BYOK providers exist', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                subscriptions: {
                    gemini: {
                        provider: 'gemini',
                        accessToken: 'ya29.test-gemini-token',
                        subscriptionType: 'gemini_advanced',
                    },
                },
                providers: {},
            })
        })

        const config = await loadConfig()
        expect(config.activeProvider).toBe('gemini')
        expect(config.authPriority).toBe('subscription')

        const providerConfig = await getProviderConfig()
        expect(providerConfig?.authMethod).toBe('subscription')
        expect(providerConfig?.provider).toBe('gemini')
        expect(providerConfig?.apiKey).toBe('ya29.test-gemini-token')
    })

    it('repairs trailing commas in config.json without wiping credentials', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            // Notice trailing comma after gemini subscription
            return '{\n  "subscriptions": {\n    "gemini": {\n      "provider": "gemini",\n      "accessToken": "ya29.repaired-token",\n    },\n  },\n  "providers": {},\n}'
        })

        const config = await loadConfig()
        expect(config.subscriptions?.gemini?.accessToken).toBe('ya29.repaired-token')
    })

    it('resolves gemini subscription when activeProvider is google or antigravity alias', async () => {
        vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
            if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
            return JSON.stringify({
                activeProvider: 'google',
                subscriptions: {
                    gemini: {
                        provider: 'gemini',
                        accessToken: 'ya29.alias-token',
                        subscriptionType: 'gemini_advanced',
                    },
                },
                providers: {},
            })
        })

        const providerConfig = await getProviderConfig()
        expect(providerConfig?.authMethod).toBe('subscription')
        expect(providerConfig?.provider).toBe('gemini')
        expect(providerConfig?.apiKey).toBe('ya29.alias-token')
    })

    describe('a Claude plan saved by an older version', () => {
        const plan = { provider: 'claude', accessToken: 'sk-ant-oat01-plan' }
        const readsAs = (config: Record<string, unknown>) =>
            vi.spyOn(fs, 'readFile').mockImplementation(async (filePath: any) => {
                if (String(filePath).includes('settings.json')) throw new Error('ENOENT')
                return JSON.stringify(config)
            })

        it('is dropped, and the Anthropic key of the user is used', async () => {
            readsAs({
                authPriority: 'subscription',
                activeProvider: 'claude',
                subscriptions: { claude: plan },
                providers: { openai: 'sk-openai', anthropic: 'sk-ant-api03-key' },
            })
            expect((await loadConfig()).subscriptions).toBeUndefined()
            expect(hadSavedClaudePlan()).toBe(true)
            const provider = await getProviderConfig()
            expect(provider?.provider).toBe('anthropic')
            expect(provider?.authMethod).toBe('byok')
            expect(provider?.apiKey).toBe('sk-ant-api03-key')
        })

        it('leaves another plan, or December credits, to pay', async () => {
            readsAs({
                authPriority: 'subscription',
                activeProvider: 'claude',
                subscriptions: {
                    claude: plan,
                    codex: { provider: 'codex', accessToken: 'codex-token' },
                },
                providers: {},
            })
            expect((await getProviderConfig())?.provider).toBe('codex')

            readsAs({
                authPriority: 'subscription',
                activeProvider: 'claude',
                subscriptions: { claude: plan },
                providers: {},
                decemberToken: 'dec-token',
            })
            expect((await getProviderConfig())?.authMethod).toBe('december')
        })

        it('with nothing else, the user is signed out: the token is never sent', async () => {
            process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-env'
            process.env.ANTHROPIC_AUTH_TOKEN = 'sk-ant-oat01-env'
            readsAs({ activeProvider: 'claude', subscriptions: { claude: plan }, providers: {} })
            expect(await getProviderConfig()).toBeUndefined()
        })

        it('does not touch what the user picked when the plan was not in use', async () => {
            readsAs({
                authPriority: 'byok',
                activeProvider: 'openai',
                activeModel: 'gpt-5.5',
                subscriptions: { claude: plan },
                providers: { openai: 'sk-openai' },
            })
            const config = await loadConfig()
            expect(config.activeProvider).toBe('openai')
            expect(config.activeModel).toBe('gpt-5.5')
            expect(config.authPriority).toBe('byok')
        })
    })
})
