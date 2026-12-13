import { prisma } from '@december/database'
import { readSessionEffort } from '@december/shared'
import { encryptText } from '@december/shared/crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import {
    loadOwnKeyProvider,
    loadWalletProvider,
    OwnKeyUnavailableError,
    runModelConfig,
    WalletUnavailableError,
} from '../../src/llm-source'

import type { LLMProvider } from '@december/providers'

const KEY_HEX = 'c3'.repeat(32)
const ENV_KEY = 'sk-ant-env-key-never-used'

/** a short Anthropic stream: one text block that says "ok" */
const anthropicStream = (model: string) => {
    const events = [
        {
            type: 'message_start',
            message: {
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                model,
                content: [],
                stop_reason: null,
                usage: { input_tokens: 3, output_tokens: 0 },
            },
        },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
    ]
    return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

/** every request the Anthropic API mock received: the key header and the body */
const received: Array<{ apiKey: string | null; body: any }> = []
const server = setupServer(
    http.post('https://api.anthropic.com/v1/messages', async ({ request }) => {
        const body = await request.json()
        received.push({ apiKey: request.headers.get('x-api-key'), body })
        return new HttpResponse(anthropicStream((body as any).model), {
            headers: { 'content-type': 'text/event-stream' },
        })
    })
)

const ask = async (llm: LLMProvider, model: string) => {
    const chunks: any[] = []
    for await (const chunk of llm.stream([{ role: 'user', content: 'hi' }], undefined, 'sys', {
        model,
        thinkingLevel: 'medium',
    })) {
        chunks.push(chunk)
    }
    return chunks
}

const original = {
    credentialFindUnique: prisma.providerCredential.findUnique,
    credentialUpdate: prisma.providerCredential.update,
}
let saved: { encKey?: string; anthropicKey?: string } = {}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())

beforeEach(() => {
    received.length = 0
    saved = {
        encKey: process.env.SECRETS_ENC_KEY,
        anthropicKey: process.env.ANTHROPIC_API_KEY,
    }
    process.env.SECRETS_ENC_KEY = KEY_HEX
    prisma.providerCredential.update = mock(async () => ({})) as any
})

afterEach(() => {
    if (saved.encKey === undefined) delete process.env.SECRETS_ENC_KEY
    else process.env.SECRETS_ENC_KEY = saved.encKey
    if (saved.anthropicKey === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = saved.anthropicKey
    prisma.providerCredential.findUnique = original.credentialFindUnique
    prisma.providerCredential.update = original.credentialUpdate
})

describe('loadWalletProvider: the model of a December credits run', () => {
    it('reads a model with the anthropic/ prefix as the Claude model', () => {
        const wallet = loadWalletProvider({
            model: 'anthropic/claude-opus-5-5',
            apiKey: 'sk-ant-test',
        })
        expect(wallet.model).toBe('claude-opus-5-5')
        expect(wallet.provider).toBe('anthropic')
    })

    it('runs auto, an empty model and a model of only spaces on Claude Opus 5.5', () => {
        for (const model of ['auto', '', '   ', undefined]) {
            expect(loadWalletProvider({ model, apiKey: 'sk-ant-test' }).model).toBe(
                'claude-opus-5-5'
            )
        }
    })

    it('trims spaces around a picked model', () => {
        expect(
            loadWalletProvider({ model: '  claude-haiku-5-5 ', apiKey: 'sk-ant-test' }).model
        ).toBe('claude-haiku-5-5')
    })

    it('runs each of the four wallet models as picked', () => {
        for (const model of [
            'claude-opus-5-5',
            'claude-fable-5-2',
            'claude-sonnet-5-5',
            'claude-haiku-5-5',
        ]) {
            expect(loadWalletProvider({ model, apiKey: 'sk-ant-test' }).model).toBe(model)
        }
    })

    it('refuses a key of only spaces as no key', () => {
        expect(() => loadWalletProvider({ model: 'claude-sonnet-5-5', apiKey: '   ' })).toThrow(
            WalletUnavailableError
        )
    })

    it('refuses a model of another provider with the walletModelRefusal text, naming the model', () => {
        for (const model of [
            'gpt-5.5',
            'openai/gpt-5.5',
            'google/gemini-3.8-flash',
            'llama-3.3-70b',
        ]) {
            const error = (() => {
                try {
                    loadWalletProvider({ model, apiKey: 'sk-ant-test' })
                    return null
                } catch (e) {
                    return e as Error
                }
            })()
            expect(error).toBeInstanceOf(WalletUnavailableError)
            expect(error!.message).toBe(
                `December credits run Claude models only, and "${model}" is not one of them. Pick a Claude model, or add your own key for other providers.`
            )
        }
    })

    it('refuses a Claude id with no price, never swapping it for another Claude model', () => {
        expect(() =>
            loadWalletProvider({ model: 'claude-made-up-9', apiKey: 'sk-ant-test' })
        ).toThrow(WalletUnavailableError)
    })

    it('checks the key before the model: no key fails with the set-up error even for a bad model', () => {
        expect(() => loadWalletProvider({ model: 'gpt-5.5', apiKey: '' })).toThrow(/not set up/)
    })

    it('sends the trimmed December key and the wallet model to the Anthropic API', async () => {
        const wallet = loadWalletProvider({
            model: 'anthropic/claude-opus-5-5',
            apiKey: '  sk-ant-december-key  ',
        })
        const chunks = await ask(wallet.llm, wallet.model)
        expect(chunks.filter((c) => c.type === 'text').map((c) => c.text)).toEqual(['ok'])
        expect(received).toHaveLength(1)
        expect(received[0]!.apiKey).toBe('sk-ant-december-key')
        expect(received[0]!.body.model).toBe('claude-opus-5-5')
    })
})

describe('loadOwnKeyProvider: the user key only, never an env key', () => {
    const savedKey = (text: string) => {
        prisma.providerCredential.findUnique = mock(async () => ({
            encryptedKey: encryptText({ text, keyHex: KEY_HEX }),
            defaultModel: 'claude-sonnet-5-5',
        })) as any
    }

    it('refuses a saved key that decrypts to an empty key, even with an Anthropic key in env', async () => {
        process.env.ANTHROPIC_API_KEY = ENV_KEY
        savedKey('')
        const error = await loadOwnKeyProvider({ userId: 'u1', provider: 'anthropic' }).catch(
            (e) => e
        )
        expect(error).toBeInstanceOf(OwnKeyUnavailableError)
        expect(received).toEqual([])
    })

    it('refuses a saved key of only spaces, even with an Anthropic key in env', async () => {
        process.env.ANTHROPIC_API_KEY = ENV_KEY
        savedKey('   ')
        const error = await loadOwnKeyProvider({ userId: 'u1', provider: 'anthropic' }).catch(
            (e) => e
        )
        expect(error).toBeInstanceOf(OwnKeyUnavailableError)
    })

    it('refuses a Claude plan token saved as an Anthropic key', async () => {
        savedKey('sk-ant-oat01-plan-token')
        const error = await loadOwnKeyProvider({ userId: 'u1', provider: 'anthropic' }).catch(
            (e) => e
        )
        expect(error).toBeInstanceOf(OwnKeyUnavailableError)
        expect(error.message).toContain('Claude plan token')
    })

    it('refuses a provider that is not a byok provider', async () => {
        savedKey('some-key')
        const error = await loadOwnKeyProvider({ userId: 'u1', provider: 'not-a-provider' }).catch(
            (e) => e
        )
        expect(error).toBeInstanceOf(OwnKeyUnavailableError)
    })

    it('sends the user key to Anthropic while env holds December key', async () => {
        process.env.ANTHROPIC_API_KEY = ENV_KEY
        savedKey('sk-ant-api03-user-key')
        const ownKey = await loadOwnKeyProvider({ userId: 'u1', provider: 'anthropic' })
        await ask(ownKey.llm, 'claude-opus-5-5')
        expect(received).toHaveLength(1)
        expect(received[0]!.apiKey).toBe('sk-ant-api03-user-key')
    })
})

// index.ts: jobEffort = readSessionEffort(job.data.effort), passed to the run only when set
describe('the reasoning level of a queued job', () => {
    const levelOfJob = (effort: unknown) => {
        const jobEffort = readSessionEffort(effort)
        return runModelConfig({
            model: 'claude-sonnet-5-5',
            ...(jobEffort ? { effort: jobEffort } : {}),
        }).thinkingLevel
    }

    it('runs a job queued before the change at its old speed: fast is low, deep is high', () => {
        expect(levelOfJob('fast')).toBe('low')
        expect(levelOfJob('deep')).toBe('high')
    })

    it('runs each pickable level as it is', () => {
        for (const level of ['low', 'medium', 'high', 'xhigh', 'max'] as const) {
            expect(levelOfJob(level)).toBe(level)
        }
    })

    it('runs a job with no level, off or junk at medium', () => {
        for (const effort of [undefined, null, '', 'off', 'turbo', 3, { level: 'high' }]) {
            expect(levelOfJob(effort)).toBe('medium')
        }
    })
})
