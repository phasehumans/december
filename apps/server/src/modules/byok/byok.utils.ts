import {
    BYOK_PROVIDERS,
    buildModelRecords,
    unwrapCredentialApiKey,
    verifyByokKey,
} from '@december/providers'

import type { CredentialRow, CredentialSummary, CredentialView } from './byok.types'
import type { ByokVerifyFailure } from '@december/providers'

export const MAX_KEY_LENGTH = 4096
// a key shorter than this shows no hint: 4 characters of a short key give too much away
export const MIN_KEY_LENGTH_FOR_HINT = 12
// what a saved key keeps of the provider's model list
export const MAX_MODELS = 2000
export const MAX_MODEL_ID_LENGTH = 200
// the part of a provider's error message that goes into our message
export const MAX_PROVIDER_DETAIL_LENGTH = 300

// the provider's display name, for messages ("add your OpenAI key")
export const providerName = (provider: string): string =>
    BYOK_PROVIDERS.find((p) => p.id === provider)?.name || provider

// the model ids December keeps for a key: strings only, no repeats, no very long ids, and a
// cap on the count, so a provider with a huge or odd list cannot fill the row
export const cleanModelIds = (models: unknown): string[] => {
    if (!Array.isArray(models)) return []
    const seen = new Set<string>()
    for (const model of models) {
        if (typeof model !== 'string') continue
        const id = model.trim()
        if (!id || id.length > MAX_MODEL_ID_LENGTH || seen.has(id)) continue
        seen.add(id)
        if (seen.size >= MAX_MODELS) break
    }
    return [...seen]
}

// a stored credential as the client sees it: never the key itself
export const toCredentialSummary = (row: CredentialRow): CredentialSummary => ({
    provider: row.provider,
    keyHint: row.keyHint,
    models: cleanModelIds(row.models),
    defaultModel: row.defaultModel,
    verifiedAt: row.verifiedAt,
    lastUsedAt: row.lastUsedAt,
})

// a saved key with its models as records: the name, the release day, tool support and the
// reasoning levels come from the model details December ships and updates daily. The order
// is the order of the model menu: newest first, models that cannot be picked last
export const toCredentialView = (row: CredentialRow): CredentialView => {
    const summary = toCredentialSummary(row)
    return {
        ...summary,
        modelRecords: buildModelRecords(
            summary.provider,
            summary.models.map((id) => ({ label: id, value: id }))
        ),
    }
}

// last 4 characters of the key part, and nothing for a short key. watsonx/azure/bedrock/cloudflare
// pack extra parts around `:`, and custom wraps `{ apiKey, baseUrl, protocol }`.
export const buildKeyHint = (provider: string, apiKey: string): string => {
    const raw = unwrapCredentialApiKey(apiKey)
    if (provider === 'vertex') {
        try {
            const parsed = JSON.parse(raw)
            const email = typeof parsed?.client_email === 'string' ? parsed.client_email : ''
            return email ? email.slice(0, 12) : ''
        } catch {
            // Intentionally swallowed: non-JSON vertex key falls through
        }
    }
    const keyPart =
        provider === 'watsonx' || provider === 'bedrock'
            ? raw.split(':')[0] || raw
            : provider === 'azure' || provider === 'cloudflare'
              ? raw.split(':').pop() || raw
              : raw
    return keyPart.length >= MIN_KEY_LENGTH_FOR_HINT ? keyPart.slice(-4) : ''
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Takes the key out of a provider's error text. Some providers repeat the key they got (or
 * the request url, which for some holds the key), so the key, its url-encoded form and each
 * part of a watsonx key are replaced before the text reaches a response or a log.
 */
export const redactKey = (data: { text: string; apiKey: string }): string => {
    const { text, apiKey } = data
    const unwrapped = unwrapCredentialApiKey(apiKey)
    const parts = new Set<string>()
    for (const value of [apiKey, unwrapped, ...unwrapped.split(':')]) {
        if (value.length >= 6) {
            parts.add(value)
            parts.add(encodeURIComponent(value))
        }
    }
    let result = text
    // longest first, so a part of the key does not break up the whole key
    for (const part of [...parts].sort((a, b) => b.length - a.length)) {
        result = result.replace(new RegExp(escapeRegExp(part), 'gi'), '[key]')
    }
    return result
}

export const verifyFailureMessage = (data: {
    providerName: string
    reason: ByokVerifyFailure
    message?: string
}): string => {
    const { providerName, reason, message } = data
    const trimmed = message?.trim().slice(0, MAX_PROVIDER_DETAIL_LENGTH)
    const detail = trimmed ? ` (${trimmed})` : ''
    switch (reason) {
        case 'bad_key':
            return `${providerName} rejected this key. Check that you copied the whole key.${detail}`
        case 'forbidden':
            return `${providerName} accepted the key but refused access. Check the key's permissions.${detail}`
        case 'no_credits':
            return `${providerName} says this account has no credits. Add credits with ${providerName}, then try again.${detail}`
        case 'no_endpoint':
            return `December could not list the models for this key. Try again later.${detail}`
        case 'network':
        default:
            return `December could not reach ${providerName} to check the key. Try again.${detail}`
    }
}

// kept on an object so tests can replace the network check
export const byokUtils = {
    verifyKey: verifyByokKey,
}
