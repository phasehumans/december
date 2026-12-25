/**
 * The time the agent worked in a session (#672).
 *
 * Two columns on the session row. `workedMs` is the sum of the parts that ended.
 * `runStartedAt` is the start of the part that is counted now, so a list can count up by
 * itself. A part starts when the agent of a run starts. It ends with the run: a normal end,
 * a stop, an error, a limit, or a shutdown of the worker. It also ends while the agent waits
 * for an answer of the user, and starts again with the answer: a wait is not work.
 *
 * Each end adds its part only if the row still holds the start that this worker wrote, so no
 * part counts twice. A start replaces an old start that nobody ended: that time is not known,
 * and it is not counted. The sweeper ends the part of a run whose worker is gone
 * (lost-run-sweeper.ts).
 */
import { prisma } from '@december/database'

/** the session calls that the clock makes; tests pass their own */
export interface WorkedTimeDb {
    session: {
        updateMany: (args: {
            where: { id: string; runStartedAt?: Date | { not: null } }
            data: { runStartedAt: Date | null; workedMs?: { increment: number } }
        }) => Promise<{ count: number }>
        findUnique: (args: {
            where: { id: string }
            select: { runStartedAt: true }
        }) => Promise<{ runStartedAt: Date | null } | null>
    }
}

interface ClockOptions {
    sessionId: string
    now?: number
    db?: WorkedTimeDb
}

/** the runs of this worker: the start it wrote, or null while the run waits for an answer */
const open = new Map<string, Date | null>()

const writeStart = async (data: ClockOptions): Promise<void> => {
    const { sessionId, now = Date.now(), db = prisma as unknown as WorkedTimeDb } = data
    const startedAt = new Date(now)
    open.set(sessionId, startedAt)
    try {
        await db.session.updateMany({ where: { id: sessionId }, data: { runStartedAt: startedAt } })
    } catch (error) {
        // the time of this part is not counted; the run goes on
        console.warn(`[WORKED TIME] could not save the start of ${sessionId}`, error)
    }
}

/** adds the part that `startedAt` began, when the row still holds that start */
const writeEnd = async (data: ClockOptions & { startedAt: Date }): Promise<void> => {
    const { sessionId, startedAt, now = Date.now(), db = prisma as unknown as WorkedTimeDb } = data
    try {
        await db.session.updateMany({
            where: { id: sessionId, runStartedAt: startedAt },
            data: {
                runStartedAt: null,
                workedMs: { increment: Math.max(0, now - startedAt.getTime()) },
            },
        })
    } catch (error) {
        // the next start replaces the start that stays: its time is not counted
        console.warn(`[WORKED TIME] could not save the end of ${sessionId}`, error)
    }
}

/** the agent of a run starts */
const start = async (data: ClockOptions): Promise<void> => writeStart(data)

/** the run is over. a second call, and a call for a run that never started, do nothing */
const end = async (data: ClockOptions): Promise<void> => {
    const startedAt = open.get(data.sessionId)
    open.delete(data.sessionId)
    if (startedAt) await writeEnd({ ...data, startedAt })
}

/** the agent asked the user and waits: the time until the answer is not work */
const pause = async (data: ClockOptions): Promise<void> => {
    const startedAt = open.get(data.sessionId)
    if (!startedAt) return
    open.set(data.sessionId, null)
    await writeEnd({ ...data, startedAt })
}

/** the wait is over and the run goes on. nothing for a run that ended in the wait */
const resume = async (data: ClockOptions): Promise<void> => {
    if (open.get(data.sessionId) !== null) return
    await writeStart(data)
}

/**
 * The run of a worker that is gone: its part ends now, at the time the sweeper ends the run.
 * The real end is not known. It is at most a few minutes earlier, and the part does not count
 * on after this.
 */
const endLost = async (data: ClockOptions): Promise<void> => {
    const { sessionId, now = Date.now(), db = prisma as unknown as WorkedTimeDb } = data
    const row = await db.session.findUnique({
        where: { id: sessionId },
        select: { runStartedAt: true },
    })
    if (!row?.runStartedAt) return
    await db.session.updateMany({
        where: { id: sessionId, runStartedAt: row.runStartedAt },
        data: {
            runStartedAt: null,
            workedMs: { increment: Math.max(0, now - row.runStartedAt.getTime()) },
        },
    })
}

export const workedTime = { start, end, pause, resume, endLost }
