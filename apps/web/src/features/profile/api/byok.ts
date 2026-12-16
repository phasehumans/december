import type { ModelRecord } from '@december/shared/model-record'

import { apiRequest } from '@/shared/api/client'

export type ByokProvider = {
    id: string
    name: string
    keyUrl: string
    keyHint?: string
}

/** a saved key. The key itself never comes back from the server, only its last 4 characters. */
export type ByokCredential = {
    provider: string
    keyHint: string
    models: string[]
    /** the models as records, in menu order: name, release day, tools, reasoning levels */
    modelRecords?: ModelRecord[]
    defaultModel: string
    verifiedAt: string
    lastUsedAt: string | null
}

/** the models of a saved key as records. An older server sends the ids only */
export const credentialRecords = (credential: ByokCredential): ModelRecord[] =>
    credential.modelRecords ?? credential.models.map((id) => ({ label: id, value: id }))

export type ByokList = {
    providers: ByokProvider[]
    credentials: ByokCredential[]
}

const list = () => apiRequest<ByokList>('/byok')

const save = (
    provider: string,
    apiKey: string,
    extra?: { baseUrl?: string; protocol?: 'openai' | 'anthropic' }
) =>
    apiRequest<{ credential: ByokCredential }>(`/byok/${encodeURIComponent(provider)}`, {
        method: 'PUT',
        body: JSON.stringify({
            apiKey,
            ...(extra?.baseUrl ? { baseUrl: extra.baseUrl } : {}),
            ...(extra?.protocol ? { protocol: extra.protocol } : {}),
        }),
    })

const refresh = (provider: string) =>
    apiRequest<{ credential: ByokCredential }>(`/byok/${encodeURIComponent(provider)}/refresh`, {
        method: 'POST',
    })

const remove = (provider: string) =>
    apiRequest<null>(`/byok/${encodeURIComponent(provider)}`, { method: 'DELETE' })

export const byokAPI = {
    list,
    save,
    refresh,
    remove,
}
