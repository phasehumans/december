import { prisma } from '@december/database'
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { cliDispatcher, resolveServerProvider } from '../../src/modules/cli/cli.dispatcher'
import { freeplanService } from '../../src/modules/freeplan/freeplan.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// the free plan for people at $0 (review SgKC2kAqZKfZZg95nYvCFi): one plan per person,
// the server alone decides, and paid users never meet it (K10)
type Env = {
    FREE_PLAN_ENABLED: boolean
    FREE_PLAN_DAILY_BUDGET_IN_CENTS: number
    FREE_PLAN_PER_IP_PER_DAY: number
}
const settings = env as unknown as Env
const saved: Env = {
    FREE_PLAN_ENABLED: settings.FREE_PLAN_ENABLED,
    FREE_PLAN_DAILY_BUDGET_IN_CENTS: settings.FREE_PLAN_DAILY_BUDGET_IN_CENTS,
    FREE_PLAN_PER_IP_PER_DAY: settings.FREE_PLAN_PER_IP_PER_DAY,
}

const stamp = Date.now()
const userIds: string[] = []
const emails: string[] = []
/** what the fake Haiku check answers */
let checkAnswer = '{"task":true}'
let checkCalls = 0
let resolveSpy: ReturnType<typeof spyOn>

const person = async (data: { name: string; email?: string; emailVerified?: boolean }) => {
    const email = data.email ?? `freeplan-${data.name}-${stamp}@example.com`
    const user = await createSignedInUser({ email, emailVerified: data.emailVerified })
    userIds.push(user.userId)
    emails.push(email)
    return { ...user, email }
}

const start = (token: string, body: Record<string, unknown> = {}, ip = getRandomIP()) =>
    request(app)
        .post('/api/v1/session')
        .set('x-forwarded-for', ip)
        .set('Authorization', `Bearer ${token}`)
        .send({ prompt: 'Add a dark mode toggle to the settings page', ...body })

const plansOf = (userId: string) => prisma.freePlan.findMany({ where: { userId } })

beforeAll(() => {
    resolveSpy = spyOn(cliDispatcher, 'resolveServerProvider').mockImplementation(
        (modelInput?: string) => {
            const real = resolveServerProvider(modelInput)
            return {
                ...real,
                provider: {
                    id: 'anthropic',
                    name: 'Anthropic (fake)',
                    stream: async function* () {
                        checkCalls += 1
                        yield { type: 'text', text: checkAnswer }
                        yield { type: 'usage', inputTokens: 300, outputTokens: 5 }
                    },
                },
            } as unknown as ReturnType<typeof resolveServerProvider>
        }
    )
})

afterEach(() => {
    checkAnswer = '{"task":true}'
    Object.assign(settings, saved, {
        FREE_PLAN_ENABLED: true,
        // other runs today must not fill this one's budget
        FREE_PLAN_DAILY_BUDGET_IN_CENTS: 1_000_000,
        FREE_PLAN_PER_IP_PER_DAY: 1000,
    })
})

afterAll(async () => {
    resolveSpy?.mockRestore()
    Object.assign(settings, saved)
    await prisma.freePlan.deleteMany({
        where: {
            OR: [{ userId: { in: userIds } }, { normalizedEmail: { contains: `-${stamp}@` } }],
        },
    })
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
    for (const id of userIds) await cleanupTestUser({ id })
})

describe('free plan off (the code default)', () => {
    it('a new session at $0 gets the 402 and no free plan', async () => {
        settings.FREE_PLAN_ENABLED = false
        const user = await person({ name: 'off' })
        const res = await start(user.token)
        expect(res.status).toBe(402)
        expect(await plansOf(user.userId)).toHaveLength(0)
        expect(checkCalls).toBe(0)
    })
})

describe('paid users (K10)', () => {
    it('a user with credits starts a normal session: no check, no free plan', async () => {
        Object.assign(settings, {
            FREE_PLAN_ENABLED: true,
            FREE_PLAN_DAILY_BUDGET_IN_CENTS: 1_000_000,
        })
        const user = await person({ name: 'paid' })
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 500 } })
        const before = checkCalls
        const res = await start(user.token)
        expect(res.status).toBe(201)
        expect(res.body.data?.session?.freePlan).toBeUndefined()
        expect(checkCalls).toBe(before)
        expect(await plansOf(user.userId)).toHaveLength(0)
    })

    it('an own-key session at $0 starts without the free plan', async () => {
        const user = await person({ name: 'ownkey' })
        const before = checkCalls
        const res = await start(user.token, { billingSource: 'OWN_KEY', provider: 'openai' })
        // the key check answers (400 with no key), never the free plan
        expect(res.status).not.toBe(201)
        expect(checkCalls).toBe(before)
        expect(await plansOf(user.userId)).toHaveLength(0)
    })

    it('a user under the start minimum with credits is never charged by the free plan', async () => {
        const user = await person({ name: 'low' })
        await prisma.user.update({ where: { id: user.userId }, data: { creditBalance: 20 } })
        const res = await start(user.token)
        expect(res.status).toBe(201)
        expect(res.body.data?.session?.freePlan).toBe(true)
        const after = await prisma.user.findUnique({ where: { id: user.userId } })
        // the wallet is untouched: the check is paid from the free plan's own $1 (L1-A)
        expect(after?.creditBalance).toBe(20)
    })
})

describe('free plan on', () => {
    it('gives one free plan: the session is marked and the claim waits for its run', async () => {
        const user = await person({ name: 'first' })
        const res = await start(user.token)
        expect(res.status).toBe(201)
        expect(res.body.data?.session?.freePlan).toBe(true)

        const plans = await plansOf(user.userId)
        expect(plans).toHaveLength(1)
        expect(plans[0].state).toBe('CLAIMED')
        expect(plans[0].sessionId).toBe(res.body.data.session.id)
        expect(plans[0].capInCents).toBeLessThanOrEqual(100)

        // a second session gets the card
        const again = await start(user.token)
        expect(again.status).toBe(402)
        expect(await plansOf(user.userId)).toHaveLength(1)
    })

    it('a prompt that is not a task gets the card and keeps the free plan (R3-A)', async () => {
        const user = await person({ name: 'hello' })
        checkAnswer = '{"task":false}'
        const res = await start(user.token, { prompt: 'hi' })
        expect(res.status).toBe(402)
        expect(await plansOf(user.userId)).toHaveLength(0)

        checkAnswer = '{"task":true}'
        expect((await start(user.token)).status).toBe(201)
    })

    it('a check that answers nonsense is a no (fails closed)', async () => {
        const user = await person({ name: 'nonsense' })
        checkAnswer = 'sure, here is a plan'
        expect((await start(user.token)).status).toBe(402)
        expect(await plansOf(user.userId)).toHaveLength(0)
    })

    it('refuses unverified and disposable emails', async () => {
        const unverified = await person({ name: 'unverified', emailVerified: false })
        expect((await start(unverified.token)).status).toBe(402)
        const disposable = await person({
            name: 'disposable',
            email: `freeplan-disposable-${stamp}@mailinator.com`,
        })
        expect((await start(disposable.token)).status).toBe(402)
    })

    it('a +tag address of the same person gets no second plan (B2)', async () => {
        const first = await person({ name: 'tag', email: `freeplan-tag-${stamp}@outlook.com` })
        expect((await start(first.token)).status).toBe(201)
        const second = await person({
            name: 'tag2',
            email: `freeplan-tag-${stamp}+two@outlook.com`,
        })
        expect((await start(second.token)).status).toBe(402)
    })

    it('a deleted account that signs up again gets no second plan', async () => {
        const email = `freeplan-again-${stamp}@example.com`
        const first = await person({ name: 'again', email })
        expect((await start(first.token)).status).toBe(201)
        await prisma.session.deleteMany({ where: { userId: first.userId } })
        await cleanupTestUser({ id: first.userId })

        const back = await person({ name: 'again2', email })
        expect((await start(back.token)).status).toBe(402)
    })

    it('two tabs at once make one plan (G3)', async () => {
        const user = await person({ name: 'race' })
        const ip = getRandomIP()
        const results = await Promise.all([start(user.token, {}, ip), start(user.token, {}, ip)])
        const statuses = results.map((res) => res.status).sort()
        expect(statuses).toEqual([201, 402])
        expect(await plansOf(user.userId)).toHaveLength(1)
    })

    it('stops at the IP limit and the daily budget', async () => {
        settings.FREE_PLAN_PER_IP_PER_DAY = 1
        const ip = getRandomIP()
        const a = await person({ name: 'ip-a' })
        const b = await person({ name: 'ip-b' })
        expect((await start(a.token, {}, ip)).status).toBe(201)
        expect((await start(b.token, {}, ip)).status).toBe(402)

        settings.FREE_PLAN_PER_IP_PER_DAY = 1000
        settings.FREE_PLAN_DAILY_BUDGET_IN_CENTS = 0
        const c = await person({ name: 'budget' })
        expect((await start(c.token)).status).toBe(402)
    })

    it('the billing overview says when a free plan is left', async () => {
        const user = await person({ name: 'overview' })
        const read = async () =>
            (
                await request(app)
                    .get('/api/v1/billing/overview')
                    .set('x-forwarded-for', getRandomIP())
                    .set('Authorization', `Bearer ${user.token}`)
            ).body.data
        const before = await read()
        expect(before.freePlanAvailable).toBe(true)
        expect(before.minSessionStartInCents).toBe(env.MIN_SESSION_START_BALANCE_IN_CENTS)
        expect((await start(user.token)).status).toBe(201)
        expect((await read()).freePlanAvailable).toBe(false)
    })
})

describe('the free run (G8, G12)', () => {
    it('is taken once, by the owner, and only before the first answer', async () => {
        const user = await person({ name: 'run' })
        const res = await start(user.token)
        const sessionId = res.body.data.session.id as string

        const stranger = await person({ name: 'stranger' })
        expect(await freeplanService.takeFreeRun({ userId: stranger.userId, sessionId })).toBe(
            false
        )
        expect(await freeplanService.takeFreeRun({ userId: user.userId, sessionId })).toBe(true)
        // a second send while it runs is not free
        expect(await freeplanService.takeFreeRun({ userId: user.userId, sessionId })).toBe(false)

        // not queued: the claim goes back and can be taken again
        await freeplanService.releaseFreeRun({ sessionId })
        expect(await freeplanService.takeFreeRun({ userId: user.userId, sessionId })).toBe(true)
        await freeplanService.releaseFreeRun({ sessionId })

        await prisma.message.create({
            data: { sessionId, role: 'ASSISTANT', content: 'done', sequence: 1000 } as never,
        })
        // a session with an answer never turns free
        expect(await freeplanService.takeFreeRun({ userId: user.userId, sessionId })).toBe(false)
    })
})
