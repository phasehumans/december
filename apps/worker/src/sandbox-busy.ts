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
