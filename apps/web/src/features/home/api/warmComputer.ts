import type { BillingSource } from '@/features/home/model-selection'

import { apiRequest } from '@/shared/api/client'

export type WarmComputerInput = {
    repoUrl: string
    provider: 'GITHUB' | 'GITLAB'
    branch?: string
    /** what will pay for the run: an own key needs no credits */
    billingSource: BillingSource
    keyProvider?: string
}

/** asks for a computer with the repository, ready before the prompt is sent */
const warm = (input: WarmComputerInput) =>
    apiRequest<{ queued: boolean }>('/machine/warm', {
        method: 'POST',
        body: JSON.stringify(input),
    })

export const warmComputerAPI = { warm }
