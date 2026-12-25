/**
 * Ends the runs whose worker is gone (#689).
 *
 * A worker that shuts down hands its runs on (run-handoff.ts). A worker that is killed (a
 * crash, out of memory) cannot: its queue job was complete when the agent started, so
 * nothing runs it again, and the session shows as working with no worker behind it.
 *
 * The run mark (`session_run:<id>`) is the sign of life: the worker renews it every 30 s and
 * it runs out after 90 s. The lease on the session row is not one: only saved steps renew it,
 * so it runs out during any long tool call. A session that works with no mark for
 * LOST_AFTER_MS, and with no job in the queue, has lost its run. It ends as failed and the
 * chat offers Try again. It is not continued: a run that used up the memory of one worker
 * would do the same to the next.
 */
import { prisma } from '@december/database'
import {
    claimRunMark,
    closeRunMark,
    newRunId,
    runMarkKey,
    runReplayKey,
    type RunContractRedis,
} from '@december/shared'

import { CLOSING_LEASE_OWNER } from './run-closing'
import { workedTime } from './worked-time'

import type { Prisma } from '@december/database'

export const RUN_LOST_CODE = 'RUN_LOST'
export const RUN_LOST_TEXT = 'December stopped working on this. Your work is kept.'

/** longer than two heartbeats, so a redis that restarted empty has every live mark back */
const LOST_AFTER_MS = 75_000
const SWEEP_MS = 30_000
/** the push to the task branch may not hold the session for longer than this */
const CLOSE_WORK_MS = 60_000

/**
 * A session with a run: it works, or it was stopped and its work is not pushed yet (#670). A
 * worker that is killed during that push leaves the work, and a prompt sent since, to nobody
 */
const HAS_RUN: Prisma.SessionWhereInput = {
    OR: [{ vmStatus: { in: ['PROVISIONING', 'RUNNING'] } }, { leaseOwner: CLOSING_LEASE_OWNER }],
}

export interface LostRunSweeperOptions {
    redis: () => RunContractRedis & { del: (key: string) => Promise<unknown> }
    /** the sessions with a job that waits in the queue or starts: their run is not lost */
    sessionsWithJobs: () => Promise<Set<string>>
    emit: (data: { sessionId: string; event: Record<string, unknown> }) => Promise<void>
    /** the error and the end of the run, for the chat and the notifications */
    emitFailure: (data: {
        sessionId: string
        error: { type: string; [key: string]: unknown }
    }) => Promise<void>
    /** the last work of a failed run: the push to the task branch, the reply on GitHub */
    closeWork: (data: { sessionId: string; vmId: string | null }) => Promise<unknown>
    intervalMs?: number
    lostAfterMs?: number
    closeWorkMs?: number
    /** tests look at their own sessions only */
    onlySessions?: string[]
}

/**
 * Saves the end of the run: the error card in the chat, and a session that no longer works.
 * False when the session does not work any more. The new epoch stops the old worker at its
 * next save, if it is still there and only lost redis.
 */
const saveLostRun = async (sessionId: string): Promise<boolean> =>
    prisma.$transaction(async (tx) => {
        const ended = await tx.session.updateMany({
            where: { id: sessionId, ...HAS_RUN },
            data: {
                vmStatus: 'FAILED',
                status: 'FAILED',
                leaseOwner: null,
                leaseExpiresAt: null,
                epoch: { increment: 1 },
            },
        })
        if (ended.count === 0) return false
        // the time worked stops with the run, so a lost run does not count on (#672)
        await workedTime.endLost({ sessionId, db: tx })
        // the update holds the session row, so a prompt saved now gets the next number
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        await tx.message.create({
            data: {
                sessionId,
                role: 'ASSISTANT',
                content: RUN_LOST_TEXT,
                status: 'error',
                sequence: (last?.sequence ?? 0) + 1,
                blocks: [{ type: 'error', error: RUN_LOST_TEXT, code: RUN_LOST_CODE }],
            },
        })
        return true
    })

export class LostRunSweeper {
    private timer: ReturnType<typeof setInterval> | null = null
    private isSweeping = false
    /** when this worker first saw a working session without a run mark */
    private readonly missingSince = new Map<string, number>()

    constructor(private readonly options: LostRunSweeperOptions) {}

    start(): void {
        if (this.timer) return
        this.timer = setInterval(() => {
            this.sweep().catch((error: unknown) => {
                // a failed read says nothing about the runs: the wait starts again
                this.missingSince.clear()
                console.error('[LOST RUN SWEEPER] sweep failed:', error)
            })
        }, this.options.intervalMs ?? SWEEP_MS)
    }

    stop(): void {
        if (this.timer) clearInterval(this.timer)
        this.timer = null
    }

    /** returns how many runs it ended */
    async sweep(now: number = Date.now()): Promise<number> {
        if (this.isSweeping) return 0
        this.isSweeping = true
        try {
            const lost = await this.findLost(now)
            let ended = 0
            for (const session of lost) {
                this.missingSince.delete(session.id)
                try {
                    if (await this.endRun(session)) ended += 1
                } catch (error) {
                    console.error(
                        `[LOST RUN SWEEPER] could not end the run of ${session.id}`,
                        error
                    )
                }
            }
            return ended
        } finally {
            this.isSweeping = false
        }
    }

    private async findLost(now: number) {
        const { redis, sessionsWithJobs, lostAfterMs = LOST_AFTER_MS, onlySessions } = this.options
        const working = await prisma.session.findMany({
            where: {
                ...HAS_RUN,
                ...(onlySessions ? { id: { in: onlySessions } } : {}),
            },
            select: { id: true, vmId: true, pendingQuestionAt: true },
        })
        const unmarked: typeof working = []
        for (const session of working) {
            if ((await redis().get(runMarkKey(session.id))) === null) unmarked.push(session)
        }
        // a mark that came back, or a run that ended, starts the wait again
        const ids = new Set(unmarked.map((session) => session.id))
        for (const id of this.missingSince.keys()) if (!ids.has(id)) this.missingSince.delete(id)
        if (unmarked.length === 0) return []

        // the mark of a run that waits in the queue runs out after 10 min, and a computer
        // that starts for the Computer tab has none: both have a job
        const queued = await sessionsWithJobs()
        return unmarked.filter(({ id }) => {
            if (queued.has(id)) {
                this.missingSince.delete(id)
                return false
            }
            const since = this.missingSince.get(id) ?? now
            this.missingSince.set(id, since)
            return now - since >= lostAfterMs
        })
    }

    private async endRun(session: {
        id: string
        vmId: string | null
        pendingQuestionAt: Date | null
    }): Promise<boolean> {
        const { redis, emit, emitFailure, closeWork, closeWorkMs = CLOSE_WORK_MS } = this.options
        const sessionId = session.id
        const runId = newRunId()
        // one owner: no other worker ends this run, and no prompt starts one, until the close
        if (!(await claimRunMark(redis(), { sessionId, runId }))) return false
        let ended = false
        try {
            ended = await saveLostRun(sessionId)
            if (!ended) return false
            console.warn(
                `[LOST RUN SWEEPER] the worker of session '${sessionId}' is gone. Run ended.`
            )
            await redis().del(runReplayKey(sessionId))
            // the agent that asked is gone: an answer would reach nobody
            if (session.pendingQuestionAt) {
                await emit({ sessionId, event: { type: 'QuestionSettled', sessionId } })
            }
            let timer: ReturnType<typeof setTimeout> | undefined
            await Promise.race([
                closeWork({ sessionId, vmId: session.vmId }).catch((error: unknown) => {
                    console.warn(
                        `[LOST RUN SWEEPER] could not close the work of ${sessionId}`,
                        error
                    )
                }),
                new Promise((resolve) => {
                    timer = setTimeout(resolve, closeWorkMs)
                }),
            ])
            clearTimeout(timer)
            return true
        } finally {
            // the session is free before the chat offers Try again. messages that waited for
            // the lost run are saved in the chat: the next run reads them there
            await closeRunMark(redis(), {
                sessionId,
                runId,
                keepMark: false,
                nextRunId: newRunId(),
            }).catch((error: unknown) => {
                // the mark runs out by itself
                console.warn(`[LOST RUN SWEEPER] could not free session ${sessionId}`, error)
            })
            if (ended) {
                await emitFailure({
                    sessionId,
                    error: {
                        type: 'AgentError',
                        code: RUN_LOST_CODE,
                        error: RUN_LOST_TEXT,
                        message: RUN_LOST_TEXT,
                    },
                })
                await emit({
                    sessionId,
                    event: { type: 'RunClosed', sessionId, runFollows: false },
                })
            }
        }
    }
}
