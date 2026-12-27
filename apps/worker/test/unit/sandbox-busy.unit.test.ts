import { describe, expect, it } from 'bun:test'

import {
    ALL_BUSY_WORDS,
    busyWordsOf,
    isE2bFull,
    isE2bTooFast,
    isSandboxBusy,
    retryTooFast,
    SandboxBusyError,
    SandboxTooFastError,
    toSandboxBusy,
    YOURS_BUSY_WORDS,
} from '../../src/sandbox-busy'

// the words of E2B (e2b-dev/infra), behind the ones the SDK puts in front of every http 429
const refusal = (words: string) =>
    Object.assign(new Error(`Rate limit exceeded, please try again later - ${words}`), {
        name: 'RateLimitError',
    })
const FULL = refusal(
    "you have reached the maximum number of concurrent E2B sandboxes (10). If you need more, please visit 'https://e2b.dev/docs/billing'"
)
const PARKED = refusal(
    'this project has 0 concurrent sandboxes allocated; allocate capacity to this project to start, resume, or fork sandboxes'
)
const TOO_FAST = refusal('Rate limit exceeded')

describe('what a refusal of E2B says', () => {
    it('tells a full account from requests that come too fast', () => {
        expect([FULL, PARKED, TOO_FAST].map(isE2bFull)).toEqual([true, true, false])
        expect([FULL, PARKED, TOO_FAST].map(isE2bTooFast)).toEqual([false, false, true])
        expect(isE2bFull(new Error('concurrent'))).toBe(false)
        expect(isE2bTooFast(new Error('boom'))).toBe(false)
        expect(isE2bTooFast(null)).toBe(false)
    })

    it('a too fast answer that stays is a wait, not a full account', () => {
        const error = new SandboxTooFastError()
        expect(isSandboxBusy(error)).toBe(true)
        expect(isE2bFull(error)).toBe(false)
        expect(toSandboxBusy(error)).toBe(error)
        expect(toSandboxBusy(FULL)).toBeInstanceOf(SandboxBusyError)
        expect(isE2bFull(toSandboxBusy(FULL))).toBe(true)
    })

    it('has words for the tabs', () => {
        expect(busyWordsOf(FULL)).toBe(ALL_BUSY_WORDS)
        expect(busyWordsOf(new SandboxTooFastError())).toBe(ALL_BUSY_WORDS)
        expect(busyWordsOf(new SandboxBusyError(undefined, true, 'user'))).toBe(YOURS_BUSY_WORDS)
        expect(busyWordsOf(new Error('boom'))).toBeNull()
    })
})

describe('retryTooFast', () => {
    const failing = (error: Error, times: number) => {
        let calls = 0
        const run = async () => {
            calls += 1
            if (calls <= times) throw error
            return 'computer'
        }
        return { run, calls: () => calls }
    }

    it('tries again after a too fast answer', async () => {
        const e2b = failing(TOO_FAST, 2)
        expect(await retryTooFast({ run: e2b.run, waitsMs: [0, 0] })).toBe('computer')
        expect(e2b.calls()).toBe(3)
    })

    it('says too fast once the tries are over, or at a stop', async () => {
        const e2b = failing(TOO_FAST, 9)
        const error = await retryTooFast({ run: e2b.run, waitsMs: [0] }).catch((e) => e)
        expect(error).toBeInstanceOf(SandboxTooFastError)
        expect(e2b.calls()).toBe(2)

        const stopped = failing(TOO_FAST, 9)
        await retryTooFast({ run: stopped.run, isStopped: () => true }).catch(() => {
            // Intentionally swallowed: only the number of calls matters
        })
        expect(stopped.calls()).toBe(1)
    })

    it('throws every other error at once', async () => {
        for (const other of [FULL, new Error('boom')]) {
            const e2b = failing(other, 9)
            expect(await retryTooFast({ run: e2b.run, waitsMs: [0] }).catch((e) => e)).toBe(other)
            expect(e2b.calls()).toBe(1)
        }
    })
})
