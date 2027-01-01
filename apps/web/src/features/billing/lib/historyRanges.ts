import type { CreditsHistoryParams } from '../api/billing'

// the reads of Usage and of the "spent" line on Billing. Settings reads them before the page
// opens, so the page and the early read must ask for exactly the same thing (S1)

export const SPEND_DAYS = 30

/** the start of the day `days - 1` days ago: a range of whole days that ends today */
export const startOfDays = (days: number, now: number = Date.now()): string => {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    start.setDate(start.getDate() - (days - 1))
    return start.toISOString()
}

/** the time zone of the browser: the days and hours of the chart are in it */
export const browserTimezone = (): string | undefined => {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
    } catch {
        // Intentionally swallowed: with no time zone the server uses the saved one
        return undefined
    }
}

/** the sum under the balance on Billing */
export const recentSpendParams = (): CreditsHistoryParams => ({
    limit: 1,
    offset: 0,
    periodStart: startOfDays(SPEND_DAYS),
})

/** one page of Usage: one row for each session, not one for each model call (G1-A) */
export const usageParams = (data: {
    limit: number
    offset: number
    periodStart: string
}): CreditsHistoryParams => ({
    ...data,
    timezone: browserTimezone(),
    group: 'session',
})

/** what Usage and the history on Billing open with */
export const FIRST_PAGE = { limit: 10, offset: 0 } as const
