/**
 * The pause of a computer (the `pause` sandbox_control job): Stop and Stop all, the Computer
 * tab and the admin page. A pause that fails at E2B is tried again two times, seconds apart.
 * When every try fails the job fails: the session stays saved as running, because its
 * computer still runs, and the idle sweeper pauses it later.
 *
 * Nothing here talks to E2B, redis or the database: the steps are passed in (index.ts).
 */

/** the waits before the second and the third try */
const PAUSE_RETRY_DELAYS_MS = [2_000, 5_000]

export interface SandboxPauseData {
    sessionId: string
    /** the computer the pause was asked for */
    sandboxId?: string
}

export interface SandboxPauseDeps {
    /** false when the pause failed at E2B. never throws */
    pause: (data: SandboxPauseData) => Promise<boolean>
    /** the computer the session has now and its saved status, null when the row is gone */
    readSandbox: (
        sessionId: string
    ) => Promise<{ vmId: string | null; sandboxStatus: string | null } | null>
    /** the run that holds the session now, null when it has none */
    readMarkOwner: (sessionId: string) => Promise<string | null>
    sleep?: (ms: number) => Promise<void>
}

export type SandboxPauseResult = { status: 'PAUSED' } | { status: 'SKIPPED'; reason: string }

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * True while a new try is still what the user asked for: the session runs the same computer,
 * and no run holds it. A prompt sent after the first try must not get its computer paused.
 */
const isStillWanted = async (data: SandboxPauseData, deps: SandboxPauseDeps): Promise<boolean> => {
    const { sessionId, sandboxId } = data
    const saved = await deps.readSandbox(sessionId)
    if (saved?.sandboxStatus !== 'RUNNING') return false
    if (sandboxId && saved.vmId !== sandboxId) return false
    return (await deps.readMarkOwner(sessionId)) === null
}

export const runSandboxPause = async (
    data: SandboxPauseData,
    deps: SandboxPauseDeps
): Promise<SandboxPauseResult> => {
    const { sessionId, sandboxId } = data
    const { pause, sleep = defaultSleep } = deps
    if (await pause(data)) return { status: 'PAUSED' }
    for (const delayMs of PAUSE_RETRY_DELAYS_MS) {
        await sleep(delayMs)
        if (!(await isStillWanted(data, deps))) {
            return { status: 'SKIPPED', reason: 'the session is in use again' }
        }
        if (await pause(data)) return { status: 'PAUSED' }
    }
    throw new Error(`could not pause sandbox ${sandboxId ?? 'none'} (session ${sessionId})`)
}
