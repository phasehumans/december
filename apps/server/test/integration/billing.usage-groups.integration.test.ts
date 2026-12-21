import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

// G1-A: the calls stay one row each in the table, and the usage list sums them by session
const get = (token: string, path: string) =>
    request(app)
        .get(`/api/v1${path}`)
        .set('x-forwarded-for', getRandomIP())
        .set('Authorization', `Bearer ${token}`)

const stamp = Date.now()
const range = 'periodStart=2026-04-01T00:00:00.000Z&periodEnd=2026-04-03T23:59:59.999Z'
let userId = ''
let token = ''
let sessionId = ''

const addEvent = (data: {
    at: string
    model?: string
    costInCents?: number
    totalTokens?: number
    billingSource?: 'CREDITS' | 'OWN_KEY'
    sessionId?: string
    metadata?: Record<string, unknown>
}) => {
    const { at, model = 'claude-opus-5-5', costInCents = 1, totalTokens = 100 } = data
    const createdAt = new Date(at)
    return prisma.usageEvent.create({
        data: {
            userId,
            sessionId: data.sessionId,
            model,
            // four fifths in, one fifth out
            inputTokens: (totalTokens * 4) / 5,
            outputTokens: totalTokens / 5,
            totalTokens,
            costInCents,
            billingSource: data.billingSource,
            metadata: data.metadata as any,
            periodStart: createdAt,
            periodEnd: createdAt,
            createdAt,
        },
    })
}

beforeAll(async () => {
    const user = await createSignedInUser({
        email: `usage-groups-${stamp}@example.com`,
        name: 'Usage Groups',
    })
    userId = user.userId
    token = user.token
    const session = await prisma.session.create({ data: { userId, title: 'Fix the login' } })
    sessionId = session.id

    // a cloud session: 3 answer calls, 2 subagents, a compaction and a search
    for (const minute of ['00', '01', '02']) {
        await addEvent({ at: `2026-04-02T10:${minute}:00.000Z`, sessionId, costInCents: 10 })
    }
    await addEvent({
        at: '2026-04-02T10:03:00.000Z',
        sessionId,
        model: 'claude-sonnet-5-5',
        costInCents: 4,
        metadata: { kind: 'subagent', subagentId: 'a' },
    })
    await addEvent({
        at: '2026-04-02T10:04:00.000Z',
        sessionId,
        model: 'claude-sonnet-5-5',
        costInCents: 4,
        metadata: { kind: 'subagent', subagentId: 'b' },
    })
    await addEvent({
        at: '2026-04-02T10:05:00.000Z',
        sessionId,
        costInCents: 6,
        metadata: { kind: 'compaction' },
    })
    await addEvent({
        at: '2026-04-02T10:06:00.000Z',
        sessionId,
        model: 'claude-haiku-5-5',
        costInCents: 2,
        metadata: { kind: 'search', webSearches: 2 },
    })
    // a terminal session: two calls
    for (const minute of ['00', '30']) {
        await addEvent({
            at: `2026-04-02T12:${minute}:00.000Z`,
            costInCents: 5,
            metadata: {
                requestedModel: 'claude-opus-5-5',
                cliSessionId: 'cli-1',
                cliSessionTitle: 'Write tests',
            },
        })
    }
    // an older terminal call with no session, and the AI search total of a day
    await addEvent({
        at: '2026-04-01T09:00:00.000Z',
        costInCents: 3,
        metadata: { requestedModel: 'claude-opus-5-5' },
    })
    await addEvent({
        at: '2026-04-01T08:00:00.000Z',
        model: 'claude-haiku-5-5',
        metadata: { type: 'search-filters', calls: 4 },
    })
    // own-key calls of another session
    const own = await prisma.session.create({ data: { userId, title: 'Own key run' } })
    await addEvent({
        at: '2026-04-03T08:00:00.000Z',
        sessionId: own.id,
        model: 'gpt-5.5',
        billingSource: 'OWN_KEY',
        costInCents: 50,
    })
}, 30_000)

afterAll(async () => {
    await prisma.usageEvent.deleteMany({ where: { userId } })
    await prisma.session.deleteMany({ where: { userId } })
    await cleanupTestUser({ id: userId })
})

describe('GET /billing/credits/history?group=session', () => {
    it('lists one row for each session, newest first', async () => {
        const res = await get(token, `/billing/credits/history?${range}&group=session`)
        expect(res.status).toBe(200)
        const { groups, total } = res.body.data
        expect(total).toBe(5)
        expect(groups.map((g: any) => g.source)).toEqual([
            'session',
            'cli',
            'session',
            'terminal',
            'daily',
        ])
        expect(res.body.data.events).toBeUndefined()
    })

    it('sums a cloud session and splits it by kind', async () => {
        const res = await get(token, `/billing/credits/history?${range}&group=session`)
        const row = res.body.data.groups.find((g: any) => g.sessionId === sessionId)
        expect(row.title).toBe('Fix the login')
        expect(row.calls).toBe(7)
        expect(row.costInCents).toBeCloseTo(46, 6)
        expect(row.totalTokens).toBe(700)
        expect(row.model).toBe('claude-opus-5-5')
        expect(row.otherModels).toBe(2)
        expect(row.ownKeyOnly).toBe(false)
        const kinds = Object.fromEntries(row.parts.map((p: any) => [p.kind, p]))
        expect(kinds.agent).toMatchObject({ calls: 3, costInCents: 30 })
        // each part carries its input and output tokens
        expect(kinds.agent.inputTokens).toBe((kinds.agent.totalTokens * 4) / 5)
        expect(kinds.agent.outputTokens).toBe(kinds.agent.totalTokens / 5)
        expect(kinds.subagent).toMatchObject({ calls: 2, subagents: 2, costInCents: 8 })
        expect(kinds.compaction).toMatchObject({ calls: 1, costInCents: 6 })
        expect(kinds.search).toMatchObject({ calls: 1, model: 'claude-haiku-5-5' })
        expect(row.lastAt).toBe('2026-04-02T10:06:00.000Z')
    })

    it('names a terminal session by its title, and rows with no session by what they are', async () => {
        const res = await get(token, `/billing/credits/history?${range}&group=session`)
        const groups = res.body.data.groups
        const cli = groups.find((g: any) => g.source === 'cli')
        expect(cli).toMatchObject({ title: 'Write tests', calls: 2 })
        expect(cli.costInCents).toBeCloseTo(10, 6)
        expect(groups.find((g: any) => g.source === 'daily')).toMatchObject({
            type: 'search-filters',
            day: '2026-04-01',
            dailyCalls: 4,
        })
        expect(groups.find((g: any) => g.source === 'terminal').costInCents).toBeCloseTo(3, 6)
    })

    it('an own-key session costs nothing on credits', async () => {
        const res = await get(token, `/billing/credits/history?${range}&group=session`)
        const own = res.body.data.groups[0]
        expect(own).toMatchObject({ title: 'Own key run', ownKeyOnly: true, costInCents: 0 })
    })

    it('pages count rows, not calls, and the totals stay for the whole range', async () => {
        const page = await get(
            token,
            `/billing/credits/history?${range}&group=session&limit=2&offset=2`
        )
        expect(page.body.data.groups).toHaveLength(2)
        expect(page.body.data.total).toBe(5)
        expect(page.body.data.groups[0].sessionId).toBe(sessionId)
        const all = await get(token, `/billing/credits/history?${range}`)
        expect(page.body.data.totals).toEqual(all.body.data.totals)
        const past = await get(
            token,
            `/billing/credits/history?${range}&group=session&limit=2&offset=10`
        )
        expect(past.body.data.groups).toEqual([])
        expect(past.body.data.total).toBe(5)
    })

    it('the source filter applies to the rows', async () => {
        const res = await get(
            token,
            `/billing/credits/history?${range}&group=session&billingSource=OWN_KEY`
        )
        expect(res.body.data.total).toBe(1)
    })

    // Chrome sends Asia/Calcutta, a name Postgres does not know: the query gets no zone name
    it('groups rows with no session by the day of a time zone the database does not know', async () => {
        await addEvent({
            at: '2026-04-05T20:00:00.000Z',
            metadata: { requestedModel: 'claude-opus-5-5' },
        })
        const late = 'periodStart=2026-04-05T00:00:00.000Z&periodEnd=2026-04-06T23:59:59.999Z'
        const india = await get(
            token,
            `/billing/credits/history?${late}&group=session&timezone=Asia%2FCalcutta`
        )
        expect(india.status).toBe(200)
        expect(india.body.data.groups.map((g: any) => g.day)).toEqual(['2026-04-06'])
        const utc = await get(token, `/billing/credits/history?${late}&group=session&timezone=UTC`)
        expect(utc.body.data.groups.map((g: any) => g.day)).toEqual(['2026-04-05'])
        // a page past the end counts the rows with the same days
        const past = await get(
            token,
            `/billing/credits/history?${late}&group=session&timezone=Asia%2FCalcutta&offset=10`
        )
        expect(past.status).toBe(200)
        expect(past.body.data.total).toBe(1)
    })

    it('keeps the day of the time zone for a call before the days of the chart', async () => {
        await addEvent({
            at: '2025-01-01T20:00:00.000Z',
            metadata: { requestedModel: 'claude-opus-5-5' },
        })
        const long = 'periodStart=2024-12-01T00:00:00.000Z&periodEnd=2025-12-31T23:59:59.999Z'
        const res = await get(
            token,
            `/billing/credits/history?${long}&group=session&timezone=Asia%2FCalcutta`
        )
        expect(res.status).toBe(200)
        expect(res.body.data.groups.map((g: any) => g.day)).toEqual(['2025-01-02'])
    })

    it('the csv keeps one line per call with its session and kind (G5-A)', async () => {
        const res = await get(token, `/billing/credits/export?${range}`)
        const lines = res.text.trimEnd().split('\r\n')
        expect(lines).toHaveLength(13)
        expect(lines.some((line) => line.includes(',Fix the login,subagent,'))).toBe(true)
        expect(lines.some((line) => line.includes(',Write tests,agent,'))).toBe(true)
        expect(lines.some((line) => line.includes(',AI search,ai search,'))).toBe(true)
        expect(lines.some((line) => line.includes(',Terminal,agent,'))).toBe(true)
    })
})
