import { prisma } from '@december/database'
import { setAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { redisClient } from '../../src/config/redis'
import { env } from '../../src/env'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// a computer made ready while a prompt with a repository is typed
describe('POST /machine/warm', () => {
    const queued: Array<{ name: string; data: any }> = []
    const users: string[] = []
    const savedSwitch = env.WARM_COMPUTERS
    let failQueue = false
    let user: { userId: string; token: string }

    const repo = { repoUrl: 'https://github.com/acme/web', provider: 'GITHUB', branch: 'main' }

    const warm = (body: Record<string, unknown>, token = user.token) =>
        request(app)
            .post('/api/v1/machine/warm')
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body)

    beforeAll(async () => {
        setAgentQueue({
            add: async (name: string, data: any) => {
                if (failQueue) throw new Error('queue is down')
                queued.push({ name, data })
                return { id: `job-${queued.length}` }
            },
        } as any)
        for (let i = 0; i < 50 && redisClient?.status !== 'ready'; i++) {
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        expect(redisClient?.status).toBe('ready')
    })

    // the limit is 10 a minute for each user, so every test has its own
    beforeEach(async () => {
        queued.length = 0
        failQueue = false
        env.WARM_COMPUTERS = 'on'
        user = await createSignedInUser({
            email: `warm-${Date.now()}-${users.length}@example.com`,
        })
        users.push(user.userId)
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 500 } })
    })

    afterAll(async () => {
        env.WARM_COMPUTERS = savedSwitch
        setAgentQueue(null)
        for (const id of users) {
            const keys = await redisClient!.keys(`machine_warm:${id}:*`)
            if (keys.length > 0) await redisClient!.del(...keys)
            await prisma.session.deleteMany({ where: { userId: id } })
            await cleanupTestUser({ id })
        }
    })

    it('needs a sign-in', async () => {
        expect((await request(app).post('/api/v1/machine/warm').send(repo)).status).toBe(401)
    })

    it('queues one job for a repository and branch', async () => {
        const res = await warm(repo)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({ queued: true })
        expect(queued).toEqual([
            {
                name: 'sandbox_control',
                data: {
                    taskType: 'sandbox_control',
                    action: 'warm',
                    userId: user.userId,
                    repoUrl: repo.repoUrl,
                    gitProvider: 'GITHUB',
                    branch: 'main',
                },
            },
        ])

        const again = await warm({ ...repo, repoUrl: 'https://github.com/Acme/Web.git' })
        expect(again.body.data).toEqual({ queued: false })
        const ttl = await redisClient!.ttl(`machine_warm:${user.userId}:GITHUB:acme/web:main`)
        expect(ttl).toBeGreaterThan(200)
        expect(ttl).toBeLessThanOrEqual(240)

        expect((await warm({ ...repo, branch: 'dev' })).body.data).toEqual({ queued: true })
        expect(queued).toHaveLength(2)
    })

    it('answers no without credits, and does not hold the repository back', async () => {
        const setCredits = (creditBalance: number) =>
            prisma.user.update({ where: { id: user.userId }, data: { creditBalance } })
        // the balance a new session needs
        await setCredits(env.MIN_SESSION_START_BALANCE_IN_CENTS - 1)
        const res = await warm(repo)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({ queued: false })
        await setCredits(500)
        expect((await warm(repo)).body.data).toEqual({ queued: true })
    })

    it('needs a saved key for a run on an own key, and no credits then', async () => {
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 0 } })
        const ownKey = { ...repo, billingSource: 'OWN_KEY', keyProvider: 'openai' }
        expect((await warm(ownKey)).body.data).toEqual({ queued: false })
        await prisma.providerCredential.create({
            data: {
                userId: user.userId,
                provider: 'openai',
                encryptedKey: 'not-a-key',
                keyHint: '1234',
                models: [],
                defaultModel: 'gpt-5',
                verifiedAt: new Date(),
            },
        })
        expect((await warm(ownKey)).body.data).toEqual({ queued: true })
    })

    it('answers no when every computer of the user is busy', async () => {
        await prisma.session.createMany({
            data: Array.from({ length: env.MAX_CONCURRENT_SESSIONS_PER_USER }, () => ({
                userId: user.userId,
                title: 'busy',
                vmStatus: 'RUNNING' as const,
                sandboxStatus: 'RUNNING' as const,
            })),
        })
        expect((await warm(repo)).body.data).toEqual({ queued: false })
        expect(queued).toHaveLength(0)
    })

    it('a queue that is down is a plain no, and the next try may pass', async () => {
        failQueue = true
        const res = await warm(repo)
        expect(res.status).toBe(200)
        expect(res.body.data).toEqual({ queued: false })
        failQueue = false
        expect((await warm(repo)).body.data).toEqual({ queued: true })
    })

    it('WARM_COMPUTERS=off queues nothing', async () => {
        env.WARM_COMPUTERS = 'off'
        expect((await warm(repo)).body.data).toEqual({ queued: false })
        expect(queued).toHaveLength(0)
    })

    it('refuses a body that is not a repository of the provider', async () => {
        const bad: Record<string, unknown>[] = [
            { ...repo, repoUrl: 'https://example.com/acme/web' },
            { ...repo, provider: 'GITLAB' },
            { ...repo, provider: 'BITBUCKET' },
            { ...repo, repoUrl: 'git@github.com:acme/web.git' },
            { ...repo, branch: '--upload-pack=x' },
            { ...repo, sessionId: 'x' },
        ]
        for (const body of bad) expect((await warm(body)).status).toBe(400)
        expect(queued).toHaveLength(0)
    })
})
