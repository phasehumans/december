import { describe, expect, it } from 'bun:test'

import {
    SCREEN_START_STALE_MS,
    WATCH_AWAKE_MS,
    isStaleStart,
    watchKeepsAwake,
    withEventSessionId,
} from '../../src/modules/screen/screen.utils'

// IM1-B: a watched screen keeps its sandbox awake, for at most an hour after a socket opens
describe('watchKeepsAwake', () => {
    const base = { everyMs: 30_000, lastTouchAt: null }

    it('touches at once, then every 30 s while someone watches', () => {
        expect(watchKeepsAwake({ ...base, now: 1_000_000, openedAt: [1_000_000] })).toBe(true)
        expect(
            watchKeepsAwake({
                ...base,
                now: 1_010_000,
                openedAt: [1_000_000],
                lastTouchAt: 1_000_000,
            })
        ).toBe(false)
        expect(
            watchKeepsAwake({
                ...base,
                now: 1_031_000,
                openedAt: [1_000_000],
                lastTouchAt: 1_000_000,
            })
        ).toBe(true)
    })

    it('stops 60 min after the newest socket opened', () => {
        const opened = 0
        const late = WATCH_AWAKE_MS + 1
        expect(watchKeepsAwake({ ...base, now: late, openedAt: [opened] })).toBe(false)
        // a socket opened later (another tab) counts from its own start
        expect(watchKeepsAwake({ ...base, now: late, openedAt: [opened, 5 * 60_000] })).toBe(true)
        expect(watchKeepsAwake({ ...base, now: late, openedAt: [] })).toBe(false)
    })
})

describe('isStaleStart (Q5)', () => {
    it('is a starting state with no step for longer than a start may take', () => {
        const now = 10_000_000
        expect(isStaleStart({ status: 'starting', at: now - 60_000 }, now)).toBe(false)
        expect(isStaleStart({ status: 'starting', at: now - SCREEN_START_STALE_MS - 1 }, now)).toBe(
            true
        )
        expect(isStaleStart({ status: 'live', at: 0 }, now)).toBe(false)
    })
})

describe('withEventSessionId (Q1)', () => {
    it('names the session of screen and computer events that have none', () => {
        expect(withEventSessionId({ type: 'ScreenStatus', status: 'off' }, 's1')).toEqual({
            type: 'ScreenStatus',
            status: 'off',
            sessionId: 's1',
        })
        expect(withEventSessionId({ type: 'ComputerStep', x: 1 }, 's1')).toMatchObject({
            sessionId: 's1',
        })
        expect(withEventSessionId({ type: 'SandboxStatus' }, 's2')).toMatchObject({
            sessionId: 's2',
        })
    })

    it('names the session of run events too, so another session drops them', () => {
        expect(withEventSessionId({ type: 'AgentEnd', data: { stopped: true } }, 's1')).toEqual({
            type: 'AgentEnd',
            data: { stopped: true },
            sessionId: 's1',
        })
        expect(withEventSessionId({ type: 'GitDiffUpdate', data: {} }, 's2')).toMatchObject({
            sessionId: 's2',
        })
    })

    it('keeps an id that is there, and leaves other values as they are', () => {
        expect(withEventSessionId({ type: 'ScreenSize', sessionId: 'a' }, 'b')).toEqual({
            type: 'ScreenSize',
            sessionId: 'a',
        })
        const untyped = { text: 'hi' }
        expect(withEventSessionId(untyped, 's1')).toBe(untyped)
        expect(withEventSessionId(null, 's1')).toBeNull()
    })
})
