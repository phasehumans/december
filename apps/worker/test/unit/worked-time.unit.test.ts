import { describe, expect, it } from 'bun:test'

import { workedTime, type WorkedTimeDb } from '../../src/worked-time'

// #672: the time the agent worked, kept on the session row. a row in memory stands for it
const createRow = () => {
    const row = { workedMs: 0, runStartedAt: null as Date | null }
    let fail = false
    const db: WorkedTimeDb = {
        session: {
            updateMany: async ({ where, data }) => {
                if (fail) throw new Error('the database is away')
                const wanted = where.runStartedAt
                if (wanted instanceof Date && row.runStartedAt?.getTime() !== wanted.getTime()) {
                    return { count: 0 }
                }
                row.runStartedAt = data.runStartedAt
                row.workedMs += data.workedMs?.increment ?? 0
                return { count: 1 }
            },
            findUnique: async () => ({ runStartedAt: row.runStartedAt }),
        },
    }
    return { row, db, failNext: (value: boolean) => (fail = value) }
}

const T0 = Date.UTC(2026, 11, 25, 10, 0, 0)
const MIN = 60_000
let count = 0
const newId = () => `worked-time-${(count += 1)}`

describe('worked time of a cloud session', () => {
    it('a run that ends adds its time, once', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        expect(row).toEqual({ workedMs: 0, runStartedAt: new Date(T0) })

        await workedTime.end({ sessionId, db, now: T0 + 3 * MIN })
        expect(row).toEqual({ workedMs: 3 * MIN, runStartedAt: null })

        // the listener ends a stopped run at the stop and again at its last write
        await workedTime.end({ sessionId, db, now: T0 + 9 * MIN })
        expect(row.workedMs).toBe(3 * MIN)
    })

    it('the runs of a session add up, and the time between them does not count', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.end({ sessionId, db, now: T0 + 2 * MIN })
        await workedTime.start({ sessionId, db, now: T0 + 60 * MIN })
        await workedTime.end({ sessionId, db, now: T0 + 65 * MIN })
        expect(row).toEqual({ workedMs: 7 * MIN, runStartedAt: null })
    })

    it('an end with no start adds nothing', async () => {
        const { row, db } = createRow()
        await workedTime.end({ sessionId: newId(), db, now: T0 })
        expect(row).toEqual({ workedMs: 0, runStartedAt: null })
    })

    it('the wait for an answer does not count', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.pause({ sessionId, db, now: T0 + MIN })
        // the list has nothing to count up during the wait
        expect(row).toEqual({ workedMs: MIN, runStartedAt: null })

        await workedTime.resume({ sessionId, db, now: T0 + 5 * MIN })
        expect(row.runStartedAt).toEqual(new Date(T0 + 5 * MIN))
        await workedTime.end({ sessionId, db, now: T0 + 7 * MIN })
        expect(row).toEqual({ workedMs: 3 * MIN, runStartedAt: null })
    })

    it('a question that parks ends the run: nothing counts after it', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.pause({ sessionId, db, now: T0 + MIN })
        await workedTime.end({ sessionId, db, now: T0 + 6 * MIN })
        // an answer that settles after the end starts nothing
        await workedTime.resume({ sessionId, db, now: T0 + 7 * MIN })
        expect(row).toEqual({ workedMs: MIN, runStartedAt: null })
    })

    it('a resume with no wait changes nothing', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.resume({ sessionId, db, now: T0 + MIN })
        expect(row.runStartedAt).toEqual(new Date(T0))
        await workedTime.end({ sessionId, db, now: T0 + 2 * MIN })
        expect(row.workedMs).toBe(2 * MIN)
    })

    it('a lost run counts up to the time the sweeper ended it, and no longer', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        // the worker is gone. the sweeper ends the run 4 minutes after its start
        await workedTime.endLost({ sessionId, db, now: T0 + 4 * MIN })
        expect(row).toEqual({ workedMs: 4 * MIN, runStartedAt: null })

        // a second sweep, and the old worker if it only lost redis, add nothing
        await workedTime.endLost({ sessionId, db, now: T0 + 50 * MIN })
        await workedTime.end({ sessionId, db, now: T0 + 90 * MIN })
        expect(row).toEqual({ workedMs: 4 * MIN, runStartedAt: null })
    })

    it('a run that starts while an old start is still set does not count twice', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        // an old run that nobody ended: its start is a day old
        row.runStartedAt = new Date(T0 - 24 * 60 * MIN)
        row.workedMs = 10 * MIN

        await workedTime.start({ sessionId, db, now: T0 })
        expect(row.runStartedAt).toEqual(new Date(T0))
        await workedTime.end({ sessionId, db, now: T0 + 2 * MIN })
        // the day in between is not known and is not counted
        expect(row).toEqual({ workedMs: 12 * MIN, runStartedAt: null })
    })

    it('the end of an old run does not end the run that started after it', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        // the sweeper ended it, and another worker started the next run
        await workedTime.endLost({ sessionId, db, now: T0 + 3 * MIN })
        row.runStartedAt = new Date(T0 + 10 * MIN)

        await workedTime.end({ sessionId, db, now: T0 + 11 * MIN })
        expect(row).toEqual({ workedMs: 3 * MIN, runStartedAt: new Date(T0 + 10 * MIN) })
    })

    it('a database that fails does not break the run', async () => {
        const { row, db, failNext } = createRow()
        const sessionId = newId()
        failNext(true)
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.end({ sessionId, db, now: T0 + MIN })
        failNext(false)
        expect(row).toEqual({ workedMs: 0, runStartedAt: null })
    })

    it('a clock that went back adds no negative time', async () => {
        const { row, db } = createRow()
        const sessionId = newId()
        await workedTime.start({ sessionId, db, now: T0 })
        await workedTime.end({ sessionId, db, now: T0 - MIN })
        expect(row).toEqual({ workedMs: 0, runStartedAt: null })
    })
})
