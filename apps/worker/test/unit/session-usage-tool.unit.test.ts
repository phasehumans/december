import { describe, expect, it, spyOn } from 'bun:test'

import {
    SESSION_USAGE_ERROR,
    SESSION_USAGE_TOOL_NAME,
    sessionUsageToolFor,
} from '../../src/session-usage-tool'

type Row = Record<string, unknown>

const call = (row: Row = {}): Row => ({
    sessionId: 's1',
    userId: 'u1',
    model: 'claude-sonnet-4-5',
    inputTokens: 1000,
    outputTokens: 100,
    costInCents: 1.25,
    billingSource: 'CREDITS',
    metadata: null,
    ...row,
})

/** a fake prisma that applies the `where` of the tool and returns only what it selects */
const fakeDb = (rows: Row[], sessions: Row[] = [{ id: 's1', userId: 'u1', githubRun: null }]) => {
    const find = (table: Row[]) => (args: { where: Row; select: Row }) =>
        table
            .filter((row) => Object.entries(args.where).every(([key, value]) => row[key] === value))
            .map((row) =>
                Object.fromEntries(Object.keys(args.select).map((key) => [key, row[key]]))
            )
    return {
        session: { findFirst: async (args: never) => find(sessions)(args)[0] ?? null },
        usageEvent: { findMany: async (args: never) => find(rows)(args) },
    } as never
}

const run = async (db: never, input: unknown = {}) =>
    String(
        await sessionUsageToolFor({ sessionId: 's1', userId: 'u1', db })!.execute(
            input,
            {} as never
        )
    )

describe('session_usage (#687)', () => {
    it('sums the calls of the session, with fractions of a cent', async () => {
        const text = await run(
            fakeDb([
                call({
                    inputTokens: 100_000,
                    costInCents: 40.4,
                    metadata: { cacheReadTokens: 80_000, cacheWriteTokens: 15_000 },
                }),
                call({
                    inputTokens: 20_000,
                    costInCents: 10.2,
                    metadata: { kind: 'subagent', subagentId: 'secret-id', webSearches: 2 },
                }),
            ])
        )
        expect(text).toContain('December credits charged: $0.51')
        expect(text).toContain('Model calls: 2 (agent 1, subagent 1)')
        expect(text).toContain(
            'Input tokens: 120,000 (cache read 80,000, cache write 15,000, not cached 25,000)'
        )
        expect(text).toContain('Output tokens: 200')
        expect(text).toContain('Average input of one call: 60,000 tokens')
        expect(text).toContain('Web searches with a fee: 2')
        expect(text).toContain('may not be counted yet')
        expect(text).not.toContain('Split by model')
        expect(text).not.toContain('secret-id')
    })

    it('splits by model, the most cost first', async () => {
        const text = await run(
            fakeDb([
                call({ model: 'zz-small', costInCents: 0.4 }),
                call({ model: 'zz-large', costInCents: 300 }),
                call({ model: 'zz-large', costInCents: 152 }),
            ])
        )
        expect(text).toContain('December credits charged: $4.52')
        const split = text.split('\n').filter((line) => line.startsWith('- '))
        expect(split).toHaveLength(2)
        expect(split[0]).toContain('$4.52 of December credits, 2 calls')
        expect(split[1]).toContain('less than $0.01 of December credits, 1 call,')
    })

    it('says when nothing is recorded', async () => {
        expect(await run(fakeDb([]))).toStartWith('No model calls are recorded')
    })

    it('never shows the saved cost of an own-key call as a charge', async () => {
        const ownKey = call({ billingSource: 'OWN_KEY', costInCents: 777 })
        const only = await run(fakeDb([ownKey]))
        expect(only).toContain('December credits charged: $0.00')
        expect(only).toContain("1 call ran on the user's own key")
        expect(only).not.toContain('7.77')

        const mixed = await run(fakeDb([ownKey, call({ costInCents: 25 })]))
        expect(mixed).toContain('December credits charged: $0.25')
        expect(mixed).toContain("user's own key, no December credits, 1 call")
        expect(mixed).not.toContain('7.77')
    })

    it('keeps the internal cost of a free plan call out', async () => {
        const text = await run(
            fakeDb([call({ costInCents: 0, metadata: { freePlan: true, freeCostInCents: 333.3 } })])
        )
        expect(text).toContain('1 call ran on the free plan, at no cost.')
        expect(text).not.toContain('3.33')
        expect(text).not.toContain('333')
    })

    it('names the calls with estimated tokens', async () => {
        const text = await run(fakeDb([call({ metadata: { estimated: true } })]))
        expect(text).toContain('The token counts of 1 stopped call are estimates')
    })

    it('reads only the session and the user of the run, whatever the model sends', async () => {
        const db = fakeDb([
            call(),
            call({ sessionId: 's2', costInCents: 900 }),
            call({ userId: 'u2', costInCents: 900 }),
        ])
        const text = await run(db, { sessionId: 's2', userId: 'u2', where: {} })
        expect(text).toBe(await run(db))
        expect(text).toContain('Model calls: 1')
        expect(text).toContain('December credits charged: $0.01')

        const tool = sessionUsageToolFor({ sessionId: 's1', userId: 'u1', db })!
        expect(tool.name).toBe(SESSION_USAGE_TOOL_NAME)
        expect(tool.inputSchema).toEqual({ type: 'object', properties: {} })
    })

    it('gives no numbers for a session of another user or a GitHub run', async () => {
        const other = fakeDb([call()], [{ id: 's1', userId: 'u2', githubRun: null }])
        expect(await run(other)).toBe(SESSION_USAGE_ERROR)

        const githubRun = { mode: 'issue', installationId: '1', repoFullName: 'a/b', number: 1 }
        const github = await run(fakeDb([call()], [{ id: 's1', userId: 'u1', githubRun }]))
        expect(github).toContain('private')
        expect(github).not.toContain('$')
    })

    it('is not there with no session or no user', () => {
        expect(sessionUsageToolFor({ sessionId: undefined, userId: 'u1' })).toBeNull()
        expect(sessionUsageToolFor({ sessionId: 's1', userId: undefined })).toBeNull()
    })

    it('answers a database error with a short error and does not throw', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
        const db = {
            session: { findFirst: async () => ({ githubRun: null }) },
            usageEvent: {
                findMany: async () => {
                    throw new Error('connect ECONNREFUSED db.internal')
                },
            },
        } as never
        try {
            const text = await run(db)
            expect(text).toBe(SESSION_USAGE_ERROR)
            expect(text).not.toContain('db.internal')
        } finally {
            warn.mockRestore()
        }
    })
})
