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

/** E2B said no because the account runs as many computers as its plan allows */
export const isE2bFull = (error: unknown): boolean => {
    if (error instanceof SandboxBusyError) return true
    const name = (error as { name?: string } | null)?.name
    return name === 'RateLimitError'
}

// what the Computer and Terminal tabs say when a start or a resume found no free computer
export const ALL_BUSY_WORDS = 'All computers are busy. Try again in a few minutes.'
export const YOURS_BUSY_WORDS = 'Your computers are busy. Stop another session, then try again.'

/** the words for a full account or a user at their own limit, or null for any other error */
export const busyWordsOf = (error: unknown): string | null => {
    if (!isE2bFull(error)) return null
    const isUserLimit = error instanceof SandboxBusyError && error.scope === 'user'
    return isUserLimit ? YOURS_BUSY_WORDS : ALL_BUSY_WORDS
}
