import { prisma } from '@december/database'
import { afterAll, describe, expect, it } from 'bun:test'

import { chargeRunUsage } from '../../src/listener'

import type { BillingSource } from '../../src/llm-source'

// The charge of one model call (AgentUsage) at the Claude 5.5 prices, against the test
// database. Prices, USD per 1M tokens:
//   Sonnet 5.5: $2 input, $10 output, cache read $0.10, cache write 1.25x input ($2.50)
//   Opus 5.5:   $4 input, $20 output, cache read $0.20, cache write 1.25x input ($5.00)
//   Haiku 5.5:  $0.10 input, $0.50 output up to 100K prompt tokens; above, $0.50 and $2.50
// 1 USD = 100 cents, so N tokens at $R per 1M cost N * R / 10,000 cents.
describe('chargeRunUsage: the price of a Claude call', () => {
    const stamp = Date.now()
    const userIds: string[] = []
    let count = 0
    const noPublish = async () => {
        // the events of a charge are not part of these tests
    }

    const runOf = async (creditBalance = 100_000) => {
        count += 1
        const user = await prisma.user.create({
            data: {
                email: `worker-charge-price-${count}-${stamp}@example.com`,
                name: 'Charge',
                creditBalance,
            },
        })
        userIds.push(user.id)
        const session = await prisma.session.create({ data: { userId: user.id, title: 'Run' } })
        return { userId: user.id, sessionId: session.id }
    }

    const charge = async (
        usage: Record<string, unknown>,
        billingSource: BillingSource = 'CREDITS',
        creditBalance?: number
    ) => {
        const run = await runOf(creditBalance)
        await chargeRunUsage(
            run.sessionId,
            { type: 'AgentUsage', ...usage },
            billingSource,
            noPublish
        )
        const events = await prisma.usageEvent.findMany({ where: { sessionId: run.sessionId } })
        const user = await prisma.user.findUniqueOrThrow({ where: { id: run.userId } })
        return { events, event: events[0]!, balance: user.creditBalance }
    }

    afterAll(async () => {
        await prisma.usageEvent.deleteMany({ where: { userId: { in: userIds } } })
        await prisma.session.deleteMany({ where: { userId: { in: userIds } } })
        await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    })

    it('charges Opus 5.5 at $4 input and $20 output per million', async () => {
        // 1M input * $4 + 1M output * $20 = $24 = 2400 cents
        const { event, balance } = await charge({
            model: 'claude-opus-5-5',
            promptTokens: 1_000_000,
            completionTokens: 1_000_000,
        })
        expect(event.costInCents).toBeCloseTo(2400, 6)
        expect(balance).toBeCloseTo(100_000 - 2400, 6)
    })

    it('charges Opus 5.5 cache reads at $0.20 and cache writes at $5.00 per million', async () => {
        // 1M cache writes * $5.00 + 1M cache reads * $0.20 = $5.20 = 520 cents
        const { event } = await charge({
            model: 'claude-opus-5-5',
            promptTokens: 0,
            completionTokens: 0,
            cacheCreationInputTokens: 1_000_000,
            cacheReadInputTokens: 1_000_000,
            promptTokensExcludeCache: true,
        })
        expect(event.costInCents).toBeCloseTo(520, 6)
        expect(event.inputTokens).toBe(2_000_000)
    })

    it('charges Sonnet 5.5 output at $10 per million', async () => {
        // 500K input * $2 + 200K output * $10 = $1 + $2 = $3 = 300 cents
        const { event } = await charge({
            model: 'claude-sonnet-5-5',
            promptTokens: 500_000,
            completionTokens: 200_000,
        })
        expect(event.costInCents).toBeCloseTo(300, 6)
    })

    it('charges Haiku 5.5 at the short prompt rate up to exactly 100K prompt tokens', async () => {
        // 100,000 input * $0.10 = $0.01 = 1 cent; 10,000 output * $0.50 = $0.005 = 0.5 cent
        const { event } = await charge({
            model: 'claude-haiku-5-5',
            promptTokens: 100_000,
            completionTokens: 10_000,
        })
        expect(event.costInCents).toBeCloseTo(1.5, 6)
    })

    it('charges Haiku 5.5 at the long prompt rate over 100K prompt tokens, output included', async () => {
        // 100,001 input * $0.50 = $0.0500005 = 5.00005 cents
        // 10,000 output * $2.50 = $0.025 = 2.5 cents; total 7.50005 cents
        const { event } = await charge({
            model: 'claude-haiku-5-5',
            promptTokens: 100_001,
            completionTokens: 10_000,
        })
        expect(event.costInCents).toBeCloseTo(7.50005, 6)
    })

    it('counts the cache tokens of Haiku 5.5 toward the 100K long prompt size', async () => {
        // prompt = 60K plain + 50K cache reads = 110K, over 100K: the long rates
        // 60,000 plain * $0.50 = $0.03 = 3 cents
        // 50,000 cache reads at 0.1x the long input rate ($0.05) = $0.0025 = 0.25 cent
        // 1,000 output * $2.50 = $0.0025 = 0.25 cent; total 3.5 cents
        const { event } = await charge({
            model: 'claude-haiku-5-5',
            promptTokens: 60_000,
            completionTokens: 1_000,
            cacheReadInputTokens: 50_000,
            promptTokensExcludeCache: true,
        })
        expect(event.costInCents).toBeCloseTo(3.5, 6)
        expect(event.inputTokens).toBe(110_000)
    })

    it('prices a call with no model at Claude Opus 5.5 and saves that model', async () => {
        // 1M input * $4 + 100K output * $20 = $4 + $2 = $6 = 600 cents
        const { event } = await charge({ promptTokens: 1_000_000, completionTokens: 100_000 })
        expect(event.model).toBe('claude-opus-5-5')
        expect(event.costInCents).toBeCloseTo(600, 6)
    })

    it('saves the cache counts as metadata when there are cache tokens', async () => {
        const { event } = await charge({
            model: 'claude-sonnet-5-5',
            promptTokens: 10,
            completionTokens: 5,
            cacheCreationInputTokens: 2_000,
            promptTokensExcludeCache: true,
        })
        expect(event.metadata).toEqual({ cacheWriteTokens: 2_000, cacheReadTokens: 0 })
        // 10 plain + 2,000 cache writes + 0 cache reads
        expect(event.inputTokens).toBe(2_010)
        expect(event.totalTokens).toBe(2_015)
    })

    it('charges cache writes kept for 1 hour at 2x the input price, and saves their count', async () => {
        const { event } = await charge({
            model: 'claude-opus-5-5',
            promptTokens: 0,
            completionTokens: 0,
            cacheCreationInputTokens: 1_000_000,
            cacheCreation1hInputTokens: 1_000_000,
            promptTokensExcludeCache: true,
        })
        // 1M * $8
        expect(event.costInCents).toBeCloseTo(800, 6)
        expect(event.metadata).toEqual({
            cacheWriteTokens: 1_000_000,
            cacheReadTokens: 0,
            cacheWrite1hTokens: 1_000_000,
        })
    })

    it('saves no metadata when the call has no cache tokens', async () => {
        const { event } = await charge({
            model: 'claude-sonnet-5-5',
            promptTokens: 10,
            completionTokens: 5,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
            promptTokensExcludeCache: true,
        })
        expect(event.metadata).toBe(null)
        expect(event.inputTokens).toBe(10)
    })

    it('prices cached tokens inside the prompt once, at the cache price (R5)', async () => {
        // OpenAI style: 1M prompt tokens hold the 400K cached ones
        const { event } = await charge({
            model: 'claude-sonnet-5-5',
            promptTokens: 1_000_000,
            completionTokens: 0,
            cacheReadInputTokens: 400_000,
        })
        expect(event.metadata).toEqual({ cacheWriteTokens: 0, cacheReadTokens: 400_000 })
        expect(event.inputTokens).toBe(1_000_000)
        // 600K plain * $2 (120 cents) + 400K cache reads * $0.10 (4 cents)
        expect(event.costInCents).toBeCloseTo(124, 6)
    })

    it('records own-key usage at the model price but never charges the wallet', async () => {
        // the price is shown to the user: 1M input * $4 + 1M output * $20 = 2400 cents on Opus
        const { event, balance } = await charge(
            {
                model: 'claude-opus-5-5',
                promptTokens: 1_000_000,
                completionTokens: 1_000_000,
                cacheReadInputTokens: 1_000_000,
                promptTokensExcludeCache: true,
            },
            'OWN_KEY',
            5_000
        )
        // 2400 cents + 1M cache reads * $0.20 (20 cents) = 2420 cents
        expect(event.costInCents).toBeCloseTo(2420, 6)
        expect(event.billingSource).toBe('OWN_KEY')
        expect(event.metadata).toEqual({ cacheWriteTokens: 0, cacheReadTokens: 1_000_000 })
        expect(balance).toBe(5_000)
    })

    it('charges a call id once, even when its usage comes twice (R7)', async () => {
        const run = await runOf(10_000)
        const usage = {
            type: 'AgentUsage',
            model: 'claude-opus-5-5',
            promptTokens: 100_000,
            completionTokens: 0,
            usageId: `dup-${stamp}`,
        }
        await chargeRunUsage(run.sessionId, usage, 'CREDITS', noPublish)
        await chargeRunUsage(run.sessionId, usage, 'CREDITS', noPublish)
        const events = await prisma.usageEvent.findMany({ where: { sessionId: run.sessionId } })
        const user = await prisma.user.findUniqueOrThrow({ where: { id: run.userId } })
        expect(events).toHaveLength(1)
        expect(events[0]!.externalRequestId).toBe(`run:dup-${stamp}`)
        // 100K input * $4 = 40 cents, taken once
        expect(user.creditBalance).toBeCloseTo(10_000 - 40, 6)
    })

    it('charges $10 per 1,000 web searches on top of the tokens, and keeps the kind', async () => {
        const { event } = await charge({
            model: 'claude-haiku-5-5',
            kind: 'search',
            promptTokens: 10_000,
            completionTokens: 1_000,
            webSearches: 3,
            promptTokensExcludeCache: true,
        })
        // 10K * $0.10 (0.1 cent) + 1K * $0.50 (0.05 cent) + 3 searches (3 cents)
        expect(event.costInCents).toBeCloseTo(3.15, 6)
        expect(event.metadata).toEqual({ kind: 'search', webSearches: 3 })
    })

    it('keeps the subagent of a subagent call, so the usage list can count them', async () => {
        const { event } = await charge({
            model: 'claude-sonnet-5-5',
            kind: 'subagent',
            subagentId: 'subagent-reviewer-1',
            promptTokens: 1_000,
            completionTokens: 100,
        })
        expect(event.metadata).toEqual({ kind: 'subagent', subagentId: 'subagent-reviewer-1' })
    })

    it('saves nothing for a session that does not exist', async () => {
        const missing = '00000000-0000-4000-8000-000000000000'
        await chargeRunUsage(
            missing,
            { type: 'AgentUsage', model: 'claude-opus-5-5', promptTokens: 10, completionTokens: 1 },
            'CREDITS',
            noPublish
        )
        expect(await prisma.usageEvent.count({ where: { sessionId: missing } })).toBe(0)
    })
})
