import { describe, expect, it } from 'bun:test'

import { SessionUsage } from '../../src/agents/session-usage'
import { parseCliArgs } from '../../src/args'
import { buildSettingsFromConfig } from '../../src/settings-menu'
import {
    costLimitProblem,
    createSessionCostLimit,
    formatDollars,
    parseCostLimit,
} from '../../src/utils/cost-limit'

const MODEL = 'claude-sonnet-5-5'
/** 500,000 input tokens of the model: $1 at its published price */
const oneDollar = { model: MODEL, promptTokens: 500_000, completionTokens: 0 }

describe('a spending limit in the terminal (#706)', () => {
    it('reads an amount in dollars, and refuses what is no amount above 0', () => {
        expect(parseCostLimit('2')).toBe(2)
        expect(parseCostLimit('0.50')).toBe(0.5)
        expect(parseCostLimit('$5')).toBe(5)
        for (const bad of ['0', '-1', 'abc', '', 'true', '1e3', '5 dollars', undefined, 'off']) {
            expect(parseCostLimit(bad)).toBeUndefined()
        }
        expect(formatDollars(5)).toBe('$5')
        expect(formatDollars(2.5)).toBe('$2.50')
    })

    it('reads --max-cost as it was typed', () => {
        expect(parseCliArgs(['--print', '--max-cost', '2', 'fix it']).maxCost).toBe('2')
        expect(parseCliArgs(['--max-cost=0.5', 'fix it']).maxCost).toBe('0.5')
        expect(parseCliArgs(['--print', 'fix it']).maxCost).toBeUndefined()
        // a flag with no amount is not "no limit"
        expect(parseCostLimit(parseCliArgs(['fix it', '--max-cost']).maxCost)).toBeUndefined()
    })

    it('holds only with a published price, and not on a linked plan', () => {
        expect(costLimitProblem({ model: MODEL, authMethod: 'byok' })).toBeUndefined()
        expect(costLimitProblem({ model: MODEL, authMethod: 'december' })).toBeUndefined()
        expect(costLimitProblem({ model: MODEL, authMethod: 'subscription' })).toBe(
            'A linked plan has no cost for each call'
        )
        expect(costLimitProblem({ model: 'my-local-model', authMethod: 'byok' })).toBe(
            'The price of my-local-model is not known'
        )
        expect(costLimitProblem({ authMethod: 'byok' })).toBe('The price of the model is not known')
    })

    it('the settings row is off when the config has no limit', () => {
        const valueOf = (config: Record<string, unknown>) =>
            buildSettingsFromConfig({ providers: {}, ...config } as any).find(
                (row) => row.id === 'session_cost_limit'
            )?.value
        expect(valueOf({})).toBe('off')
        expect(valueOf({ sessionCostLimit: 0 })).toBe('off')
        expect(valueOf({ sessionCostLimit: 5 })).toBe('$5')
    })

    describe('the session limit', () => {
        const setup = (limitUsd: number | undefined, paysPerToken = true) => {
            const usage = new SessionUsage()
            const asked: string[] = []
            const state = { limitUsd, sessionId: 's1', answer: true }
            const check = createSessionCostLimit({
                limitUsd: () => state.limitUsd,
                sessionId: () => state.sessionId,
                costCents: (id) => {
                    const entry = usage.get(id, paysPerToken)
                    return entry ? entry.costCents : 0
                },
                confirm: async (question) => {
                    asked.push(question)
                    return state.answer
                },
            })
            const spend = (event: Record<string, unknown> = oneDollar) =>
                usage.add(state.sessionId, event)
            return { check, spend, asked, state }
        }

        it('is off by default: it never asks', async () => {
            const { check, spend, asked } = setup(undefined)
            for (let i = 0; i < 50; i++) spend()
            expect(await check()).toBeUndefined()
            expect(asked).toEqual([])
        })

        it('asks at the limit, and a yes raises the limit by the same amount', async () => {
            const { check, spend, asked } = setup(2)
            spend()
            expect(await check()).toBeUndefined()
            expect(asked).toEqual([])

            spend()
            expect(await check()).toBeUndefined()
            expect(asked).toEqual(['Reached $2. Continue?'])

            // $3 of the new $4: no question
            spend()
            expect(await check()).toBeUndefined()
            expect(asked).toHaveLength(1)

            spend()
            expect(await check()).toBeUndefined()
            expect(asked).toEqual(['Reached $2. Continue?', 'Reached $4. Continue?'])
        })

        it('a no stops the run, and the next call asks again', async () => {
            const { check, spend, asked, state } = setup(1)
            spend()
            state.answer = false
            expect(await check()).toEqual({ stop: true })
            expect(await check()).toEqual({ stop: true })
            expect(asked).toEqual(['Reached $1. Continue?', 'Reached $1. Continue?'])
            state.answer = true
            expect(await check()).toBeUndefined()
            expect(await check()).toBeUndefined()
            expect(asked).toHaveLength(3)
        })

        it('one call that costs more than the amount gives one question', async () => {
            const { check, spend, asked } = setup(1)
            spend({ ...oneDollar, promptTokens: 1_750_000 })
            expect(await check()).toBeUndefined()
            expect(await check()).toBeUndefined()
            expect(asked).toEqual(['Reached $1. Continue?'])
        })

        it('counts each session by itself', async () => {
            const { check, spend, asked, state } = setup(1)
            spend()
            state.sessionId = 's2'
            expect(await check()).toBeUndefined()
            expect(asked).toEqual([])
        })

        it('does not ask on a linked plan, or when a call has no published price', async () => {
            const plan = setup(1, false)
            plan.spend()
            plan.spend()
            expect(await plan.check()).toBeUndefined()
            expect(plan.asked).toEqual([])

            const unknown = setup(1)
            unknown.spend()
            unknown.spend({ model: 'my-local-model', promptTokens: 10, completionTokens: 1 })
            expect(await unknown.check()).toBeUndefined()
            expect(unknown.asked).toEqual([])
        })
    })
})
