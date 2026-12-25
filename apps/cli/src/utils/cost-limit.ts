import { spendLimitQuestion } from '@december/shared'

import { knownModelRate } from '../agents/session-usage'

/**
 * A spending limit in the terminal (#706): `--max-cost` for a one-prompt run, and the
 * session limit of /settings. A limit holds only when each call costs money at a published
 * price. The cost is the one that /agents shows (SessionUsage).
 */

/** "$5", or "$2.50" when the amount has cents */
export const formatDollars = (usd: number): string =>
    Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`

/** the dollars of a limit ("2", "0.50", "$5"), or undefined when the text is no amount above 0 */
export const parseCostLimit = (raw: unknown): number | undefined => {
    const text = String(raw ?? '')
        .trim()
        .replace(/^\$/, '')
    if (!/^\d+(\.\d+)?$/.test(text)) return undefined
    const usd = Number(text)
    return usd > 0 ? usd : undefined
}

/** why a limit cannot hold for this model and sign-in, or undefined when it can */
export const costLimitProblem = (data: {
    model?: string
    authMethod?: string
}): string | undefined => {
    const { model, authMethod } = data
    // a plan is paid by the month: a call has no cost that a limit can count
    if (authMethod === 'subscription') return 'A linked plan has no cost for each call'
    // a guessed price cannot hold a limit
    if (!knownModelRate(model)) return `The price of ${model || 'the model'} is not known`
    return undefined
}

/**
 * The events of a run are read a moment after the loop sends them. A check of the cost
 * waits one turn of the event loop, so the usage of the last call is counted.
 */
export const usageEventsRead = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export interface SessionCostLimitOptions {
    /** the limit of /settings in dollars. undefined or 0: off */
    limitUsd: () => number | undefined
    sessionId: () => string
    /** the cost of the session in cents. undefined: a call had no price, or a plan pays */
    costCents: (sessionId: string) => number | undefined
    /** the y/n question to the user */
    confirm: (question: string) => Promise<boolean>
}

/**
 * The check before each model call of a session. At the limit it asks the user. A yes
 * raises the limit of this session by the same amount, a no ends the run.
 */
export const createSessionCostLimit = (options: SessionCostLimitOptions) => {
    // what each yes added to the limit, for each session, in cents
    const raisedBy = new Map<string, number>()
    return async (): Promise<{ stop: boolean } | undefined> => {
        const limitUsd = options.limitUsd()
        if (!limitUsd || limitUsd <= 0) return undefined
        await usageEventsRead()
        const sessionId = options.sessionId()
        const cost = options.costCents(sessionId)
        if (cost === undefined) return undefined
        const step = Math.round(limitUsd * 100)
        let limit = step + (raisedBy.get(sessionId) ?? 0)
        if (cost < limit) return undefined
        if (!(await options.confirm(spendLimitQuestion({ kind: 'session', limitCents: limit })))) {
            return { stop: true }
        }
        // one call can cost more than the amount: the next question is above the cost of now
        while (limit <= cost) limit += step
        raisedBy.set(sessionId, limit - step)
        return undefined
    }
}
