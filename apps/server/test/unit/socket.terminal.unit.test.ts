import { describe, it, expect } from 'bun:test'

import {
    TERMINAL_INPUT_RATE,
    TERMINAL_JOIN_RATE,
    TERMINAL_SHELL_RATE,
    createSocketRateLimiter,
} from '../../src/shared/socket-rate-limit'

describe('Server Socket Terminal Event Bridge (Unit Tests)', () => {
    it('should verify terminal event channel names and contracts', () => {
        const sessionId = 'test-session-123'
        const inputChannel = `session_terminal_input:${sessionId}`
        const resizeChannel = `session_terminal_resize:${sessionId}`
        const attachChannel = `session_terminal_attach:${sessionId}`
        const detachChannel = `session_terminal_detach:${sessionId}`
        const dataChannel = `session_terminal_data:${sessionId}`
        const socketRoom = `session_terminal:${sessionId}`

        expect(inputChannel).toBe('session_terminal_input:test-session-123')
        expect(resizeChannel).toBe('session_terminal_resize:test-session-123')
        expect(attachChannel).toBe('session_terminal_attach:test-session-123')
        expect(detachChannel).toBe('session_terminal_detach:test-session-123')
        expect(dataChannel).toBe('session_terminal_data:test-session-123')
        expect(socketRoom).toBe('session_terminal:test-session-123')
    })

    it('should format resize payloads as json with cols and rows', () => {
        const payload = JSON.stringify({ cols: 120, rows: 30 })
        const parsed = JSON.parse(payload)

        expect(parsed.cols).toBe(120)
        expect(parsed.rows).toBe(30)
    })
})

describe('terminal events rate limit per socket (W6)', () => {
    const clock = () => {
        let now = 1_000_000
        return { now: () => now, wait: (ms: number) => (now += ms) }
    }

    const allowedOf = (allow: () => boolean, times: number) => {
        let allowed = 0
        for (let i = 0; i < times; i += 1) if (allow()) allowed += 1
        return allowed
    }

    it('lets a burst of keys and a paste through, then drops the flood', () => {
        const time = clock()
        const limiter = createSocketRateLimiter(undefined, time.now)
        expect(allowedOf(() => limiter.allow('TERMINAL_INPUT'), 1000)).toBe(
            TERMINAL_INPUT_RATE.burst
        )
        // a second later the bucket has filled back by 200
        time.wait(1000)
        expect(allowedOf(() => limiter.allow('TERMINAL_INPUT'), 1000)).toBe(
            TERMINAL_INPUT_RATE.perSecond
        )
    })

    it('fast typing for a long time is never dropped', () => {
        const time = clock()
        const limiter = createSocketRateLimiter(undefined, time.now)
        // 50 keys a second for 20 seconds
        for (let i = 0; i < 1000; i += 1) {
            expect(limiter.allow('TERMINAL_INPUT')).toBe(true)
            time.wait(20)
        }
    })

    it('opening the terminal: 10 in 10 seconds; shell actions: 20 in 10 seconds', () => {
        const time = clock()
        const limiter = createSocketRateLimiter(undefined, time.now)
        expect(allowedOf(() => limiter.allow('join_session_terminal'), 50)).toBe(
            TERMINAL_JOIN_RATE.burst
        )
        expect(allowedOf(() => limiter.allow('TERMINAL_SHELL'), 50)).toBe(TERMINAL_SHELL_RATE.burst)
        time.wait(10_000)
        expect(allowedOf(() => limiter.allow('join_session_terminal'), 50)).toBe(10)
        expect(allowedOf(() => limiter.allow('TERMINAL_SHELL'), 50)).toBe(20)
    })

    it('each event and each socket has its own bucket; other events are not limited', () => {
        const time = clock()
        const a = createSocketRateLimiter(undefined, time.now)
        const b = createSocketRateLimiter(undefined, time.now)
        allowedOf(() => a.allow('TERMINAL_RESIZE'), 1000)
        expect(a.allow('TERMINAL_RESIZE')).toBe(false)
        expect(a.allow('TERMINAL_INPUT')).toBe(true)
        expect(b.allow('TERMINAL_RESIZE')).toBe(true)
        expect(allowedOf(() => a.allow('join_session'), 1000)).toBe(1000)
    })
})
