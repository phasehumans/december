import type { ModelRecord } from '@december/shared'

export type VerifyWalletBalance = {
    userId: string
}

export type ProxyChatCompletions = {
    userId: string
    body: any
    res: any
}

export type ReconciledCliMessage = {
    role: 'USER' | 'ASSISTANT' | 'SYSTEM'
    content: string
    blocks?: any
    sequence: number
}

export type ServerProviderResolution = {
    provider: any
    providerName: 'anthropic'
    model: string
}

/** the answer of GET /cli/models */
export type CreditModelList = {
    defaultModel: string
    models: ModelRecord[]
}
