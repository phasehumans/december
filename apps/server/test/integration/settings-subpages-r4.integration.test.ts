import { prisma } from '@december/database'
import { setAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// settings subpages round 4: usage by model (AD1), usage csv (AD2), mcp Retry (R7)
const stamp = Date.now()
const queued: Array<{ name: string; data: any }> = []
let queueFails = false

let owner: { userId: string; token: string }
let stranger: { userId: string; token: string }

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

const range = 'periodStart=2026-11-01T00:00:00.000Z&periodEnd=2026-11-30T23:59:59.000Z'

const addEvent = (data: {
    userId: string
    model: string
    at: string
    costInCents?: number
    inputTokens?: number
    outputTokens?: number
    billingSource?: 'CREDITS' | 'OWN_KEY'
    sessionId?: string
}) => {
    const {
        userId,
        model,
        at,
        costInCents = 0,
        inputTokens = 0,
        outputTokens = 0,
        billingSource = 'CREDITS',
        sessionId,
    } = data
    const createdAt = new Date(at)
    return prisma.usageEvent.create({
        data: {
            userId,
            sessionId,
            model,
            inputTokens,
            outputTokens,
            totalTokens: inputTokens + outputTokens,
            costInCents,
            billingSource,
            periodStart: createdAt,
            periodEnd: createdAt,
            createdAt,
        },
    })
}

beforeAll(async () => {
    setAgentQueue({
        add: async (name: string, data: any) => {
            if (queueFails) throw new Error('redis is down')
            queued.push({ name, data })
            return { id: `job-${queued.length}` }
        },
    } as any)
    owner = await createSignedInUser({ email: `settings-r4-${stamp}@example.com` })
    stranger = await createSignedInUser({ email: `settings-r4-other-${stamp}@example.com` })

    // a title that a spreadsheet would run as a formula
    const session = await prisma.session.create({
        data: {
            userId: owner.userId,
            title: '=HYPERLINK("http://evil.test","fix, the \"login\"")',
        },
    })
    await addEvent({
        userId: owner.userId,
        sessionId: session.id,
        model: 'claude-sonnet-4-5',
        at: '2026-11-10T10:00:00.000Z',
        costInCents: 120.5,
        inputTokens: 1000,
        outputTokens: 200,
    })
    await addEvent({
        userId: owner.userId,
        model: 'claude-sonnet-4-5',
        at: '2026-11-11T10:00:00.000Z',
        costInCents: 30,
        inputTokens: 300,
        outputTokens: 100,
    })
    await addEvent({
        userId: owner.userId,
        model: 'gpt-4-1-mini',
        at: '2026-11-12T10:00:00.000Z',
        costInCents: 99,
        inputTokens: 5000,
        outputTokens: 0,
        billingSource: 'OWN_KEY',
    })
    // out of the period, and another user's
    await addEvent({
        userId: owner.userId,
        model: 'claude-opus-4-1',
        at: '2026-10-01T10:00:00.000Z',
        costInCents: 500,
    })
    await addEvent({
        userId: stranger.userId,
        model: 'claude-sonnet-4-5',
        at: '2026-11-10T10:00:00.000Z',
        costInCents: 700,
        inputTokens: 10,
    })
})

afterAll(async () => {
    setAgentQueue(null)
    const ids = [owner.userId, stranger.userId]
    await prisma.usageEvent.deleteMany({ where: { userId: { in: ids } } })
    await prisma.userMcpServer.deleteMany({ where: { userId: { in: ids } } })
    await prisma.session.deleteMany({ where: { userId: { in: ids } } })
    for (const id of ids) {
        await cleanupTestUser({ id })
    }
})

beforeEach(() => {
    queued.length = 0
    queueFails = false
})

describe('GET /billing/credits/history: models (AD1)', () => {
    it('sums each model of the period, credits cost only, most cost first', async () => {
        const res = await as(owner.token).get(`/billing/credits/history?${range}`)

        expect(res.status).toBe(200)
        expect(res.body.data.models).toEqual([
            {
                model: 'claude-sonnet-4-5',
                modelLabel: 'Claude Sonnet 4.5',
                costInCents: 150.5,
                totalTokens: 1600,
                ownKeyTokens: 0,
            },
            {
                model: 'gpt-4-1-mini',
                modelLabel: 'GPT-4.1 Mini',
                // paid with the user's own key: no cost in december credits
                costInCents: 0,
                totalTokens: 5000,
                ownKeyTokens: 5000,
            },
        ])
    })

    it('has no models for a period with no usage', async () => {
        const res = await as(owner.token).get(
            '/billing/credits/history?periodStart=2026-01-01T00:00:00.000Z&periodEnd=2026-01-31T00:00:00.000Z'
        )
        expect(res.status).toBe(200)
        expect(res.body.data.models).toEqual([])
    })
})

describe('GET /billing/credits/export (AD2)', () => {
    it("is a csv of the period with the user's rows only, oldest first", async () => {
        const res = await as(owner.token).get(`/billing/credits/export?${range}`)

        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toContain('text/csv')
        expect(res.headers['content-disposition']).toMatch(
            /^attachment; filename="december-usage-\d{4}-\d{2}-\d{2}\.csv"$/
        )
        expect(res.headers['cache-control']).toContain('no-store')
        const lines = res.text.trimEnd().split('\r\n')
        expect(lines[0]).toBe(
            'date,session,model,input_tokens,output_tokens,total_tokens,cost_usd,paid_with'
        )
        expect(lines).toHaveLength(4)
        expect(res.text).not.toContain('claude-opus-4-1')
        expect(res.text).not.toContain('7.0000')
        expect(
            lines.some((line) => line.includes('gpt-4-1-mini') && line.endsWith(',0.00,own key'))
        ).toBe(true)
        expect(lines.some((line) => line.endsWith(',0.3000,credits'))).toBe(true)
    })

    it('a cell that starts like a formula gets a quote first, and commas stay in one cell', async () => {
        const res = await as(owner.token).get(`/billing/credits/export?${range}`)
        const row = res.text.split('\r\n').find((line) => line.includes('HYPERLINK'))!
        expect(row).toContain(`"'=HYPERLINK(""http://evil.test"",""fix, the ""login"""")"`)
        expect(row).toContain(',1.2050,credits')
    })

    it('filters by what paid', async () => {
        const res = await as(owner.token).get(
            `/billing/credits/export?${range}&billingSource=OWN_KEY`
        )
        expect(res.status).toBe(200)
        expect(res.text.trimEnd().split('\r\n')).toHaveLength(2)
    })

    it('refuses a period that ends before it starts, and an unknown field', async () => {
        const backwards = await as(owner.token).get(
            '/billing/credits/export?periodStart=2026-11-30T00:00:00.000Z&periodEnd=2026-11-01T00:00:00.000Z'
        )
        expect(backwards.status).toBe(400)
        const extra = await as(owner.token).get(
            `/billing/credits/export?${range}&userId=${stranger.userId}`
        )
        expect(extra.status).toBe(400)
    })

    it('needs a signed in user', async () => {
        const res = await request(app)
            .get(`/api/v1/billing/credits/export?${range}`)
            .set('x-forwarded-for', getRandomIP())
        expect(res.status).toBe(401)
    })
})

describe('POST /connections/mcps/:name/check (R7)', () => {
    const saveServer = (userId: string, name: string) =>
        prisma.userMcpServer.create({
            data: {
                userId,
                name,
                url: 'https://mcp.example.test/mcp',
                status: 'error',
                lastError: 'HTTP 401',
                checkedAt: new Date('2026-11-25T09:00:00.000Z'),
            },
        })

    it('queues a check of the saved server and answers with its last check time', async () => {
        const server = await saveServer(owner.userId, 'broken')

        const res = await as(owner.token).post('/connections/mcps/broken/check')

        expect(res.status).toBe(202)
        expect(res.body.data).toEqual({ queued: true, checkedAt: '2026-11-25T09:00:00.000Z' })
        expect(queued).toEqual([
            {
                name: 'mcp_check',
                data: { taskType: 'mcp_check', userId: owner.userId, mcpServerId: server.id },
            },
        ])
    })

    it("answers 404 for a name the user has not saved, and for another user's server", async () => {
        await saveServer(stranger.userId, 'theirs')

        const missing = await as(owner.token).post('/connections/mcps/nothing/check')
        const theirs = await as(owner.token).post('/connections/mcps/theirs/check')

        expect(missing.status).toBe(404)
        expect(theirs.status).toBe(404)
        expect(queued).toEqual([])
    })

    it('answers 503 when the queue is down', async () => {
        await saveServer(owner.userId, 'queue-down')
        queueFails = true

        const res = await as(owner.token).post('/connections/mcps/queue-down/check')

        expect(res.status).toBe(503)
    })

    it('needs a signed in user', async () => {
        const res = await request(app)
            .post('/api/v1/connections/mcps/broken/check')
            .set('x-forwarded-for', getRandomIP())
        expect(res.status).toBe(401)
    })
})
