/**
 * The worker's terminal and screen streams (B2, B4, CV-B), as the socket server sends them
 * on. Kept out of socket.ts, so tests read it without a Redis connection.
 */

/** the worker streams that go to one terminal or screen room, or to one socket */
export const WORKER_STREAM_PATTERNS = [
    'session_terminal_status:*',
    'session_terminal_replay:*',
    'session_terminal_shells:*',
    'session_screen_frame:*',
    'session_screen_status:*',
]

type SocketDelivery = { to: string; event: string; payload: unknown }

/** TM2-B: the user's shells of a session, `s1` (Shell 1) to `s4` */
export const TERMINAL_SHELL_ID = /^s[1-4]$/
export const DEFAULT_TERMINAL_SHELL_ID = 's1'
export const TERMINAL_SHELL_ACTIONS = ['create', 'rename', 'clear', 'close'] as const
export type TerminalShellAction = (typeof TERMINAL_SHELL_ACTIONS)[number]

/** a shell id from the web: one of `s1` to `s4`, Shell 1 when none is given, null when bad */
export function readTerminalShellId(value: unknown): string | null {
    if (value === undefined || value === null) return DEFAULT_TERMINAL_SHELL_ID
    return typeof value === 'string' && TERMINAL_SHELL_ID.test(value) ? value : null
}

/** W6: the largest terminal size, in columns or rows, the web may ask for */
export const MAX_TERMINAL_SIZE = 1000

/** W6: a terminal size from the web: a whole number from 1 to 1000, else null */
export function readTerminalSize(value: unknown): number | null {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= MAX_TERMINAL_SIZE
        ? value
        : null
}

/** a shell's process id from the worker: a whole number above 0 */
const isTerminalPid = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * The Redis channel of one shell. Shell 1 keeps the channel of the one shell of before
 * (`<base>:<session>`), so a worker of the last release still serves it; the others add
 * their id (`<base>:<session>:s2`).
 */
export function terminalShellChannel(base: string, sessionId: string, shellId: string): string {
    return shellId === DEFAULT_TERMINAL_SHELL_ID
        ? `${base}:${sessionId}`
        : `${base}:${sessionId}:${shellId}`
}

/**
 * Live output of one shell (`session_terminal_data:<session>[:<shell>]`), to the terminal
 * room of the session, with the shell it came from.
 */
export function toTerminalDataDelivery(channel: string, message: string): SocketDelivery | null {
    const prefix = 'session_terminal_data:'
    if (!channel.startsWith(prefix)) return null
    const [sessionId, shellId = DEFAULT_TERMINAL_SHELL_ID, extra] = channel
        .slice(prefix.length)
        .split(':')
    if (!sessionId || extra !== undefined || !TERMINAL_SHELL_ID.test(shellId)) return null
    return {
        to: `session_terminal:${sessionId}`,
        event: 'TERMINAL_DATA',
        payload: { sessionId, shellId, data: message },
    }
}

/**
 * Where a worker message goes. Status and frames go to the room of the session; the
 * scrollback replay goes only to the socket that just opened the terminal (B4).
 */
export function toSocketDelivery(
    pattern: string,
    channel: string,
    message: string
): SocketDelivery | null {
    const prefix = pattern.replace('*', '')
    const sessionId = channel.slice(prefix.length)
    if (!sessionId) return null
    let parsed: any
    try {
        parsed = JSON.parse(message)
    } catch {
        // Intentionally swallowed: a broken worker message is dropped
        return null
    }
    if (!parsed || typeof parsed !== 'object') return null

    switch (pattern) {
        case 'session_terminal_status:*': {
            if (typeof parsed.status !== 'string') return null
            return {
                to: `session_terminal:${sessionId}`,
                event: 'TERMINAL_STATUS',
                payload: { sessionId, status: parsed.status },
            }
        }
        case 'session_terminal_replay:*': {
            if (typeof parsed.socketId !== 'string' || typeof parsed.data !== 'string') return null
            const shellId = readTerminalShellId(parsed.shellId)
            if (!shellId) return null
            // replay: the web starts the shell's screen over, so a reconnect does not repeat it
            return {
                to: parsed.socketId,
                event: 'TERMINAL_DATA',
                payload: { sessionId, shellId, data: parsed.data, replay: true },
            }
        }
        case 'session_terminal_shells:*': {
            if (!Array.isArray(parsed.shells)) return null
            const shells = parsed.shells
                .filter(
                    (shell: any) =>
                        shell &&
                        typeof shell.id === 'string' &&
                        TERMINAL_SHELL_ID.test(shell.id) &&
                        typeof shell.name === 'string'
                )
                .map((shell: any) => ({
                    id: shell.id,
                    name: shell.name.slice(0, 32),
                    // V5: the shell's process, so the web can tell a program runs in it
                    ...(isTerminalPid(shell.pid) && { pid: shell.pid }),
                }))
            return {
                to: `session_terminal:${sessionId}`,
                event: 'TERMINAL_SHELLS',
                payload: { sessionId, shells },
            }
        }
        case 'session_screen_frame:*': {
            if (typeof parsed.data !== 'string') return null
            return {
                to: `session_screen:${sessionId}`,
                event: 'SCREEN_FRAME',
                payload: {
                    sessionId,
                    data: parsed.data,
                    width: Number(parsed.width) || 0,
                    height: Number(parsed.height) || 0,
                    at: Number(parsed.at) || Date.now(),
                },
            }
        }
        case 'session_screen_status:*': {
            if (typeof parsed.status !== 'string') return null
            return {
                to: `session_screen:${sessionId}`,
                event: 'SCREEN_STATUS',
                payload: { sessionId, status: parsed.status },
            }
        }
        default:
            return null
    }
}
