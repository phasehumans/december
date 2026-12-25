/**
 * The work of a session is pushed to its task branch before it can be lost: after a run
 * that was stopped or failed (listener.ts, backUpRunWork) and before an admin stops the
 * sandbox. This file holds the two waits around that push; nothing here reads the
 * database, the sandbox or the network.
 */

import { pausesAfterStop } from '@december/shared'

const STOPPED_RUN_WAIT_MS = 90_000
const STOPPED_RUN_POLL_MS = 500

/**
 * The pause that follows a Stop waits here until the stopped run has ended: the run pushes
 * its work first, and a pause in the middle of that push would cut it off. The run holds
 * the run mark of the session until its end. Returns the owner of the mark at the end of
 * the wait (null: the session has no run), for the check that follows.
 */
export const waitForStoppedRun = async (data: {
    /** the owner of the run mark now, null when the session has no run */
    readMarkOwner: () => Promise<string | null>
    /** the run the stop was for, null when the session had no run */
    stoppedRunId: string | null
    timeoutMs?: number
    pollMs?: number
}): Promise<string | null> => {
    const {
        readMarkOwner,
        stoppedRunId,
        timeoutMs = STOPPED_RUN_WAIT_MS,
        pollMs = STOPPED_RUN_POLL_MS,
    } = data
    const deadline = Date.now() + timeoutMs
    for (;;) {
        const owner = await readMarkOwner()
        // no stopped run, the run has ended, or another run holds the session by now
        if (stoppedRunId === null || owner !== stoppedRunId) return owner
        // a run that does not end (its worker is gone) does not hold the pause for good
        if (Date.now() >= deadline) return owner
        await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
}

/**
 * True when the pause of a sandbox may go on, after the wait for the backup of a stopped run.
 * The pause of the Stop button names its run. Any other pause (the Computer tab, the admin
 * page) waits only while a stopped run closes: a run that works is not waited for here.
 * False when another run holds the session by then.
 */
export const waitToPause = async (data: {
    afterStop: boolean
    stoppedRunId: string | null
    readMarkOwner: () => Promise<string | null>
    isRunClosing: () => Promise<boolean>
    timeoutMs?: number
    pollMs?: number
}): Promise<boolean> => {
    const { afterStop, readMarkOwner, isRunClosing, timeoutMs, pollMs } = data
    let stoppedRunId = data.stoppedRunId
    if (!afterStop) {
        // read before the check: the owner is then the run that closes, never the next one
        stoppedRunId = await readMarkOwner()
        if (!(await isRunClosing())) return true
    }
    const markOwner = await waitForStoppedRun({ stoppedRunId, readMarkOwner, timeoutMs, pollMs })
    return pausesAfterStop({ markOwner, stoppedRunId })
}

/**
 * Before an admin stops a sandbox whose session stays: the work goes to the task branch.
 * It never throws, and a sandbox that cannot be reached is stopped all the same.
 */
export const backUpBeforeStop = async (data: {
    sessionId: string
    /** a handle to the sandbox, null when it cannot be reached */
    openSandbox: () => Promise<any | null>
    backUp: (data: { sessionId: string; sandbox: any }) => Promise<boolean>
}): Promise<boolean> => {
    const { sessionId, openSandbox, backUp } = data
    try {
        const sandbox = await openSandbox()
        if (!sandbox) return false
        return await backUp({ sessionId, sandbox })
    } catch (error) {
        console.warn(`[WORK BACKUP] could not back up session ${sessionId} before a stop:`, error)
        return false
    }
}
