import type { ModelRecord } from '@december/shared'

export type CredentialSummary = {
    provider: string
    keyHint: string
    models: string[]
    defaultModel: string
    verifiedAt: Date
    lastUsedAt: Date | null
}

/**
 * A saved key as the settings page and the model menu read it: the summary, and its models
 * as records (name, release day, tools, reasoning levels) in menu order.
 */
export type CredentialView = CredentialSummary & {
    modelRecords: ModelRecord[]
}

export type CredentialRow = {
    provider: string
    keyHint: string
    models: unknown
    defaultModel: string
    verifiedAt: Date
    lastUsedAt: Date | null
}

export type CheckKey = {
    provider: string
    apiKey: string
}

export type ListCredentials = {
    userId: string
}

export type SaveCredential = {
    userId: string
    provider: string
    apiKey: string
    baseUrl?: string
    protocol?: 'openai' | 'anthropic'
}

export type RefreshCredential = {
    userId: string
    provider: string
}

export type DeleteCredential = {
    userId: string
    provider: string
}

export type AssertOwnKeyUsable = {
    userId: string
    provider?: string | null
    model?: string | null
}

export type UpsertCredentialData = {
    userId: string
    provider: string
    encryptedKey: string
    keyHint: string
    models: string[]
    defaultModel: string
    verifiedAt: Date
}

export type UpdateVerificationData = {
    userId: string
    provider: string
    // the key that was checked: the row changes only while it still holds this key
    encryptedKey: string
    models: string[]
    defaultModel: string
    verifiedAt: Date
}
