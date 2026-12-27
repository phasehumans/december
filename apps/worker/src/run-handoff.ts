/**
 * A worker that shuts down (a deploy, a restart) hands its runs on (ST5-B).
 *
 * The runs are tracked while they work. On SIGTERM the worker takes no new job, a question
 * that waits for its answer parks (its run ends by itself, ST6-B), and the worker waits up
 * to RUN_HANDOFF_GRACE_MS for the runs to end. A run that still works is then handed off:
 * the agent stops, its work so far is saved, and a "Continue" message is queued as the
 * next run of the session, which another worker picks up in the same sandbox. So a session
 * never sits on Running with no worker behind it.
 *
 * Nothing here talks to redis, the queue or the database: they are passed in.
 */
import { prisma } from '@december/database'
import { CONTINUE_PROMPT } from '@december/shared'

import type { SteeringStore } from './run-steering'

/** how long a shutdown waits for the runs to end by themselves */
export const RUN_HANDOFF_GRACE_MS = 2 * 60 * 1000
/** how long the handed-off runs get to save their work and queue the run that goes on */
export const RUN_HANDOFF_CLOSE_MS = 30 * 1000

/** a run this worker works on */
export interface TrackedRun {
    sessionId: string
    /** settles when the run ended: its messages are saved and its run mark is closed */
    done: Promise<unknown>
    /** stops the agent so the run can go on on another worker */
    handOff: () => void
}

export const createRunTracker = () => {
    const runs = new Set<TrackedRun>()
    return {
        track: (run: TrackedRun) => {
            runs.add(run)
            const forget = () => {
                runs.delete(run)
            }
            run.done.then(forget, forget)
        },
        active: (): TrackedRun[] => [...runs],
    }
}

export type RunTracker = ReturnType<typeof createRunTracker>

/** settles when every promise settled, or after `ms`, whichever comes first */
const settleWithin = async (promises: Promise<unknown>[], ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
    })
    try {
        await Promise.race([Promise.allSettled(promises), timeout])
    } finally {
        clearTimeout(timer)
    }
}

export interface ShutdownRuns {
    tracker: RunTracker
    /** parks every question that waits for its answer; returns how many parked */
    parkQuestions: () => Promise<number>
    graceMs?: number
    closeMs?: number
}

/**
 * Ends the runs of a worker that shuts down. Call it after the worker stopped taking jobs.
 * Returns how many runs were handed off.
 */
export const shutdownRuns = async (data: ShutdownRuns): Promise<{ handedOff: number }> => {
    const {
        tracker,
        parkQuestions,
        graceMs = RUN_HANDOFF_GRACE_MS,
        closeMs = RUN_HANDOFF_CLOSE_MS,
    } = data
    await parkQuestions().catch((error: unknown) => {
        console.error('[RUN HANDOFF] could not park the waiting questions', error)
        return 0
    })
    const working = tracker.active()
    if (working.length === 0) return { handedOff: 0 }
    console.log(`[RUN HANDOFF] waiting up to ${graceMs / 1000}s for ${working.length} run(s)`)
    await settleWithin(
        working.map((run) => run.done),
        graceMs
    )

    const left = tracker.active()
    for (const run of left) {
        console.log(`[RUN HANDOFF] handing on the run of session '${run.sessionId}'`)
        run.handOff()
    }
    await settleWithin(
        left.map((run) => run.done),
        closeMs
    )
    return { handedOff: left.length }
}

/**
 * The runs that wait for a free computer go on on another worker at once: their work
 * did not start, so there is nothing to wait for. One that got its computer at this moment
 * starts its agent here; shutdownRuns then finds it with the runs that work, so call this
 * first.
 */
export const handOnWaitingRuns = async (data: {
    tracker: RunTracker
    settleMs?: number
}): Promise<void> => {
    const { tracker, settleMs = RUN_HANDOFF_GRACE_MS } = data
    const waiting = tracker.active()
    for (const run of waiting) run.handOff()
    await settleWithin(
        waiting.map((run) => run.done),
        settleMs
    )
}

/** saves a message of the user at the end of the chat; returns its sequence */
export const saveUserMessage = async (sessionId: string, content: string): Promise<number> =>
    prisma.$transaction(async (tx) => {
        // the session row is locked, so a prompt of the server at the same time gets the
        // next number (the server's saveUserPrompt locks it the same way)
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        const sequence = (last?.sequence ?? 0) + 1
        await tx.message.create({
            data: { sessionId, role: 'USER', content, sequence },
        })
        return sequence
    })

export interface QueueContinueRun {
    sessionId: string
    /** messages of the user that nobody took: they start the next run themselves */
    hasWaiting: () => Promise<boolean>
    store: Pick<SteeringStore, 'push'>
    saveMessage?: (sessionId: string, content: string) => Promise<number>
}

/**
 * The handed-off run is about to close its run mark: a "Continue" message waits for it,
 * so the close starts the next run with it (the way a message nobody took does). The
 * message is saved in the chat, so the next run reads the conversation saved through it.
 */
export const queueContinueRun = async (
    data: QueueContinueRun
): Promise<'messages-wait' | 'queued' | 'no-run'> => {
    const { sessionId, hasWaiting, store, saveMessage = saveUserMessage } = data
    if (await hasWaiting()) return 'messages-wait'
    const userMessageSequence = await saveMessage(sessionId, CONTINUE_PROMPT)
    const pushed = await store.push({
        sessionId,
        item: { prompt: CONTINUE_PROMPT, userMessageSequence },
    })
    if (!pushed) {
        console.warn(`[RUN HANDOFF] session '${sessionId}' has no run mark: nothing goes on`)
    }
    return pushed ? 'queued' : 'no-run'
}
