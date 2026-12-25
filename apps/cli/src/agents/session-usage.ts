import {
    OFFICIAL_MODEL_RATES,
    costOfTokens,
    pricedModelName,
    readUsageTokens,
    type ModelRate,
} from '@december/shared'

/** one AgentUsage event, as the agent sends it */
export interface UsageEventLike {
    model?: string
    promptTokens?: number
    completionTokens?: number
    cacheCreationInputTokens?: number
    cacheReadInputTokens?: number
    promptTokensExcludeCache?: boolean
    webSearches?: number
}

/** the published price of a model, or undefined: a guessed price would show a wrong cost */
export function knownModelRate(model: string | undefined): ModelRate | undefined {
    if (!model) return undefined
    const name = pricedModelName(model).trim().toLowerCase()
    const stripped = name.includes('/') ? name.split('/').pop()! : name
    return OFFICIAL_MODEL_RATES[name] ?? OFFICIAL_MODEL_RATES[stripped]
}

/**
 * Q5-a: tokens and cost per session, counted while this terminal has the session open. The
 * cost only counts when every call had a published price.
 */
export class SessionUsage {
    private readonly bySession = new Map<
        string,
        { tokens: number; cents: number; unpriced: boolean }
    >()

    add(sessionId: string, event: UsageEventLike): void {
        const tokens = readUsageTokens(event)
        const total =
            tokens.inputTokens +
            tokens.outputTokens +
            tokens.cacheWriteTokens +
            tokens.cacheReadTokens
        if (total <= 0 && tokens.webSearches <= 0) return
        const entry = this.bySession.get(sessionId) ?? { tokens: 0, cents: 0, unpriced: false }
        entry.tokens += total
        const rate = knownModelRate(event.model)
        if (rate) entry.cents += costOfTokens(rate, tokens)
        else entry.unpriced = true
        this.bySession.set(sessionId, entry)
    }

    /** `paysPerToken` is false on a subscription sign-in: no cost is shown then */
    get(
        sessionId: string,
        paysPerToken: boolean
    ): { tokens: number; costCents?: number } | undefined {
        const entry = this.bySession.get(sessionId)
        if (!entry) return undefined
        const priced = paysPerToken && !entry.unpriced
        return { tokens: entry.tokens, ...(priced ? { costCents: entry.cents } : {}) }
    }
}
