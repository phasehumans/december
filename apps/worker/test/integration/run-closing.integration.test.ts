import { createPrismaClient, prisma } from '@december/database'
import {
    claimRunMark,
    requestRunStopKey,
    runMarkKey,
    sessionStatusChannel,
    steeringListKey,
    stopRequestKey,
} from '@december/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { processGrpcStream } from '../../src/listener'
import { LostRunSweeper } from '../../src/lost-run-sweeper'
import { CLOSING_LEASE_OWNER, isSessionRunClosing, startRunClosing } from '../../src/run-closing'
import { createRedisSteeringStore, watchRunSteering } from '../../src/run-steering'
import { IdleSandboxSweeper, reserveSandboxSlot, takeIdleComputers } from '../../src/sandbox-limits'

import type { SteeringItem } from '../../src/run-steering'

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
const LONG_AGO = new Date('2000-01-01T00:00:00Z')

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

// #670: a stopped run shows as stopped at once, and is not over until its work is pushed
describe('a stopped run that backs up its work', () => {
    let redis: Redis
    let userId: string
    let sessionId: string

    const row = () => prisma.session.findUniqueOrThrow({ where: { id: sessionId } })
    const until = async (done: () => boolean | Promise<boolean>) => {
        const deadline = Date.now() + 5000
        while (!(await done())) {
            if (Date.now() > deadline) throw new Error('it did not happen')
            await new Promise((resolve) => setTimeout(resolve, 10))
        }
    }

    beforeAll(async () => {
        useRealSessions()
        redis = new Redis(REDIS_URL)
        const user = await prisma.user.create({
            data: { name: 'run closing', email: `run-closing-${stamp}@example.com` },
        })
        userId = user.id
    })

    beforeEach(async () => {
        await prisma.session.deleteMany({ where: { userId } })
        const session = await prisma.session.create({
            data: {
                userId,
                title: 'Add a health route',
                vmId: `vm-closing-${stamp}`,
                vmStatus: 'RUNNING',
                sandboxStatus: 'RUNNING',
                status: 'RUNNING',
            },
        })
        sessionId = session.id
    })

    afterAll(async () => {
        await prisma.user.delete({ where: { id: userId } })
        await redis.quit()
        await fresh.$disconnect()
    })

    /** a run on the real mark and list, whose sandbox holds the backup until `release` */
    const startRun = async (end: Record<string, unknown>) => {
        const store = createRedisSteeringStore(() => redis as any)
        await claimRunMark(redis, { sessionId, runId: 'run-a' })
        const followed: Array<{ items: SteeringItem[]; status: string }> = []
        const steering = watchRunSteering({
            sessionId,
            runId: 'run-a',
            store,
            startRun: async (items) => {
                followed.push({ items, status: (await row()).vmStatus })
            },
            heartbeatMs: 0,
        })
        await steering.ready
        const commands: string[] = []
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        const sandbox = {
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    if (command.includes('git commit')) await held
                    return {
                        exitCode: 0,
                        stdout: command.startsWith('git status') ? ' M src/app.ts' : '',
                    }
                },
            },
        }
        const stream = (async function* () {
            yield { data: JSON.stringify({ type: 'StreamChunk', content: 'I add the route.' }) }
            yield { data: JSON.stringify(end) }
        })()
        const done = processGrpcStream(sessionId, stream, sandbox, { steering })
        await until(() => commands.some((command) => command.includes('git commit')))
        return { done, release, store, followed }
    }

    const stopped = { type: 'AgentEnd', stopped: true, reason: 'user' }

    it('the lists read stopped during the push, and the run mark stays until its end', async () => {
        const listener = redis.duplicate()
        const announced: string[] = []
        listener.on('message', (channel) => announced.push(channel))
        await listener.subscribe(sessionStatusChannel(sessionId))

        const { done, release } = await startRun(stopped)

        expect((await row()).vmStatus).toBe('STOPPED')
        expect(await isSessionRunClosing(sessionId)).toBe(true)
        await until(() => announced.length > 0)
        // no other run starts on the same checkout
        expect(await redis.get(runMarkKey(sessionId))).toBe('run-a')
        expect(await claimRunMark(redis, { sessionId, runId: 'run-b' })).toBe(false)
        // the answer so far was saved before the status, so a reader of the list finds it
        expect(await prisma.message.count({ where: { sessionId } })).toBe(1)

        release()
        await done

        expect(await row()).toMatchObject({
            vmStatus: 'STOPPED',
            status: 'PARKED',
            leaseOwner: null,
            leaseExpiresAt: null,
        })
        expect(await isSessionRunClosing(sessionId)).toBe(false)
        expect(await claimRunMark(redis, { sessionId, runId: 'run-b' })).toBe(true)
        await redis.del(runMarkKey(sessionId))
        await listener.quit()
    })

    it('a prompt sent during the push starts the next run after it', async () => {
        const { done, release, store, followed } = await startRun(stopped)
        await requestRunStopKey(redis, { sessionId, reason: 'user' })

        expect(await store.push({ sessionId, item: { prompt: 'now the tests' } })).toBe(true)
        expect(followed).toEqual([])

        release()
        await done

        // the closing was over, with the last write done, before the next run was queued
        expect(followed).toEqual([{ items: [{ prompt: 'now the tests' }], status: 'STOPPED' }])
        expect(await redis.get(runMarkKey(sessionId))).not.toBe('run-a')
        await redis.del(
            runMarkKey(sessionId),
            steeringListKey(sessionId),
            stopRequestKey(sessionId)
        )
    })

    it('a run that ends by itself still shows as running until its work is pushed', async () => {
        const { done, release } = await startRun({ type: 'AgentEnd' })

        expect((await row()).vmStatus).toBe('RUNNING')
        expect(await isSessionRunClosing(sessionId)).toBe(false)

        release()
        await done
        expect((await row()).vmStatus).toBe('STOPPED')
    })

    it('its computer is not idle: no limit and no sweep takes it', async () => {
        const next = await prisma.session.create({ data: { userId, title: 'next' } })
        const paused: string[] = []
        const sweeper = new IdleSandboxSweeper({
            pause: async (data) => void paused.push(data.sessionId),
        })
        // 11 to 60 minutes with no activity: a long command ran when the stop came
        const idle = new Date(Date.now() - 20 * 60 * 1000)
        const endClosing = await startRunClosing({ sessionId, vmStatus: 'STOPPED' })
        await prisma.session.update({ where: { id: sessionId }, data: { vmLastActivityAt: idle } })

        const taken = await takeIdleComputers({ count: 1000, excludeSessionId: next.id })
        expect(taken.map((victim) => victim.sessionId)).not.toContain(sessionId)
        await expect(
            reserveSandboxSlot({ userId, sessionId: next.id, maxRunning: 1, maxOnAccount: 0 })
        ).rejects.toMatchObject({ code: 'SANDBOX_BUSY', scope: 'user' })
        await sweeper.sweep()
        expect(paused).not.toContain(sessionId)
        expect((await row()).sandboxStatus).toBe('RUNNING')

        // the same session after the last write of the run is idle
        await endClosing()
        await prisma.session.update({
            where: { id: sessionId },
            data: { leaseOwner: null, leaseExpiresAt: null },
        })
        const { toPause } = await reserveSandboxSlot({
            userId,
            sessionId: next.id,
            maxRunning: 1,
            maxOnAccount: 0,
        })
        expect(toPause.map((victim) => victim.sessionId)).toEqual([sessionId])
    })

    it('a session with an ordinary old lease counts as idle, as before', async () => {
        await prisma.session.update({
            where: { id: sessionId },
            data: {
                vmStatus: 'STOPPED',
                vmLastActivityAt: LONG_AGO,
                leaseOwner: 'worker-1',
                leaseExpiresAt: new Date(Date.now() + 60_000),
            },
        })
        const taken = await takeIdleComputers({ count: 1, excludeSessionId: 'none' })
        expect(taken.map((victim) => victim.sessionId)).toEqual([sessionId])
    })

    it('renews its lease during a long push, and never after the closing ended', async () => {
        const endClosing = await startRunClosing({ sessionId, vmStatus: 'FAILED', renewMs: 10 })
        expect((await row()).vmStatus).toBe('FAILED')
        const first = (await row()).leaseExpiresAt!.getTime()
        await until(async () => (await row()).leaseExpiresAt!.getTime() > first)

        await endClosing()
        const last = (await row()).leaseExpiresAt
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect((await row()).leaseExpiresAt).toEqual(last)
    })

    it('a worker killed during the push: the run ends as a lost run, with its work pushed', async () => {
        await prisma.session.update({
            where: { id: sessionId },
            data: {
                vmStatus: 'STOPPED',
                leaseOwner: CLOSING_LEASE_OWNER,
                leaseExpiresAt: new Date(Date.now() - 1000),
            },
        })
        const pushed: string[] = []
        const sweeper = new LostRunSweeper({
            redis: () => redis as any,
            sessionsWithJobs: async () => new Set(),
            emit: async () => {},
            emitFailure: async () => {},
            closeWork: async (data) => void pushed.push(data.sessionId),
            onlySessions: [sessionId],
        })
        const now = Date.now()

        expect(await sweeper.sweep(now)).toBe(0)
        expect(await sweeper.sweep(now + 80_000)).toBe(1)

        expect(pushed).toEqual([sessionId])
        expect(await row()).toMatchObject({ vmStatus: 'FAILED', leaseOwner: null })
        // once: the session has no run any more
        expect(await sweeper.sweep(now + 200_000)).toBe(0)
        expect(await sweeper.sweep(now + 300_000)).toBe(0)
    })
})
