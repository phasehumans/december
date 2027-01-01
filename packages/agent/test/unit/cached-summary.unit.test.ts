import { anthropicProvider } from '@december/providers'
import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { ConversationManager } from '../../src/conversation-manager'
import {
    compactContextIfNeeded,
    CREDITS_COMPACT_RATIO,
    estimateTokens,
    resolveCompactThreshold,
} from '../../src/utils/compaction'
import { cachedSummaryRequest } from '../../src/utils/model-request'
import { MockLLM } from '../mock-provider'

import type { Message, Tool } from '@december/shared'

const readTool: Tool = {
    name: 'read_file',
    description: 'Reads a file',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => 'x'.repeat(4_000),
} as any

/** a request as the cache sees it: with no cache marks */
const unmarked = (value: unknown) =>
    JSON.parse(JSON.stringify(value, (key, v) => (key === 'cache_control' ? undefined : v)))

/** Claude as a fake client: it reads a file `steps` times, then answers */
const fakeClaude = (data: { steps: number; summary: unknown[] }) => {
    const { steps, summary } = data
    const payloads: any[] = []
    let step = 0
    const isSummary = (payload: any) =>
        JSON.stringify(payload.messages.at(-1)).includes('Stop the work here')
    const client: any = {
        messages: {
            create: async (payload: any) => {
                payloads.push(structuredClone(payload))
                return (async function* () {
                    yield {
                        type: 'message_start',
                        message: {
                            usage: { input_tokens: 1, cache_read_input_tokens: step * 1_000 },
                        },
                    }
                    if (isSummary(payload)) {
                        yield* summary as any
                        return
                    }
                    step++
                    if (step <= steps) {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: {
                                type: 'tool_use',
                                id: `tu_${step}`,
                                name: 'read_file',
                                input: {},
                            },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'input_json_delta', partial_json: '{}' },
                        }
                    } else {
                        yield {
                            type: 'content_block_start',
                            index: 0,
                            content_block: { type: 'text', text: '' },
                        }
                        yield {
                            type: 'content_block_delta',
                            index: 0,
                            delta: { type: 'text_delta', text: 'done' },
                        }
                    }
                })()
            },
        },
    }
    return { llm: anthropicProvider(undefined, undefined, client), payloads, isSummary }
}

const textAnswer = (text: string) => [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
]

const runWith = async (data: { summary: unknown[] }) => {
    const claude = fakeClaude({ steps: 30, summary: data.summary })
    const agent = new Agent({
        systemPrompt: 'You are December.',
        llm: claude.llm,
        tools: [readTool],
        operations: {} as any,
        modelOptions: { model: 'claude-opus-5-5' },
        thinkingLevel: 'medium',
    })
    agent.promptCacheTtl = '1h'
    // a small window: 80% of it is 25k
    agent.setContextWindowSource(() => 31_250)
    agent.compactAtRatio = CREDITS_COMPACT_RATIO
    const events: any[] = []
    for await (const event of runAgentLoop(agent, 'read the files')) events.push(event)
    return { ...claude, events, agent }
}

describe('the summary of a long conversation reads the prompt cache (W3)', () => {
    it('sends the last request again, with the instruction at its end', async () => {
        const { payloads, isSummary, events } = await runWith({
            summary: textAnswer('## Goal\nread the files'),
        })
        const at = payloads.findIndex(isSummary)
        expect(at).toBeGreaterThan(0)
        const before = unmarked(payloads[at - 1])
        const summary = unmarked(payloads[at])

        // everything ahead of the messages is the same: tools, system, thinking, effort
        for (const part of ['model', 'tools', 'system', 'thinking', 'output_config']) {
            expect(summary[part]).toEqual(before[part])
        }
        // and the messages of the last request are the start of this one
        expect(summary.messages.slice(0, before.messages.length)).toEqual(before.messages)
        // nothing but the newest step and the instruction is new
        expect(summary.messages.length).toBe(before.messages.length + 2)

        const compacted = events.filter((e) => e.type === 'ContextCompacted')
        expect(compacted.length).toBeGreaterThan(0)
        expect(compacted[0].summary).toContain('## Goal')
        // the summary call is charged
        expect(events.some((e) => e.type === 'AgentUsage' && e.kind === 'compaction')).toBe(true)
    })

    it('a tool call in place of a summary: the history goes out as a new prompt', async () => {
        const claude = new MockLLM()
        claude.pushResponse([
            { type: 'tool_call_delta', id: 't', name: 'read_file', inputDelta: '{}' },
        ])
        claude.pushResponse('## Goal\nfrom the new prompt')
        const messages: Message[] = [{ role: 'system', content: 'x' }]
        for (let i = 0; i < 30; i++) messages.push({ role: 'user', content: 'a'.repeat(100) })

        const result = await compactContextIfNeeded(messages, claude, 10, undefined, undefined, {
            cachedRequest: (instruction) => ({
                messages: [{ role: 'user', content: instruction }],
                tools: [],
            }),
        })
        expect(claude.calls).toHaveLength(2)
        expect(result[1]!.content).toContain('from the new prompt')
    })

    it('an empty summary never takes the place of the conversation', async () => {
        const llm = new MockLLM()
        llm.pushResponse('  ')
        const messages: Message[] = [{ role: 'system', content: 'x' }]
        for (let i = 0; i < 30; i++) messages.push({ role: 'user', content: 'a'.repeat(100) })
        await expect(compactContextIfNeeded(messages, llm, 10)).rejects.toThrow('came back empty')
    })

    it('is used only while the cache can live, and for the same model', () => {
        const agent = new Agent({
            systemPrompt: 'x',
            llm: new MockLLM('anthropic'),
            tools: [readTool],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-5-5' },
        })
        agent.addMessage({ role: 'user', content: 'hi' })
        const minutesAgo = (n: number) => Date.now() - n * 60_000

        expect(cachedSummaryRequest(agent)).toBeUndefined()
        agent.promptCache = { at: minutesAgo(3) }
        expect(cachedSummaryRequest(agent)).toBeDefined()
        agent.promptCache = { at: minutesAgo(10) }
        expect(cachedSummaryRequest(agent)).toBeUndefined()
        agent.promptCacheTtl = '1h'
        expect(cachedSummaryRequest(agent)).toBeDefined()
        agent.promptCache = { at: minutesAgo(1), key: 'anthropic|claude-sonnet-5-5|medium|1' }
        expect(cachedSummaryRequest(agent)).toBeUndefined()
    })
})

describe('December credits summarize when 20% of the window is full (W2)', () => {
    const longChat = () => {
        const manager = new ConversationManager()
        manager.addMessage({ role: 'system', content: 'system' })
        // 60 steps of about 4k tokens: 240k in all
        for (let i = 0; i < 60; i++) {
            manager.addMessage({ role: 'user', content: 'a'.repeat(16_000) })
        }
        return manager
    }
    const options = { model: 'claude-opus-5-5' }

    it('at 20% of the window: 200k of 1M, and keeps under 40k of the newest messages', async () => {
        const manager = longChat()
        const llm = new MockLLM()
        llm.pushResponse('## Goal')
        const result = await manager.compactIfNeeded(llm, 1_000_000, options, undefined, {
            compactAtRatio: CREDITS_COMPACT_RATIO,
        })
        expect(result.compacted).toBe(true)
        expect(estimateTokens(manager.messages as any)).toBeLessThan(45_000)
    })

    it('without it the same chat waits for 80% of the window', async () => {
        const result = await longChat().compactIfNeeded(new MockLLM(), 1_000_000, options)
        expect(result.compacted).toBe(false)
    })

    it('the terminal uses it on December credits, not on an own key', () => {
        const make = (id: string) =>
            new Agent({ llm: new MockLLM(id), tools: [], operations: {} as any })
        expect(make('december').getCompactAtRatio()).toBe(0.2)
        expect(make('anthropic').getCompactAtRatio()).toBeUndefined()
    })

    it('never below 100k, and never later than 80% of the window', () => {
        expect(resolveCompactThreshold(1_000_000, 0.2)).toBe(200_000)
        expect(resolveCompactThreshold(200_000, 0.2)).toBe(100_000)
        expect(resolveCompactThreshold(100_000, 0.2)).toBe(80_000)
        expect(resolveCompactThreshold(1_000_000)).toBe(800_000)
    })
})
