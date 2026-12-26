import { prisma } from '@december/database'
import {
    DEFAULT_MAX_RUNNING_COMPUTERS,
    machineCancelKey,
    machineStartingKey,
    seenPortsKey,
    sessionStatusChannel,
} from '@december/shared'
import { getRedisClient, setAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { redisClient as serverRedis } from '../../src/config/redis'
import { env } from '../../src/env'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// the Computer tab starts, wakes and pauses the computer without a prompt (AS1-B, AS2-B,
// AS4-A), and the ⋯ menu's app ports that stopped (G4)
describe('machine start, pause and refusals', () => {
    const stamp = Date.now()
    const sharedRedis = getRedisClient()
    const savedPublish = sharedRedis.publish
    const published: Array<{ channel: string; message: any }> = []
    const queued: Array<{ name: string; data: any }> = []
    let failQueue = false
    // the default limit (#668), whatever .env.test sets
    const savedLimit = env.MAX_CONCURRENT_SESSIONS_PER_USER

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    // a user whose every computer runs with December working in it
    let busy: { userId: string; token: string }

    const redis = () => serverRedis!

    const as = (token: string) => ({
        get: (path: string) =>
            request(app)
                .get(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        post: (path: string) =>
            request(app)
                .post(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
    })

    const sessionOf = (userId: string, title: string, fields: Record<string, unknown> = {}) =>
        prisma.session.create({
            data: { userId, title, vmStatus: 'STOPPED', ...fields } as any,
        })

    const statusOf = async (sessionId: string) =>
        (await prisma.session.findUnique({ where: { id: sessionId } }))?.sandboxStatus ?? null

    const setCredits = (userId: string, cents: number) =>
        prisma.user.update({ where: { id: userId }, data: { creditBalance: cents } })

    const statusEvents = (sessionId: string) =>
        published
            .filter((event) => event.channel === `session_events:${sessionId}`)
            .map((event) => event.message)
            .filter((event) => event.type === 'SandboxStatus')

    beforeAll(async () => {
        env.MAX_CONCURRENT_SESSIONS_PER_USER = DEFAULT_MAX_RUNNING_COMPUTERS
        sharedRedis.publish = (async (channel: string, message: string) => {
            published.push({ channel, message: JSON.parse(message) })
            return 1
        }) as any
        setAgentQueue({
            add: async (name: string, data: any) => {
                if (failQueue) throw new Error('queue is down')
                queued.push({ name, data })
                return { id: `job-${queued.length}` }
            },
        } as any)
        for (let i = 0; i < 50 && serverRedis?.status !== 'ready'; i++) {
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        expect(serverRedis?.status).toBe('ready')
        owner = await createSignedInUser({ email: `machine-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `machine-other-${stamp}@example.com` })
        busy = await createSignedInUser({ email: `machine-busy-${stamp}@example.com` })
        await setCredits(owner.userId, 500)
        await setCredits(busy.userId, 500)
    })

    afterAll(async () => {
        env.MAX_CONCURRENT_SESSIONS_PER_USER = savedLimit
        sharedRedis.publish = savedPublish
        setAgentQueue(null)
        const ids = [owner.userId, stranger.userId, busy.userId]
        const sessions = await prisma.session.findMany({
            where: { userId: { in: ids } },
            select: { id: true },
        })
        for (const session of sessions) {
            await redis().del(
                machineCancelKey(session.id),
                machineStartingKey(session.id),
                seenPortsKey(session.id),
                `session_preview_port:${session.id}`
            )
        }
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) await cleanupTestUser({ id })
    })

    beforeEach(async () => {
        published.length = 0
        queued.length = 0
        failQueue = false
        // a computer that a test before left starting counts toward the limit of 3 (#668)
        await prisma.session.updateMany({
            where: { userId: { in: [owner.userId, stranger.userId, busy.userId] } },
            data: { sandboxStatus: 'STOPPED' },
        })
    })

    describe('POST /session/:id/machine/start', () => {
        it('starts a session with no machine: STARTING at once, one job, Cancel allowed', async () => {
            const session = await sessionOf(owner.userId, 'start-none')
            const res = await as(owner.token).post(`/session/${session.id}/machine/start`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ sessionId: session.id, sandboxStatus: 'STARTING' })
            expect(await statusOf(session.id)).toBe('STARTING')
            expect(queued).toHaveLength(1)
            expect(queued[0]!.name).toBe('sandbox_control')
            expect(queued[0]!.data).toMatchObject({
                taskType: 'sandbox_control',
                action: 'start',
                sessionId: session.id,
                userId: owner.userId,
                sandboxId: null,
                previousStatus: null,
            })
            // no secret values in redis (K1-A): the worker reads them for the start
            expect(queued[0]!.data).not.toHaveProperty('secrets')
            expect(statusEvents(session.id)).toEqual([
                { type: 'SandboxStatus', sandboxStatus: 'STARTING' },
            ])
            // the lists hear it too: "Computer on" and the Running filter
            expect(published.map((event) => event.channel)).toContain(
                sessionStatusChannel(session.id)
            )
            expect(await redis().get(machineStartingKey(session.id))).toBe('1')

            // a second click queues nothing more
            const again = await as(owner.token).post(`/session/${session.id}/machine/start`)
            expect(again.body.data.sandboxStatus).toBe('STARTING')
            expect(queued).toHaveLength(1)
        })

        it('wakes a paused one and makes a stopped one again, with the status before', async () => {
            const paused = await sessionOf(owner.userId, 'start-paused', {
                vmId: `vm-p-${stamp}`,
                sandboxStatus: 'PAUSED',
            })
            const stopped = await sessionOf(owner.userId, 'start-stopped', {
                vmId: `vm-s-${stamp}`,
                sandboxStatus: 'STOPPED',
            })
            await as(owner.token).post(`/session/${paused.id}/machine/start`)
            await as(owner.token).post(`/session/${stopped.id}/machine/start`)
            expect(queued.map((job) => job.data.previousStatus)).toEqual(['PAUSED', 'STOPPED'])
            expect(queued.map((job) => job.data.sandboxId)).toEqual([
                `vm-p-${stamp}`,
                `vm-s-${stamp}`,
            ])
        })

        it('answers at once for a computer that runs, and 404 for another user', async () => {
            const running = await sessionOf(owner.userId, 'start-running', {
                vmId: `vm-r-${stamp}`,
                sandboxStatus: 'RUNNING',
            })
            const res = await as(owner.token).post(`/session/${running.id}/machine/start`)
            expect(res.body.data.sandboxStatus).toBe('RUNNING')
            const theirs = await as(stranger.token).post(`/session/${running.id}/machine/start`)
            expect(theirs.status).toBe(404)
            const search = await sessionOf(owner.userId, 'start-search', { type: 'SEARCH' })
            const searchRes = await as(owner.token).post(`/session/${search.id}/machine/start`)
            expect(searchRes.status).toBe(409)
            expect(queued).toEqual([])
        })

        it('refuses with no_credits on credits, but not on the own key', async () => {
            await setCredits(stranger.userId, 0)
            const session = await sessionOf(stranger.userId, 'start-broke')
            const res = await as(stranger.token).post(`/session/${session.id}/machine/start`)
            expect(res.status).toBe(402)
            expect(res.body.code).toBe('no_credits')
            expect(res.body.errors).toEqual({ code: 'no_credits' })
            expect(res.body.message).toBe(
                'You are out of credits. Add credits to start the computer.'
            )
            expect(await statusOf(session.id)).toBeNull()

            const ownKey = await sessionOf(stranger.userId, 'start-own-key')
            await prisma.sessionSettings.create({
                data: { sessionId: ownKey.id, config: { provider: 'openai', model: 'gpt-x' } },
            })
            const ok = await as(stranger.token).post(`/session/${ownKey.id}/machine/start`)
            expect(ok.status).toBe(200)
            expect(queued).toHaveLength(1)
        })

        it('refuses with sandbox_limit when no idle computer can make room', async () => {
            for (let i = 0; i < 3; i++) {
                await sessionOf(busy.userId, `busy-${i}`, {
                    vmId: `vm-busy-${i}-${stamp}`,
                    sandboxStatus: 'RUNNING',
                    vmStatus: 'RUNNING',
                })
            }
            const session = await sessionOf(busy.userId, 'busy-new')
            const res = await as(busy.token).post(`/session/${session.id}/machine/start`)
            expect(res.status).toBe(409)
            expect(res.body.code).toBe('sandbox_limit')
            expect(res.body.message).toBe(
                '3 computers are running. Stop another session to start this one.'
            )
            expect(queued).toEqual([])

            // one of them idle: the worker pauses it for this one, as a prompt does
            await prisma.session.updateMany({
                where: { userId: busy.userId, title: 'busy-0' },
                data: { vmStatus: 'STOPPED' },
            })
            const ok = await as(busy.token).post(`/session/${session.id}/machine/start`)
            expect(ok.status).toBe(200)
            expect(queued).toHaveLength(1)
        })

        it('puts the status back when the job cannot be queued', async () => {
            const session = await sessionOf(owner.userId, 'start-queue-down', {
                vmId: `vm-q-${stamp}`,
                sandboxStatus: 'PAUSED',
            })
            failQueue = true
            const res = await as(owner.token).post(`/session/${session.id}/machine/start`)
            expect(res.status).toBe(503)
            expect(await statusOf(session.id)).toBe('PAUSED')
            expect(await redis().get(machineStartingKey(session.id))).toBeNull()
        })
    })

    describe('POST /session/:id/resume (AS4-A)', () => {
        it('refuses with no_credits, and marks a resume STARTING at once', async () => {
            await setCredits(stranger.userId, 0)
            const broke = await sessionOf(stranger.userId, 'resume-broke', {
                vmId: `vm-rb-${stamp}`,
                sandboxStatus: 'PAUSED',
            })
            const refused = await as(stranger.token).post(`/session/${broke.id}/resume`)
            expect(refused.status).toBe(402)
            expect(refused.body.code).toBe('no_credits')
            expect(await statusOf(broke.id)).toBe('PAUSED')

            const session = await sessionOf(owner.userId, 'resume-ok', {
                vmId: `vm-ro-${stamp}`,
                sandboxStatus: 'PAUSED',
            })
            const res = await as(owner.token).post(`/session/${session.id}/resume`)
            expect(res.status).toBe(200)
            expect(await statusOf(session.id)).toBe('STARTING')
            expect(queued[0]!.data).toMatchObject({ action: 'resume', previousStatus: 'PAUSED' })
        })
    })

    describe('POST /session/:id/machine/pause', () => {
        it('cancels a start the tab asked for', async () => {
            const session = await sessionOf(owner.userId, 'pause-starting')
            await as(owner.token).post(`/session/${session.id}/machine/start`)
            const res = await as(owner.token).post(`/session/${session.id}/machine/pause`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ sessionId: session.id, cancelled: true })
            expect(await redis().get(machineCancelKey(session.id))).toBe('1')

            // a new start forgets the old cancel
            await prisma.session.update({
                where: { id: session.id },
                data: { sandboxStatus: 'STOPPED' },
            })
            await as(owner.token).post(`/session/${session.id}/machine/start`)
            expect(await redis().get(machineCancelKey(session.id))).toBeNull()
        })

        it('leaves a computer that starts for a prompt or one December works in', async () => {
            const forPrompt = await sessionOf(owner.userId, 'pause-prompt', {
                sandboxStatus: 'STARTING',
                vmStatus: 'PROVISIONING',
            })
            let res = await as(owner.token).post(`/session/${forPrompt.id}/machine/pause`)
            expect(res.status).toBe(409)
            const working = await sessionOf(owner.userId, 'pause-working', {
                vmId: `vm-w-${stamp}`,
                sandboxStatus: 'RUNNING',
                vmStatus: 'RUNNING',
            })
            res = await as(owner.token).post(`/session/${working.id}/machine/pause`)
            expect(res.status).toBe(409)
            expect(res.body.message).toBe(
                'December is working on this computer. Stop the session to pause it.'
            )
            expect(queued).toEqual([])
        })

        it('pauses an idle running computer, and does nothing for a paused one', async () => {
            const idle = await sessionOf(owner.userId, 'pause-idle', {
                vmId: `vm-i-${stamp}`,
                sandboxStatus: 'RUNNING',
            })
            let res = await as(owner.token).post(`/session/${idle.id}/machine/pause`)
            expect(res.body.data).toEqual({ sessionId: idle.id, cancelled: true })
            expect(queued).toEqual([
                {
                    name: 'sandbox_control',
                    data: {
                        taskType: 'sandbox_control',
                        action: 'pause',
                        sessionId: idle.id,
                        sandboxId: `vm-i-${stamp}`,
                    },
                },
            ])
            const paused = await sessionOf(owner.userId, 'pause-paused', {
                vmId: `vm-pp-${stamp}`,
                sandboxStatus: 'PAUSED',
            })
            res = await as(owner.token).post(`/session/${paused.id}/machine/pause`)
            expect(res.body.data).toEqual({ sessionId: paused.id, cancelled: false })
            expect(
                (await as(stranger.token).post(`/session/${idle.id}/machine/pause`)).status
            ).toBe(404)
        })
    })

    describe('GET /session/:id/preview-port (G4)', () => {
        // the session redis is off under NODE_ENV=test: the merge itself is in the shared
        // package's machine unit test
        it('answers the apps list beside the ports', async () => {
            const session = await sessionOf(owner.userId, 'ports', {
                vmId: `vm-ports-${stamp}`,
                sandboxStatus: 'RUNNING',
            })
            const res = await as(owner.token).get(`/session/${session.id}/preview-port`)
            expect(res.status).toBe(200)
            expect(Array.isArray(res.body.data.apps)).toBe(true)
            expect(res.body.data.apps).toEqual(
                (res.body.data.ports as number[]).map((port) => ({ port, running: true }))
            )
        })
    })
})
