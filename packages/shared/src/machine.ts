/**
 * The session's computer started, woken or paused from the Computer tab, without a prompt
 * (AS1-B, AS2-B, AS4-A, G4). The server and the worker share these Redis keys and shapes.
 */

/**
 * Computers one user can have running at a time (#668), for the server and the worker. The
 * env key MAX_CONCURRENT_SESSIONS_PER_USER overrides it in both.
 */
export const DEFAULT_MAX_RUNNING_COMPUTERS = 3

/** why a start or a resume was refused; the web shows words and a button for each */
export type MachineRefusalCode = 'no_credits' | 'sandbox_limit'

/**
 * Cancel of a start or a resume (AS1-B): the worker skips a start that has not begun, or
 * pauses the computer as soon as it is up. A new start or resume removes it.
 */
export const machineCancelKey = (sessionId: string) => `machine_start_cancel:${sessionId}`
export const MACHINE_CANCEL_TTL_SECONDS = 10 * 60

/** the app ports seen in a session's sandbox, listening now or not (G4) */
export const seenPortsKey = (sessionId: string) => `session_seen_ports:${sessionId}`
export const SEEN_PORTS_TTL_SECONDS = 7 * 24 * 60 * 60
/** at most this many seen ports are kept, the newest first */
export const MAX_SEEN_PORTS = 10

const isPort = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536

/** the saved seen ports, newest first; a broken value is none */
export const readSeenPorts = (raw: string | null | undefined): number[] => {
    if (!raw) return []
    try {
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter(isPort).slice(0, MAX_SEEN_PORTS) : []
    } catch {
        // a broken saved value counts as no ports
        return []
    }
}

/** the ports listening now first, then the ones seen before, without repeats */
export const mergeSeenPorts = (data: { now: number[]; seen: number[] }): number[] => {
    const { now, seen } = data
    return Array.from(new Set([...now.filter(isPort), ...seen.filter(isPort)])).slice(
        0,
        MAX_SEEN_PORTS
    )
}

/**
 * A start or a resume that the Computer tab asked for is queued or under way (set by the
 * server, removed by the worker at the end). Cancel works only while it is there: a
 * computer that starts for a prompt is not the tab's to cancel.
 */
export const machineStartingKey = (sessionId: string) => `machine_starting:${sessionId}`
export const MACHINE_STARTING_TTL_SECONDS = 15 * 60

/**
 * The worker pauses the session's computer now (set when its pause begins, removed when it
 * is PAUSED or the pause failed). The database still says RUNNING then: a screen start or a
 * ticket in that time would run against a sandbox that is going away.
 */
export const machinePausingKey = (sessionId: string) => `machine_pausing:${sessionId}`
export const MACHINE_PAUSING_TTL_SECONDS = 2 * 60

/** an app port of the session for the Computer tab's ⋯ menu (G4) */
export interface AppPort {
    port: number
    /** listening now; false for a port seen before that is not listening now */
    running: boolean
}

/** the ports listening now, then the ones seen before that are not listening now */
export const toAppPorts = (data: { running: number[]; seen: number[] }): AppPort[] => {
    const { running, seen } = data
    const now = Array.from(new Set(running.filter(isPort)))
    const before = seen.filter((port) => isPort(port) && !now.includes(port))
    return [
        ...now.map((port) => ({ port, running: true })),
        ...Array.from(new Set(before)).map((port) => ({ port, running: false })),
    ]
}
