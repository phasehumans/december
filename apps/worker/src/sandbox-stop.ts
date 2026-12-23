/**
 * The stop of a computer (the `stop` sandbox_control job): delete session, delete account,
 * the sweeps and the admin page. A kill that fails at E2B fails the job, so the queue tries it
 * again (SANDBOX_STOP_RETRY) and nothing says "stopped" about a computer that still runs.
 *
 * Nothing here talks to E2B, redis or the database: the steps are passed in (index.ts).
 */

export interface SandboxStopData {
    /** the row of this session can be gone: the computer is stopped by its own id */
    sessionId?: string
    sandboxId: string
    /** the session stays: its work goes to the task branch before the computer is gone */
    backup: boolean
}

interface SandboxStopTarget {
    sessionId: string
    sandboxId: string
}

export interface SandboxStopDeps {
    /** never throws. a second try finds nothing new to commit, or no computer to open */
    backUp: (data: SandboxStopTarget) => Promise<unknown>
    /** false when the kill failed. a computer that E2B does not know is stopped: true */
    destroy: (data: { sandboxId: string }) => Promise<boolean>
    /** the computer the session has now, null when the row is gone or has none */
    readSandboxId: (sessionId: string) => Promise<string | null>
    /** saves the stopped status and tells the session, when the kill worked */
    sayStopped: (sessionId: string) => Promise<void>
}

export const runSandboxStop = async (
    data: SandboxStopData,
    deps: SandboxStopDeps
): Promise<{ status: 'STOPPED' }> => {
    const { sessionId, sandboxId, backup } = data
    if (backup && sessionId) await deps.backUp({ sessionId, sandboxId })
    if (!(await deps.destroy({ sandboxId }))) {
        throw new Error(`could not stop sandbox ${sandboxId}`)
    }
    if (sessionId) {
        // a retry comes seconds later: the session can have a new computer by then
        const current = await deps.readSandboxId(sessionId)
        if (current === null || current === sandboxId) await deps.sayStopped(sessionId)
    }
    return { status: 'STOPPED' }
}

/** the part of a failed queue job that is read here */
export interface FailedJob {
    data?: { taskType?: unknown; action?: unknown; sandboxId?: unknown; sessionId?: unknown }
    /** set by the queue only when no attempt is left */
    finishedOn?: number | null
}

/** The log line of a stop that failed for good, null for any other failed job or attempt. */
export const lostSandboxLine = (job: FailedJob | undefined): string | null => {
    if (!job?.finishedOn) return null
    const { taskType, action, sandboxId, sessionId } = job.data ?? {}
    if (taskType !== 'sandbox_control' || action !== 'stop' || !sandboxId) return null
    return `[SANDBOX STOP] gave up on sandbox ${sandboxId} (session ${sessionId ?? 'none'}): it may still exist at E2B`
}
