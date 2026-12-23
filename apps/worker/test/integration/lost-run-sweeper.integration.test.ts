import { prisma } from '@december/database'
import { claimRunMark, runMarkKey, runReplayKey, steeringListKey } from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { LostRunSweeper, RUN_LOST_CODE } from '../../src/lost-run-sweeper'
import { createRedisSteeringStore, watchRunSteering } from '../../src/run-steering'

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'
const LATER_MS = 80_000

// #689: a worker that is killed leaves its run on Running. on the test redis and database
describe('LostRunSweeper', () => {
    let redis: Redis
    let userId: string
    let sessionId: string
    let events: any[]
    let closedWork: number
    const sessionIds: string[] = []
    const jobs = new Set<string>()

    const createSweeper = (closeWork?: () => Promise<unknown>) =>
        new LostRunSweeper({
            redis: () => redis as any,
            sessionsWithJobs: async () => jobs,
            emit: async ({ event }) => void events.push(event),
            emitFailure: async ({ error }) => void events.push(error, { type: 'AgentEnd' }),
            closeWork: closeWork ?? (async () => void (closedWork += 1)),
            closeWorkMs: 50,
            onlySessions: [sessionId],
        })
    const readSession = () =>
        prisma.session.findUniqueOrThrow({
            where: { id: sessionId },
            include: { messages: { orderBy: { sequence: 'asc' } } },
        })

    beforeAll(async () => {
        redis = new Redis(REDIS_URL)
        const stamp = Date.now()
        const user = await prisma.user.create({
            data: {
                name: 'Lost Run User',
                email: `lost-run-${stamp}@example.com`,
            },
        })
        userId = user.id
    })

    beforeEach(async () => {
        events = []
        closedWork = 0
        jobs.clear()
        const session = await prisma.session.create({
            data: {
                title: 'Lost run',
                userId,
                type: 'WEB',
                vmStatus: 'RUNNING',
                status: 'RUNNING',
                leaseOwner: 'worker-dead',
                leaseExpiresAt: new Date(Date.now() - 1000),
                messages: { create: { role: 'USER', content: 'build it', sequence: 1 } },
            },
        })
        sessionId = session.id
        sessionIds.push(sessionId)
    })

    afterAll(async () => {
        for (const id of sessionIds) {
            await redis.del(runMarkKey(id), runReplayKey(id), steeringListKey(id))
        }
        await prisma.user.delete({ where: { id: userId } })
        await redis.quit()
    })

    it('ends a run whose heartbeat died, once, with two workers sweeping', async () => {
        // a run works, then its worker is killed: the heartbeat ends and the mark runs out
        const store = createRedisSteeringStore(() => redis as any)
        const run = watchRunSteering({
            sessionId,
            runId: 'run-a',
            store,
            startRun: async () => {},
            heartbeatMs: 0,
        })
        await run.ready
        const first = createSweeper()
        const second = createSweeper()
        const start = Date.now()
        expect(await first.sweep(start)).toBe(0)
        await redis.del(runMarkKey(sessionId))
        await redis.rpush(runReplayKey(sessionId), '{}')

        const killedAt = start + 1000
        expect(await first.sweep(killedAt)).toBe(0)
        expect(await second.sweep(killedAt)).toBe(0)
        const ended = await Promise.all([
            first.sweep(killedAt + LATER_MS),
            second.sweep(killedAt + LATER_MS),
        ])
        expect(ended.sort()).toEqual([0, 1])

        const session = await readSession()
        expect(session).toMatchObject({
            vmStatus: 'FAILED',
            status: 'FAILED',
            leaseOwner: null,
            leaseExpiresAt: null,
            epoch: 2,
        })
        expect(session.messages).toHaveLength(2)
        expect(session.messages[1]).toMatchObject({
            role: 'ASSISTANT',
            status: 'error',
            sequence: 2,
        })
        expect((session.messages[1]!.blocks as any)[0].code).toBe(RUN_LOST_CODE)
        expect(events.map((event) => event.type)).toEqual(['AgentError', 'AgentEnd', 'RunClosed'])
        expect(closedWork).toBe(1)
        // the session takes the next run
        expect(await redis.exists(runMarkKey(sessionId), runReplayKey(sessionId))).toBe(0)
        expect(await claimRunMark(redis, { sessionId, runId: 'run-b' })).toBe(true)
    })

    it('leaves a run that renews its mark, also with an expired lease', async () => {
        await claimRunMark(redis, { sessionId, runId: 'run-a' })
        const sweeper = createSweeper()
        const now = Date.now()
        await sweeper.sweep(now)
        expect(await sweeper.sweep(now + LATER_MS)).toBe(0)
        expect((await readSession()).vmStatus).toBe('RUNNING')
    })

    it('waits again when the mark came back in between (a redis restart)', async () => {
        const sweeper = createSweeper()
        const now = Date.now()
        await sweeper.sweep(now)
        await claimRunMark(redis, { sessionId, runId: 'run-a' })
        await sweeper.sweep(now + 30_000)
        await redis.del(runMarkKey(sessionId))
        expect(await sweeper.sweep(now + LATER_MS)).toBe(0)
        expect((await readSession()).vmStatus).toBe('RUNNING')
    })

    it('leaves a session with a job in the queue', async () => {
        jobs.add(sessionId)
        const sweeper = createSweeper()
        const now = Date.now()
        await sweeper.sweep(now)
        expect(await sweeper.sweep(now + LATER_MS)).toBe(0)
        expect((await readSession()).vmStatus).toBe('RUNNING')
    })

    it('settles an open question, and a push that hangs does not hold the end', async () => {
        await prisma.session.update({
            where: { id: sessionId },
            data: { pendingQuestionAt: new Date() },
        })
        const sweeper = createSweeper(() => new Promise(() => {}))
        const now = Date.now()
        await sweeper.sweep(now)
        expect(await sweeper.sweep(now + LATER_MS)).toBe(1)
        expect(events.map((event) => event.type)).toEqual([
            'QuestionSettled',
            'AgentError',
            'AgentEnd',
            'RunClosed',
        ])
    })
})
