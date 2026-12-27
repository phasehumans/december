import { CONTINUE_PROMPT } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import {
    createRunTracker,
    handOnWaitingRuns,
    queueContinueRun,
    shutdownRuns,
} from '../../src/run-handoff'

/** a run that ends when `end` is called, or when it is handed off */
const fakeRun = (sessionId: string, endsOnHandOff = true) => {
    let end: () => void = () => {}
    const done = new Promise<void>((resolve) => {
        end = resolve
    })
    const run = {
        sessionId,
        done,
        handedOff: false,
        handOff: () => {
            run.handedOff = true
            if (endsOnHandOff) end()
        },
        end: () => end(),
    }
    return run
}

describe('ST5-B: a worker that shuts down hands its runs on', () => {
    it('forgets a run once it ended', async () => {
        const tracker = createRunTracker()
        const run = fakeRun('s1')
        tracker.track(run)
        expect(tracker.active()).toHaveLength(1)
        run.end()
        await run.done
        await Promise.resolve()
        expect(tracker.active()).toHaveLength(0)
    })

    it('hands on the runs that wait for a free computer at once', async () => {
        const tracker = createRunTracker()
        const waiting = fakeRun('waiting')
        tracker.track(waiting)
        await handOnWaitingRuns({ tracker, settleMs: 1000 })
        expect(waiting.handedOff).toBe(true)
        expect(tracker.active()).toHaveLength(0)
    })

    it('parks waiting questions, waits for the runs, and hands off only the ones still working', async () => {
        const tracker = createRunTracker()
        const quick = fakeRun('quick')
        const slow = fakeRun('slow')
        tracker.track(quick)
        tracker.track(slow)
        let parked = false
        setTimeout(() => quick.end(), 5)

        const result = await shutdownRuns({
            tracker,
            parkQuestions: async () => {
                parked = true
                return 0
            },
            graceMs: 30,
            closeMs: 30,
        })

        expect(parked).toBe(true)
        expect(quick.handedOff).toBe(false)
        expect(slow.handedOff).toBe(true)
        expect(result.handedOff).toBe(1)
    })

    it('does not wait when no run works', async () => {
        const started = Date.now()
        const result = await shutdownRuns({
            tracker: createRunTracker(),
            parkQuestions: async () => 0,
            graceMs: 5_000,
        })
        expect(result.handedOff).toBe(0)
        expect(Date.now() - started).toBeLessThan(1_000)
    })

    it('a run that never closes does not hold the shutdown past the close time', async () => {
        const tracker = createRunTracker()
        const stuck = fakeRun('stuck', false)
        tracker.track(stuck)
        const started = Date.now()
        await shutdownRuns({ tracker, parkQuestions: async () => 0, graceMs: 10, closeMs: 10 })
        expect(stuck.handedOff).toBe(true)
        expect(Date.now() - started).toBeLessThan(1_000)
    })
})

describe('ST5-B: the run that goes on', () => {
    it('saves a Continue message and gives it to the run mark, so the close starts the run', async () => {
        const pushed: any[] = []
        const saved: Array<[string, string]> = []
        const result = await queueContinueRun({
            sessionId: 's1',
            hasWaiting: async () => false,
            store: {
                push: async (data) => {
                    pushed.push(data)
                    return true
                },
            },
            saveMessage: async (sessionId, content) => {
                saved.push([sessionId, content])
                return 12
            },
        })
        expect(result).toBe('queued')
        expect(saved).toEqual([['s1', CONTINUE_PROMPT]])
        expect(pushed).toEqual([
            { sessionId: 's1', item: { prompt: CONTINUE_PROMPT, userMessageSequence: 12 } },
        ])
    })

    it('adds nothing when messages of the user wait: they start the next run', async () => {
        let saved = 0
        const result = await queueContinueRun({
            sessionId: 's1',
            hasWaiting: async () => true,
            store: { push: async () => true },
            saveMessage: async () => {
                saved++
                return 1
            },
        })
        expect(result).toBe('messages-wait')
        expect(saved).toBe(0)
    })
})
