/**
 * A small per-socket rate limit for the terminal events (W6). Each event has a token
 * bucket: `burst` events at once, then `perSecond` events a second. Kept out of socket.ts,
 * so tests read it without a Redis connection.
 */

export type SocketRateRule = {
    /** the most events at once */
    burst: number
    /** the events a second the bucket fills back by */
    perSecond: number
}

/**
 * Generous for fast typing and a paste (a paste is one TERMINAL_INPUT), strict enough that
 * one socket cannot flood the worker. A key held down is about 30 events a second.
 */
export const TERMINAL_INPUT_RATE: SocketRateRule = { burst: 400, perSecond: 200 }
/** a window drag sends many resizes in a short time */
export const TERMINAL_RESIZE_RATE: SocketRateRule = { burst: 60, perSecond: 30 }
/** new shell, rename, clear, close: 20 in 10 seconds */
export const TERMINAL_SHELL_RATE: SocketRateRule = { burst: 20, perSecond: 2 }
/** opening the terminal: 10 in 10 seconds */
export const TERMINAL_JOIN_RATE: SocketRateRule = { burst: 10, perSecond: 1 }

export const TERMINAL_RATE_RULES: Record<string, SocketRateRule> = {
    TERMINAL_INPUT: TERMINAL_INPUT_RATE,
    TERMINAL_RESIZE: TERMINAL_RESIZE_RATE,
    TERMINAL_SHELL: TERMINAL_SHELL_RATE,
    join_session_terminal: TERMINAL_JOIN_RATE,
}

type Bucket = { tokens: number; at: number }

/**
 * The limit of one socket: `allow(event)` is true when the event may go on. An event with
 * no rule is always allowed.
 */
export const createSocketRateLimiter = (
    rules: Record<string, SocketRateRule> = TERMINAL_RATE_RULES,
    now: () => number = Date.now
) => {
    const buckets = new Map<string, Bucket>()
    const allow = (event: string): boolean => {
        const rule = rules[event]
        if (!rule) return true
        const at = now()
        const bucket = buckets.get(event) ?? { tokens: rule.burst, at }
        const refilled = Math.min(
            rule.burst,
            bucket.tokens + (Math.max(0, at - bucket.at) / 1000) * rule.perSecond
        )
        if (refilled < 1) {
            buckets.set(event, { tokens: refilled, at })
            return false
        }
        buckets.set(event, { tokens: refilled - 1, at })
        return true
    }
    return { allow }
}

export type SocketRateLimiter = ReturnType<typeof createSocketRateLimiter>
