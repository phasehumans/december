import { prisma } from '@december/database'
import {
    anthropicProvider,
    BYOK_PROVIDERS,
    ByokError,
    createByokProvider,
    getModelDetails,
} from '@december/providers'
import {
    DEFAULT_REASONING_LEVEL,
    resolveWalletModel,
    WALLET_PROVIDER,
    walletModelRefusal,
} from '@december/shared'
import { decryptText } from '@december/shared/crypto'

import type { LLMProvider } from '@december/providers'
import type { SessionEffort } from '@december/shared'

/**
 * How a cloud run pays for model tokens. CREDITS uses december's Anthropic key and the
 * user's wallet: December credits run on Anthropic only. OWN_KEY uses the user's saved key: it is loaded and decrypted here,
 * kept in memory only, and never put in job data, logs or the sandbox.
 */
export type BillingSource = 'CREDITS' | 'OWN_KEY'

export const normalizeBillingSource = (value: unknown): BillingSource =>
    value === 'OWN_KEY' ? 'OWN_KEY' : 'CREDITS'

export class OwnKeyUnavailableError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'OwnKeyUnavailableError'
    }
}

// same rules as SECRETS_ENC_KEY in apps/server/src/env.ts, so a key the server saved can
// always be read here: a development default outside production, a real key in production
const DEV_SECRETS_ENC_KEY = '0'.repeat(64)

export const resolveSecretsEncKey = (): string | undefined => {
    const configured = process.env.SECRETS_ENC_KEY?.trim()
    if (process.env.NODE_ENV === 'production') {
        return configured && configured !== DEV_SECRETS_ENC_KEY ? configured : undefined
    }
    return configured || DEV_SECRETS_ENC_KEY
}

const providerName = (provider: string) =>
    BYOK_PROVIDERS.find((p) => p.id === provider)?.name || provider

export type OwnKeyClient = {
    llm: LLMProvider
    /** the model the key was checked with; used when a run names no model */
    defaultModel: string
}

export const loadOwnKeyProvider = async (data: {
    userId?: string
    provider?: string
}): Promise<OwnKeyClient> => {
    const { userId, provider } = data
    if (!userId || !provider) {
        throw new OwnKeyUnavailableError('Pick a model from your own keys to run on your key.')
    }

    const credential = await prisma.providerCredential.findUnique({
        where: { userId_provider: { userId, provider } },
        select: { encryptedKey: true, defaultModel: true },
    })
    if (!credential) {
        throw new OwnKeyUnavailableError(
            `Your ${providerName(provider)} key is no longer saved. Add it again in Settings, Model keys.`
        )
    }

    const keyHex = resolveSecretsEncKey()
    if (!keyHex) {
        throw new OwnKeyUnavailableError('Own keys are not configured on this server.')
    }

    let apiKey: string
    try {
        apiKey = decryptText({ encryptedText: credential.encryptedKey, keyHex })
    } catch {
        throw new OwnKeyUnavailableError(
            `Your saved ${providerName(provider)} key cannot be read. Add it again in Settings, Model keys.`
        )
    }

    let client: LLMProvider
    try {
        client = createByokProvider({ provider, apiKey })
    } catch (error) {
        if (error instanceof ByokError) throw new OwnKeyUnavailableError(error.message)
        throw error
    }

    prisma.providerCredential
        .update({
            where: { userId_provider: { userId, provider } },
            data: { lastUsedAt: new Date() },
        })
        .catch(() => {
            // Intentionally swallowed: lastUsedAt is informational only
        })

    return { llm: client, defaultModel: credential.defaultModel }
}

/**
 * True when the run keeps its conversation in Anthropic's prompt cache for 1 hour, not 5
 * minutes, so a user who reads the result and answers later does not pay for the whole
 * conversation again. Only a session a person writes in, on December credits: a free plan
 * run is one run, and a GitHub run is answered hours later. LONG_PROMPT_CACHE=off turns it
 * off.
 */
export const usesLongPromptCache = (data: {
    source?: BillingSource
    freePlan: boolean
    githubRun: boolean
}): boolean =>
    data.source === 'CREDITS' &&
    !data.freePlan &&
    !data.githubRun &&
    process.env.LONG_PROMPT_CACHE?.trim().toLowerCase() !== 'off'

export class WalletUnavailableError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'WalletUnavailableError'
    }
}

export type WalletClient = { llm: LLMProvider; model: string; provider: string }

/**
 * The model client of a December credits run: Anthropic with December's key, never
 * another provider and never a fallback. The model is the Claude model the user picked,
 * else the default (Claude Sonnet 5.5). Throws when the key is missing or the model is
 * not a Claude model, so the run fails with a clear error instead of a fake answer.
 */
export const loadWalletProvider = (data: { model?: string; apiKey?: string }): WalletClient => {
    const { model, apiKey } = data
    const key = apiKey?.trim()
    if (!key) {
        throw new WalletUnavailableError(
            'December credits are not set up on this server (no Anthropic key). Use your own key, or try again later.'
        )
    }
    // a job with no model runs the default. a model of another provider is refused, never
    // swapped for a Claude model
    const walletModel = resolveWalletModel(model)
    if (!walletModel) throw new WalletUnavailableError(walletModelRefusal(String(model)))
    return {
        llm: anthropicProvider(undefined, key),
        model: walletModel,
        provider: WALLET_PROVIDER,
    }
}

// agent-loop error codes that mean the user's key itself failed
const KEY_FAILURE_CODES: Record<string, 'bad_key' | 'forbidden' | 'no_credits'> = {
    BAD_KEY: 'bad_key',
    FORBIDDEN: 'forbidden',
    NO_CREDITS: 'no_credits',
}

/**
 * Marks key failures on an own-key run as BYOK_KEY_FAILED, so the web app can offer
 * "switch to december credits". The run is never switched automatically.
 */
export async function* tagOwnKeyErrors(
    stream: AsyncIterable<{ data: string }>,
    provider: string
): AsyncGenerator<{ data: string }> {
    for await (const event of stream) {
        let parsed: any
        try {
            parsed = JSON.parse(event.data)
        } catch {
            yield event
            continue
        }
        const keyFailure =
            parsed?.type === 'AgentError' ? KEY_FAILURE_CODES[parsed.code] : undefined
        if (!keyFailure) {
            yield event
            continue
        }
        yield {
            data: JSON.stringify({
                ...parsed,
                code: 'BYOK_KEY_FAILED',
                keyFailure,
                provider,
                billingSource: 'OWN_KEY',
            }),
        }
    }
}

export interface RunModelConfig {
    model: string
    /** the reasoning level the user picked (low to max). a run started without one has none */
    effort?: SessionEffort
    /** the provider of the run, to read the reasoning levels its model details state */
    provider?: string
    /** what pays for the run: an error then says the right next step */
    source?: BillingSource
}

/**
 * The model and the reasoning level of a run, for the agent. The level is the agent's own
 * `thinkingLevel`: the agent loop sets the level of each model call from it, so a level
 * that is only in `modelOptions` never reaches the model. A model with no reasoning
 * control runs in standard mode (the loop turns the level off), as in the cli. A run
 * with no level (the github app) runs at medium.
 */
export const runModelConfig = (data: RunModelConfig) => {
    const { model, effort, provider, source } = data
    const thinkingLevel = effort ?? DEFAULT_REASONING_LEVEL
    // the levels the model details state for the model: the agent loop then sends the
    // picked level as it is (or the nearest one the model has), as the terminal does
    const reasoningLevels = provider ? getModelDetails(provider, model)?.levels : undefined
    return {
        modelOptions: {
            model,
            thinkingLevel,
            ...(reasoningLevels ? { reasoningLevels } : {}),
            // what the agent loop needs to write the text of a failed model call
            modelFacts: {
                surface: 'web',
                ...(provider ? { name: getModelDetails(provider, model)?.name } : {}),
                ...(source ? { source: source === 'OWN_KEY' ? 'key' : 'credits' } : {}),
            },
        },
        thinkingLevel,
    }
}
