import { createPrismaClient, prisma } from '@december/database'
import { runMarkKey, runReplayKey } from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { processGrpcStream } from '../../src/listener'
import { LostRunSweeper } from '../../src/lost-run-sweeper'
import { workedTime } from '../../src/worked-time'

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
const WORK_MS = 60

// other files in this run replace prisma.session methods with mocks and do not all put them
// back. this suite needs the real database
const fresh = createPrismaClient()
const useRealSessions = () => {
    const delegate = (fresh as any).session
    for (const method of Object.getOwnPropertyNames(delegate)) {
        if (typeof delegate[method] === 'function') {
            ;(prisma as any).session[method] = delegate[method].bind(delegate)
        }
    }
}

// #672: each way a run ends saves the time the agent worked, on the test database
describe('the time worked of a run, on the session row', () => {
    let redis: Redis
    let userId: string
    let sessionId: string

    const row = () =>
        prisma.session.findUniqueOrThrow({
            where: { id: sessionId },
            select: { workedMs: true, runStartedAt: true, vmStatus: true },
        })
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    /** a run that works for WORK_MS, then ends with the given events (or an error) */
    const run = async (
        end: Array<Record<string, unknown>> | Error,
        options?: Parameters<typeof processGrpcStream>[3]
    ) => {
        let during: Awaited<ReturnType<typeof row>> | null = null
        const stream = (async function* () {
            yield { data: JSON.stringify({ type: 'StreamChunk', content: 'I add the route.' }) }
            await sleep(WORK_MS)
            during = await row()
            if (end instanceof Error) throw end
            for (const event of end) yield { data: JSON.stringify(event) }
        })()
        const before = Date.now()
        await processGrpcStream(sessionId, stream, undefined, options)
        return {
            during: during as Awaited<ReturnType<typeof row>> | null,
            took: Date.now() - before,
        }
    }

    const expectCounted = async (took: number, from = 0) => {
        const after = await row()
        expect(after.runStartedAt).toBeNull()
        expect(after.workedMs - from).toBeGreaterThanOrEqual(WORK_MS - 5)
        expect(after.workedMs - from).toBeLessThanOrEqual(took)
        return after
    }

    beforeAll(async () => {
        useRealSessions()
        redis = new Redis(REDIS_URL)
        const user = await prisma.user.create({
            data: { name: 'worked time', email: `worked-time-${stamp}@example.com` },
        })
        userId = user.id
    })

    beforeEach(async () => {
        const session = await prisma.session.create({
            data: { userId, title: 'Add a health route', vmStatus: 'RUNNING', status: 'RUNNING' },
        })
        sessionId = session.id
    })

    afterAll(async () => {
        await prisma.user.delete({ where: { id: userId } })
        await redis.quit()
        await fresh.$disconnect()
    })

    it('a new session has no time', async () => {
        expect(await row()).toMatchObject({ workedMs: 0, runStartedAt: null })
    })

    it('a run that ends by itself: the start shows while it works, the sum after', async () => {
        const { during, took } = await run([{ type: 'AgentEnd' }])
        expect(during?.runStartedAt).toBeInstanceOf(Date)
        expect(during?.workedMs).toBe(0)
        const after = await expectCounted(took)
        expect(after.vmStatus).toBe('STOPPED')
    })

    it('a second run adds to the first', async () => {
        await run([{ type: 'AgentEnd' }])
        const first = (await row()).workedMs
        const { took } = await run([{ type: 'AgentEnd' }])
        await expectCounted(took, first)
    })

    it('a stop', async () => {
        const { took } = await run([{ type: 'AgentEnd', stopped: true, reason: 'user' }])
        const after = await expectCounted(took)
        expect(after.vmStatus).toBe('STOPPED')
    })

    it('an error of the agent', async () => {
        const { took } = await run([
            { type: 'AgentError', error: 'the model did not answer' },
            { type: 'AgentEnd' },
        ])
        const after = await expectCounted(took)
        expect(after.vmStatus).toBe('FAILED')
    })

    it('a stream that breaks', async () => {
        const { took } = await run(new Error('the connection to the computer was lost'))
        const after = await expectCounted(took)
        expect(after.vmStatus).toBe('FAILED')
    })

    it('a step limit', async () => {
        const { took } = await run([{ type: 'TurnLimitReached', limit: 50 }, { type: 'AgentEnd' }])
        await expectCounted(took)
    })

    it('a spend limit stop', async () => {
        const { took } = await run([{ type: 'AgentEnd', stopped: true, reason: 'limit' }])
        await expectCounted(took)
    })

    it('a shutdown of the worker: the time is saved before the next run is queued', async () => {
        let atQueue: Awaited<ReturnType<typeof row>> | null = null
        const { took } = await run([{ type: 'AgentEnd', stopped: true, reason: 'shutdown' }], {
            handOff: {
                requested: () => true,
                queueContinue: async () => {
                    atQueue = await row()
                },
            },
        })
        expect((atQueue as Awaited<ReturnType<typeof row>> | null)?.runStartedAt).toBeNull()
        await expectCounted(took)
    })

    it('a run that the worker lost counts up to the time the sweeper ended it', async () => {
        // the worker started the run 10 minutes ago and was killed: no mark, no end
        const startedAt = new Date(Date.now() - 10 * 60_000)
        await prisma.session.update({
            where: { id: sessionId },
            data: { workedMs: 5_000, runStartedAt: startedAt },
        })
        const sweeper = new LostRunSweeper({
            redis: () => redis as any,
            sessionsWithJobs: async () => new Set<string>(),
            emit: async () => {},
            emitFailure: async () => {},
            closeWork: async () => {},
            closeWorkMs: 50,
            onlySessions: [sessionId],
        })
        const now = Date.now()
        expect(await sweeper.sweep(now)).toBe(0)
        expect(await sweeper.sweep(now + 80_000)).toBe(1)

        const ended = await row()
        const upper = Date.now() - startedAt.getTime()
        expect(ended.vmStatus).toBe('FAILED')
        expect(ended.runStartedAt).toBeNull()
        expect(ended.workedMs).toBeGreaterThanOrEqual(5_000 + 10 * 60_000)
        expect(ended.workedMs).toBeLessThanOrEqual(5_000 + upper)

        // nothing counts on after the end, and a late end of the old worker adds nothing
        await sleep(30)
        await workedTime.end({ sessionId })
        expect((await row()).workedMs).toBe(ended.workedMs)
        await redis.del(runMarkKey(sessionId), runReplayKey(sessionId))
    })
})
