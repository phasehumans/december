/**
 * Helpers of the run charge (listener.ts chargeRunUsage), usage review R1-R7.
 */

const RETRY_DELAY_MS = 500

/** Prisma's unique constraint error: this call's id is already charged */
const isDuplicate = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002'

/**
 * Runs one charge. A charge whose call id is already saved is skipped (a second delivery of
 * the same usage). Any other failure is tried once more before it fails: a lost charge is
 * model work nobody pays for. true when this call charged.
 */
export const chargeOnce = async (
    charge: () => Promise<unknown>,
    delayMs: number = RETRY_DELAY_MS
): Promise<boolean> => {
    try {
        await charge()
        return true
    } catch (error) {
        if (isDuplicate(error)) return false
        console.warn('[WORKER LISTENER] a usage charge failed, trying once more:', error)
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    try {
        await charge()
        return true
    } catch (error) {
        if (isDuplicate(error)) return false
        throw error
    }
}

/**
 * What a usage row keeps beside its tokens: the kind of call (no kind is the run's own
 * answer), the subagent, an estimate mark, web searches and cache tokens. The usage list
 * groups and splits a session's cost by these. null when there is nothing to keep.
 */
export const usageEventMetadata = (data: {
    event: Record<string, unknown>
    cacheWriteTokens: number
    /** the part of cacheWriteTokens charged at the 1-hour price */
    cacheWrite1hTokens?: number
    cacheReadTokens: number
    webSearches: number
}): Record<string, string | number | boolean> | null => {
    const { event, cacheWriteTokens, cacheWrite1hTokens, cacheReadTokens, webSearches } = data
    const kind = typeof event.kind === 'string' && event.kind !== 'agent' ? event.kind : undefined
    const subagentId =
        typeof event.subagentId === 'string' && event.subagentId ? event.subagentId : undefined
    const metadata: Record<string, string | number | boolean> = {
        ...(kind ? { kind } : {}),
        ...(subagentId ? { subagentId } : {}),
        ...(event.estimated === true ? { estimated: true } : {}),
        ...(webSearches ? { webSearches } : {}),
        ...(cacheWriteTokens || cacheReadTokens ? { cacheWriteTokens, cacheReadTokens } : {}),
        ...(cacheWrite1hTokens ? { cacheWrite1hTokens } : {}),
    }
    return Object.keys(metadata).length > 0 ? metadata : null
}
