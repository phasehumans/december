/**
 * A call to E2B that wakes a paused sandbox, tried again when it fails for a passing
 * reason (a timeout, a network error, a busy E2B). The sandbox and the session's files are
 * still there then, so one failed call must not end the run or put a new empty sandbox in
 * its place. An error that says the sandbox is gone is thrown at once: no try brings it back.
 */

/** the waits before the second and the third try */
export const CONNECT_RETRY_WAITS_MS = [1000, 3000]

export const retryUnlessGone = async <T>(data: {
    run: () => Promise<T>
    /** true for the error of a sandbox that E2B no longer has */
    isGone: (error: unknown) => boolean
    /** true for a refusal (no free computer): the caller waits for one, a try does not help */
    isRefused?: (error: unknown) => boolean
    /** one more try after each wait. empty: one try only */
    waitsMs?: number[]
    onRetry?: (error: unknown, attempt: number) => void
}): Promise<T> => {
    const { run, isGone, isRefused, waitsMs = CONNECT_RETRY_WAITS_MS, onRetry } = data
    let attempt = 0
    for (;;) {
        try {
            return await run()
        } catch (error) {
            if (isGone(error) || isRefused?.(error) || attempt >= waitsMs.length) throw error
            const waitMs = waitsMs[attempt] ?? 0
            attempt += 1
            onRetry?.(error, attempt)
            if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
        }
    }
}
