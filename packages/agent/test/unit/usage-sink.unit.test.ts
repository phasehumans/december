import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import {
    UsageSink,
    estimateStoppedUsage,
    forwardSubagentUsage,
    toUsageEvent,
} from '../../src/usage-sink'

import type { LLMProvider } from '@december/providers'
import type { AgentEvent, AgentUsageEvent } from '@december/shared'

const usageEvent = (extra: Partial<AgentUsageEvent> = {}): AgentUsageEvent => ({
    type: 'AgentUsage',
    promptTokens: 10,
    completionTokens: 5,
    ...extra,
})

describe('toUsageEvent: one model call as an AgentUsage event', () => {
    it('gives every call its own id, so the worker charges it once (R7)', () => {
        const a = toUsageEvent({ chunk: { promptTokens: 1, completionTokens: 1 }, model: 'm' })
        const b = toUsageEvent({ chunk: { promptTokens: 1, completionTokens: 1 }, model: 'm' })
        expect(a.usageId).toBeTruthy()
        expect(a.usageId).not.toBe(b.usageId)
    })

    it('a web search chunk keeps its own model, kind and search count', () => {
        const event = toUsageEvent({
            chunk: {
                promptTokens: 900,
                completionTokens: 40,
                kind: 'search',
                model: 'claude-haiku-5-5',
                webSearches: 2,
            },
            model: 'claude-opus-5-5',
        })
        expect(event.model).toBe('claude-haiku-5-5')
        expect(event.kind).toBe('search')
        expect(event.webSearches).toBe(2)
    })

    it('the run answer has no kind', () => {
        const event = toUsageEvent({ chunk: { promptTokens: 1 }, model: 'claude-opus-5-5' })
        expect(event.kind).toBeUndefined()
        expect(event.completionTokens).toBe(0)
    })
})

describe('UsageSink: usage of calls that are not the run answer', () => {
    it('usage with no run attached waits and goes out first when a run attaches', () => {
        const sink = new UsageSink()
        sink.report(usageEvent({ kind: 'compaction' }))
        const got: AgentUsageEvent[] = []
        const detach = sink.attach((event) => got.push(event))
        sink.report(usageEvent({ kind: 'subagent' }))
        expect(got.map((e) => e.kind)).toEqual(['compaction', 'subagent'])
        detach()
        sink.report(usageEvent({ kind: 'skill' }))
        expect(got).toHaveLength(2)
        // the next run gets it
        const next: AgentUsageEvent[] = []
        sink.attach((event) => next.push(event))
        expect(next.map((e) => e.kind)).toEqual(['skill'])
    })

    it('an old run detaching does not take the usage of a newer run', () => {
        const sink = new UsageSink()
        const first: AgentUsageEvent[] = []
        const second: AgentUsageEvent[] = []
        const detachFirst = sink.attach((event) => first.push(event))
        sink.attach((event) => second.push(event))
        detachFirst()
        sink.report(usageEvent())
        expect(first).toHaveLength(0)
        expect(second).toHaveLength(1)
    })
})

describe('forwardSubagentUsage: a subagent call is charged to the parent run (R1, R2)', () => {
    it('marks the call as a subagent call with its id', () => {
        const parent = { usage: new UsageSink() }
        const got: AgentUsageEvent[] = []
        parent.usage.attach((event) => got.push(event))
        forwardSubagentUsage({ parent, event: usageEvent(), kind: 'subagent', subagentId: 's1' })
        expect(got[0]).toMatchObject({ kind: 'subagent', subagentId: 's1', promptTokens: 10 })
    })

    it("a subagent's own subagent keeps its kind and id on the way up", () => {
        const parent = { usage: new UsageSink() }
        const got: AgentUsageEvent[] = []
        parent.usage.attach((event) => got.push(event))
        forwardSubagentUsage({
            parent,
            event: usageEvent({ kind: 'subagent', subagentId: 'inner' }),
            kind: 'skill',
            subagentId: 'skill:review',
        })
        expect(got[0]).toMatchObject({ kind: 'subagent', subagentId: 'inner' })
    })

    it("a subagent's compaction counts as the subagent's", () => {
        const parent = { usage: new UsageSink() }
        const got: AgentUsageEvent[] = []
        parent.usage.attach((event) => got.push(event))
        forwardSubagentUsage({
            parent,
            event: usageEvent({ kind: 'compaction' }),
            kind: 'subagent',
            subagentId: 's2',
        })
        expect(got[0]).toMatchObject({ kind: 'subagent', subagentId: 's2' })
    })
})

describe('estimateStoppedUsage: a stopped answer is charged by estimate (Q1-a)', () => {
    it('the output is about 4 characters a token, marked as an estimate', () => {
        const event = estimateStoppedUsage({ promptTokens: 1000, outputChars: 401, model: 'm' })
        expect(event).toMatchObject({
            promptTokens: 1000,
            completionTokens: 101,
            estimated: true,
            model: 'm',
        })
        expect(event.usageId).toBeTruthy()
    })

    it('Anthropic: the call before is all in the cache now, read at the cache price', () => {
        const event = estimateStoppedUsage({
            previous: {
                promptTokens: 200,
                cacheReadInputTokens: 50_000,
                cacheCreationInputTokens: 2_000,
                promptTokensExcludeCache: true,
            },
            promptTokens: 60_000,
            outputChars: 40,
        })
        expect(event).toMatchObject({
            promptTokens: 60_000 - 52_200,
            cacheReadInputTokens: 52_200,
            promptTokensExcludeCache: true,
            completionTokens: 10,
        })
    })

    it('OpenAI style: cached tokens sit inside the prompt count', () => {
        const event = estimateStoppedUsage({
            previous: { promptTokens: 30_000, cacheReadInputTokens: 25_000 },
            promptTokens: 32_000,
            outputChars: 8,
        })
        expect(event).toMatchObject({ promptTokens: 32_000, cacheReadInputTokens: 30_000 })
        expect(event.promptTokensExcludeCache).toBeUndefined()
    })
})

describe('runAgentLoop: every model call of a run sends its usage', () => {
    it("the answer's usage carries an id, and usage reported during the run goes out", async () => {
        const ref: { agent?: Agent } = {}
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                // a subagent finishing while the answer streams
                ref.agent!.usage.report(usageEvent({ kind: 'subagent', subagentId: 'x' }))
                yield { type: 'text' as const, text: 'done' }
                yield { type: 'usage' as const, promptTokens: 100, completionTokens: 20 }
            },
        }
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        ref.agent = agent
        const usage: AgentUsageEvent[] = []
        for await (const event of runAgentLoop(agent, 'hi')) {
            if (event.type === 'AgentUsage') usage.push(event)
        }
        expect(usage).toHaveLength(2)
        expect(usage.find((e) => e.kind === 'subagent')?.subagentId).toBe('x')
        const answer = usage.find((e) => !e.kind)!
        expect(answer.promptTokens).toBe(100)
        expect(answer.usageId).toBeTruthy()
    })

    it('a stop after output began sends an estimated usage (Q1-a)', async () => {
        const llm: LLMProvider = {
            id: 'mock-slow',
            stream: async function* () {
                while (true) {
                    yield { type: 'text' as const, text: 'some words ' }
                    await new Promise((r) => setTimeout(r, 10))
                }
            },
        }
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        const events: AgentEvent[] = []
        setTimeout(() => agent.abort(), 60)
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }
        const usage = events.filter((e): e is AgentUsageEvent => e.type === 'AgentUsage')
        expect(usage).toHaveLength(1)
        expect(usage[0]!.estimated).toBe(true)
        expect(usage[0]!.completionTokens).toBeGreaterThan(0)
    })

    it('a stop before any output is not charged', async () => {
        const llm: LLMProvider = {
            id: 'mock-silent',
            stream: async function* () {
                await new Promise((r) => setTimeout(r, 500))
                yield { type: 'text' as const, text: 'late' }
            },
        }
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        const events: AgentEvent[] = []
        setTimeout(() => agent.abort(), 30)
        for await (const event of runAgentLoop(agent, 'hi')) {
            events.push(event)
        }
        expect(events.some((e) => e.type === 'AgentUsage')).toBe(false)
    })
})

describe('compaction: the summary call is charged (R3)', () => {
    it('hands the usage of the summary call to onUsage', async () => {
        const { compactContextIfNeeded } = await import('../../src/utils/compaction')
        const llm: LLMProvider = {
            id: 'mock-summary',
            stream: async function* () {
                yield { type: 'text' as const, text: 'Summary of the work' }
                yield {
                    type: 'usage' as const,
                    promptTokens: 90_000,
                    completionTokens: 800,
                    promptTokensExcludeCache: true,
                }
            },
        }
        const messages: any[] = [{ role: 'system', content: 'You are an agent' }]
        for (let i = 0; i < 25; i++) messages.push({ role: 'user', content: 'a'.repeat(100) })
        const seen: unknown[] = []
        await compactContextIfNeeded(messages, llm, 10, undefined, undefined, {
            onUsage: (usage) => seen.push(usage),
        })
        expect(seen).toEqual([
            expect.objectContaining({ promptTokens: 90_000, completionTokens: 800 }),
        ])
    })
})
