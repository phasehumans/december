import { describe, expect, it } from 'bun:test'

import {
    createBudgetedLlm,
    FREE_PLAN_MAX_OUTPUT_TOKENS,
    FREE_PLAN_TOOLS,
    FreePlanBudgetError,
    withFreePlan,
} from '../../src/free-plan'

import type { LLMProvider } from '@december/providers'

// the $1 cap of a free plan (G4): a call that could go over never goes out
const fakeLlm = (usage: { inputTokens: number; outputTokens: number }) => {
    const asked: Array<Record<string, unknown>> = []
    const llm = {
        id: 'anthropic',
        name: 'fake',
        webSearch: { search: async () => [] },
        async *stream(
            _messages: unknown,
            _tools: unknown,
            _system: unknown,
            options: Record<string, unknown>
        ) {
            asked.push(options)
            yield { type: 'text', text: 'ok' }
            // the shape the Anthropic client yields
            yield {
                type: 'usage',
                promptTokens: usage.inputTokens,
                completionTokens: usage.outputTokens,
                promptTokensExcludeCache: true,
            }
        },
    } as unknown as LLMProvider
    return { llm, asked }
}

const drain = async (stream: AsyncIterable<unknown>) => {
    for await (const _chunk of stream) {
        // reading to the end is the call
    }
}

describe('createBudgetedLlm', () => {
    it('clamps the answer length and drops web search', async () => {
        const { llm, asked } = fakeLlm({ inputTokens: 100, outputTokens: 10 })
        const budget = createBudgetedLlm({
            llm,
            model: 'claude-opus-5-5',
            capInCents: 100,
            spentInCents: 0,
        })
        expect(budget.llm.webSearch).toBeUndefined()
        await drain(budget.llm.stream([], [], 'sys', { max_tokens: 64000 } as never))
        expect(asked[0].max_tokens).toBe(FREE_PLAN_MAX_OUTPUT_TOKENS)
        expect(budget.exceeded()).toBe(false)
    })

    it('refuses a call that could pass the cap, and says so', async () => {
        const { llm, asked } = fakeLlm({ inputTokens: 100, outputTokens: 10 })
        const budget = createBudgetedLlm({
            llm,
            model: 'claude-opus-5-5',
            capInCents: 100,
            // 6000 answer tokens alone cost more than the 5 cents left
            spentInCents: 95,
        })
        await expect(drain(budget.llm.stream([], [], 'sys', {} as never))).rejects.toBeInstanceOf(
            FreePlanBudgetError
        )
        expect(asked).toHaveLength(0)
        expect(budget.exceeded()).toBe(true)
    })

    it('counts what each call spent, so later calls stop before the cap', async () => {
        // each call: 50K input and 4K output on Opus, about 28 cents
        const { llm, asked } = fakeLlm({ inputTokens: 50_000, outputTokens: 4_000 })
        const budget = createBudgetedLlm({
            llm,
            model: 'claude-opus-5-5',
            capInCents: 100,
            spentInCents: 0,
        })
        // a request about as big as the 50K tokens its usage says
        const messages = [{ role: 'user', content: 'x'.repeat(150_000) }]
        let calls = 0
        try {
            for (let i = 0; i < 10; i += 1) {
                await drain(budget.llm.stream(messages as never, [], 'sys', {} as never))
                calls += 1
            }
        } catch (error) {
            expect(error).toBeInstanceOf(FreePlanBudgetError)
        }
        expect(calls).toBeGreaterThan(0)
        expect(calls).toBeLessThan(4)
        expect(asked).toHaveLength(calls)
        expect(budget.exceeded()).toBe(true)
    })
})

describe('the free run shape', () => {
    it('has only read and plan tools', () => {
        for (const name of ['bash', 'write_file', 'edit_file', 'web_fetch', 'web_search']) {
            expect(FREE_PLAN_TOOLS.has(name)).toBe(false)
        }
        expect(FREE_PLAN_TOOLS.has('update_plan')).toBe(true)
    })

    it('asks for a plan and no changes', () => {
        const prompt = withFreePlan('Add dark mode')
        expect(prompt.startsWith('Add dark mode')).toBe(true)
        expect(prompt).toContain('update_plan')
        expect(prompt).toContain('Do not change anything')
    })
})
