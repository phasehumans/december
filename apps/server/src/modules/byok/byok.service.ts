import { BYOK_PROVIDERS, ByokError, isByokProvider, normalizeByokKey } from '@december/providers'
import { decryptText, encryptText } from '@december/shared/crypto'

import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { auditService } from '../audit/audit.service'

import { byokRepository } from './byok.repository'
import {
    buildKeyHint,
    byokUtils,
    cleanModelIds,
    providerName,
    redactKey,
    toCredentialSummary,
    toCredentialView,
    verifyFailureMessage,
} from './byok.utils'

import type {
    AssertOwnKeyUsable,
    CheckKey,
    DeleteCredential,
    ListCredentials,
    RefreshCredential,
    SaveCredential,
} from './byok.types'

// asks the provider whether the key works and which models it serves. every message that
// leaves here has the key taken out, as some providers repeat it in their errors
const checkKey = async (data: CheckKey) => {
    const { provider, apiKey } = data
    let result
    try {
        result = await byokUtils.verifyKey({ provider, apiKey })
    } catch (error) {
        if (error instanceof ByokError) {
            throw new AppError(redactKey({ text: error.message, apiKey }), 400)
        }
        // an unknown failure: do not pass its text on, it may hold the request
        console.error('[BYOK] key check failed:', error instanceof Error ? error.name : 'error')
        throw new AppError(
            `December could not reach ${providerName(provider)} to check the key. Try again.`,
            502
        )
    }
    if (!result.ok) {
        throw new AppError(
            verifyFailureMessage({
                providerName: providerName(provider),
                reason: result.reason,
                ...(result.message ? { message: redactKey({ text: result.message, apiKey }) } : {}),
            }),
            400
        )
    }
    const models = cleanModelIds(result.models)
    const defaultModel = models.includes(result.defaultModel) ? result.defaultModel : models[0]
    if (!defaultModel) {
        throw new AppError(
            verifyFailureMessage({ providerName: providerName(provider), reason: 'no_endpoint' }),
            400
        )
    }
    return { models, defaultModel }
}

const STALE_CREDENTIAL_MS = 24 * 60 * 60 * 1000
const inFlightRefreshes = new Set<string>()

const refreshCredentialInBackground = async (data: RefreshCredential) => {
    const { userId, provider } = data
    const key = `${userId}:${provider}`
    if (inFlightRefreshes.has(key)) return
    inFlightRefreshes.add(key)
    try {
        await refreshCredential({ userId, provider })
    } catch {
        // Intentionally swallowed: background key refresh must not break listing
    } finally {
        inFlightRefreshes.delete(key)
    }
}

const listCredentials = async (data: ListCredentials) => {
    const { userId } = data
    // a key saved for a provider December no longer offers (the old custom provider) stays hidden
    const rows = (await byokRepository.findCredentialsByUser(userId)).filter((row) =>
        isByokProvider(row.provider)
    )
    if (process.env.NODE_ENV !== 'test') {
        const now = Date.now()
        for (const row of rows) {
            if (now - row.verifiedAt.getTime() > STALE_CREDENTIAL_MS) {
                void refreshCredentialInBackground({ userId, provider: row.provider })
            }
        }
    }
    return { providers: BYOK_PROVIDERS, credentials: rows.map(toCredentialView) }
}

const saveCredential = async (data: SaveCredential) => {
    const { userId, provider, apiKey } = data

    if (provider !== 'vertex' && /\s/.test(apiKey.trim())) {
        throw new AppError('api key has characters that are not allowed', 400)
    }

    const rawCredential = apiKey

    let key: string
    try {
        key = normalizeByokKey({ provider, apiKey: rawCredential })
    } catch (error) {
        if (error instanceof ByokError)
            throw new AppError(redactKey({ text: error.message, apiKey: rawCredential }), 400)
        throw error
    }

    const verified = await checkKey({ provider, apiKey: key })
    const row = await byokRepository.upsertCredential({
        userId,
        provider,
        encryptedKey: encryptText({ text: key, keyHex: env.SECRETS_ENC_KEY }),
        keyHint: buildKeyHint(provider, key),
        models: verified.models,
        defaultModel: verified.defaultModel,
        verifiedAt: new Date(),
    })
    await auditService.recordForUser({ userId, action: 'key.created', target: provider })
    return toCredentialView(row)
}

const refreshCredential = async (data: RefreshCredential) => {
    const { userId, provider } = data
    const stored = await byokRepository.findCredentialWithKey(userId, provider)
    if (!stored) throw new AppError(`no ${providerName(provider)} key saved`, 404)

    let key: string
    try {
        key = decryptText({ encryptedText: stored.encryptedKey, keyHex: env.SECRETS_ENC_KEY })
    } catch {
        // a rotated SECRETS_ENC_KEY or a damaged row: the only fix is to save the key again
        throw new AppError(
            `your saved ${providerName(provider)} key cannot be read. add it again`,
            400
        )
    }
    const verified = await checkKey({ provider, apiKey: key })
    const verifiedAt = new Date()
    const isSaved = await byokRepository.updateVerification({
        userId,
        provider,
        encryptedKey: stored.encryptedKey,
        models: verified.models,
        defaultModel: verified.defaultModel,
        verifiedAt,
    })
    if (isSaved) {
        return toCredentialView({
            ...stored,
            models: verified.models,
            defaultModel: verified.defaultModel,
            verifiedAt,
        })
    }

    // the key was replaced or removed during the check: show what is saved now
    const current = await byokRepository.findCredentialSummary(userId, provider)
    if (!current) throw new AppError(`no ${providerName(provider)} key saved`, 404)
    return toCredentialView(current)
}

const deleteCredential = async (data: DeleteCredential) => {
    const { userId, provider } = data
    const deleted = await byokRepository.deleteCredential(userId, provider)
    if (deleted === 0) throw new AppError(`no ${providerName(provider)} key saved`, 404)
    await auditService.recordForUser({ userId, action: 'key.deleted', target: provider })
}

// gate for cloud runs that pay with the user's own key: a key must be saved for the
// provider. The model is not checked against the saved list: the id goes to the provider
// as it was picked, and the provider's own answer says what is wrong when it refuses
const assertOwnKeyUsable = async (data: AssertOwnKeyUsable) => {
    const { userId, provider } = data
    if (!provider) throw new AppError('choose a provider for your own key', 400)
    // a provider December no longer offers (the old custom provider) cannot run
    if (!isByokProvider(provider)) {
        throw new AppError(`${provider} is not a supported provider, pick another one`, 400)
    }
    const credential = await byokRepository.findCredentialSummary(userId, provider)
    if (!credential) {
        throw new AppError(`add your ${providerName(provider)} key in settings first`, 400)
    }
    return toCredentialSummary(credential)
}

export const byokService = {
    listCredentials,
    saveCredential,
    refreshCredential,
    deleteCredential,
    assertOwnKeyUsable,
}
