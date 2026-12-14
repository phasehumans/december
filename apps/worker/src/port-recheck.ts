/**
 * PV5: the listening ports are read when a shell command returns. A dev server that needs a
 * moment to bind is not there yet, and was only seen at the agent's next command. So the
 * ports are read again about 2 s and 6 s after the command. Nothing here ever fails the run.
 */

/** how long after a command the ports are read again */
export const PORT_RECHECK_DELAYS_MS = [2_000, 6_000]

export type SchedulePortRechecks = {
    sessionId: string
    /** false when the session's sandbox is gone or is another one now: the check is skipped */
    isCurrent: () => boolean | Promise<boolean>
    /** reads the ports and tells the tab (updateSandboxListeningPort) */
    check: () => unknown | Promise<unknown>
    /** tests: shorter waits */
    delaysMs?: number[]
}

/** the newest command of each session with checks still to run: older ones are dropped */
const newest = new Map<string, number>()
let counter = 0

/**
 * Reads the ports again after each delay. A newer call for the session (a newer command,
 * with its own first read) drops the checks of the one before it.
 */
export const schedulePortRechecks = (data: SchedulePortRechecks): void => {
    const { sessionId, isCurrent, check, delaysMs = PORT_RECHECK_DELAYS_MS } = data
    counter += 1
    const mine = counter
    newest.set(sessionId, mine)
    delaysMs.forEach((delay, index) => {
        const timer = setTimeout(() => {
            if (newest.get(sessionId) !== mine) return
            if (index === delaysMs.length - 1) newest.delete(sessionId)
            void (async () => {
                try {
                    if (await isCurrent()) await check()
                } catch (error) {
                    console.warn(
                        `[WORKER LISTENER] could not read the ports of ${sessionId} again:`,
                        (error as Error)?.message || error
                    )
                }
            })()
        }, delay)
        // a worker that stops does not wait for these
        timer.unref?.()
    })
}

/** the sessions with a check still to run (tests) */
export const pendingPortRechecks = (): number => newest.size
