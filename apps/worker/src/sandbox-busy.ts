// L1: the E2B account runs as many computers as its plan allows. no imports here, so the
// pure start code (machine-start.ts) can use it

/**
 * No computer is free: the start waits, or ends with an error. `account`: every computer on the
 * E2B account is in use. `user`: an agent works in every computer this user may run (#668)
 */
export class SandboxBusyError extends Error {
    readonly code = 'SANDBOX_BUSY'
    /** true: our own count (E2B_MAX_RUNNING) is full and no idle computer could pause */
    readonly fromCount: boolean
    readonly scope: 'account' | 'user'
    constructor(
        message = 'every computer on the E2B account is in use',
        fromCount = false,
        scope: 'account' | 'user' = 'account'
    ) {
        super(message)
        this.name = 'SandboxBusyError'
        this.fromCount = fromCount
        this.scope = scope
    }
}

/**
 * E2B still says "too fast" after a few tries. The start waits like one with no free
 * computer, but the account may have room: nothing is paused for it and no admin is told
 */
export class SandboxTooFastError extends SandboxBusyError {
    constructor(message = 'E2B takes no more requests for the moment') {
        super(message)
        this.name = 'SandboxTooFastError'
    }
}

// E2B answers http 429 for both limits, and the SDK makes a RateLimitError of both. Only the
// words differ (e2b-dev/infra, read on 2026-12-27):
// - full: "you have reached the maximum number of concurrent E2B sandboxes (10). ..." and
//   "this project has 0 concurrent sandboxes allocated; ..."
// - too fast: "Rate limit exceeded". The SDK puts "Rate limit exceeded, please try again
//   later" in front of every 429, so those words alone say nothing
const isRateLimitError = (error: unknown): boolean =>
    (error as { name?: string } | null)?.name === 'RateLimitError'

const FULL_WORDS = /\bconcurrent\b/i

/** the account runs as many computers as its plan allows: E2B says so, or our own count */
export const isE2bFull = (error: unknown): boolean => {
    if (error instanceof SandboxTooFastError) return false
    if (error instanceof SandboxBusyError) return true
    return isRateLimitError(error) && FULL_WORDS.test((error as Error).message ?? '')
}

/** E2B said no because the requests come too fast: the account may have room */
export const isE2bTooFast = (error: unknown): boolean =>
    error instanceof SandboxTooFastError || (isRateLimitError(error) && !isE2bFull(error))

/** no computer now, and a start may wait for one */
export const isSandboxBusy = (error: unknown): boolean =>
    error instanceof SandboxBusyError || isE2bFull(error)

/** the refusal as a SandboxBusyError, for the code that makes room or waits */
export const toSandboxBusy = (error: unknown): SandboxBusyError =>
    error instanceof SandboxBusyError
        ? error
        : new SandboxBusyError((error as Error | null)?.message)

/** the waits after a "too fast" answer. E2B starts 1 computer a second on its free plan */
export const TOO_FAST_WAITS_MS = [1000, 2000, 3000, 4000]

/**
 * A call that starts or wakes a computer, tried again a moment after a "too fast" answer.
 * Every other error is thrown at once. A bit of chance in the wait spreads a burst of starts
 */
export const retryTooFast = async <T>(data: {
    run: () => Promise<T>
    waitsMs?: number[]
    /** true once the user stopped the run: no more tries */
    isStopped?: () => boolean
}): Promise<T> => {
    const { run, waitsMs = TOO_FAST_WAITS_MS, isStopped = () => false } = data
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await run()
        } catch (error) {
            if (!isE2bTooFast(error)) throw error
            const waitMs = waitsMs[attempt]
            if (waitMs === undefined || isStopped()) {
                throw new SandboxTooFastError((error as Error).message)
            }
            console.warn(
                `[SandboxBusy] E2B says too fast, trying again: ${(error as Error).message}`
            )
            if (waitMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, waitMs + Math.random() * 1000))
            }
        }
    }
}

// what the Computer and Terminal tabs say when a start or a resume found no free computer
export const ALL_BUSY_WORDS = 'All computers are busy. Try again in a few minutes.'
export const YOURS_BUSY_WORDS = 'Your computers are busy. Stop another session, then try again.'

/** the words for a full account or a user at their own limit, or null for any other error */
export const busyWordsOf = (error: unknown): string | null => {
    if (!isSandboxBusy(error)) return null
    const isUserLimit = error instanceof SandboxBusyError && error.scope === 'user'
    return isUserLimit ? YOURS_BUSY_WORDS : ALL_BUSY_WORDS
}
