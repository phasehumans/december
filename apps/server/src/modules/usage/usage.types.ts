export type GetCurrentUsage = {
    userId: string
}

export type CheckEnoughCredits = {
    userId: string
    estimatedCostInCents?: number
}

export type HasMinimumBalance = {
    userId: string
    minBalanceInCents?: number
}

export type RecordUsageEvent = {
    userId: string
    model: string
    /** input tokens that were neither written to nor read from the prompt cache */
    inputTokens: number
    outputTokens: number
    /** tokens written to the prompt cache (Anthropic): 1.25x the input price */
    cacheWriteTokens?: number
    /** tokens read from the prompt cache (Anthropic): 0.1x the input price */
    cacheReadTokens?: number
    /** web searches the provider ran, charged per search */
    webSearches?: number
    totalTokens: number
    costInCents?: number
    sessionId?: string
    chatId?: string
    externalRequestId?: string
    metadata?: Record<string, unknown>
}

export type RecordDailyUsage = {
    userId: string
    model: string
    inputTokens: number
    outputTokens: number
    cacheWriteTokens?: number
    cacheReadTokens?: number
    /** groups calls into one usage event per user per UTC day, e.g. 'search-filters' */
    kind: string
}

export type CalculateGenerationCost = {
    modelName: string
    inputTokens: number
    outputTokens: number
    cacheWriteTokens?: number
    cacheReadTokens?: number
    /** web searches the provider ran: $10 per 1,000 on Claude models */
    webSearches?: number
}

export type UsageUser = {
    id: string
    isDeleted: boolean
    createdAt: Date
    creditBalance: number
}

/** usd per 1m tokens, with the cache price, the long prompt price and the search fee */
export type ModelRate = import('@december/shared').ModelRate

/** a charge on the server: the balance in cents before and after it */
export type AlertIfCreditsLow = {
    userId: string
    balanceBefore: number
    balanceAfter: number
    /** the user's alert amount. null: the alert is off (#638) */
    alertCents: number | null
}

/** the same check inside the charge: `tx` is the database transaction of the charge */
export type MarkNewLowBalanceDrop = AlertIfCreditsLow & {
    tx: unknown
}

// spend limits (#638)
export type GetSpendLimitState = {
    userId: string
    /** with a session, its limit is checked too */
    sessionId?: string
    now?: Date
}

/** the limits of a user against the cost so far, and what checkSpendLimits says */
export type SpendLimitCheck = {
    decision: import('@december/shared').SpendLimitDecision
    /** the limit that is reached, with its amount, or null for "ok" */
    kind: import('@december/shared').SpendLimitKind | null
    limitCents: number | null
    sessionSpentCents: number
    daySpentCents: number
    /** the user's day, YYYY-MM-DD in their time zone */
    day: string
}

export type ContinuePastLimit = {
    userId: string
    sessionId: string
    kind: import('@december/shared').SpendLimitKind
    now?: Date
}

export type CheckLimitsAfterCharge = {
    userId: string
    sessionId?: string
}
