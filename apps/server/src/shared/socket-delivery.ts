/**
 * The worker's terminal and screen streams (B2, B4, CV-B), as the socket server sends them
 * on. Kept out of socket.ts, so tests read it without a Redis connection.
 */

/** the worker streams that go to one terminal or screen room, or to one socket */
export const WORKER_STREAM_PATTERNS = [
    'session_terminal_status:*',
    'session_terminal_replay:*',
    'session_screen_frame:*',
    'session_screen_status:*',
]

type SocketDelivery = { to: string; event: string; payload: unknown }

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
            return { to: parsed.socketId, event: 'TERMINAL_DATA', payload: parsed.data }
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
