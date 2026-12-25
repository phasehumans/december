import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { MAX_TURNS_PER_RUN, runAgentLoop } from '../../src/agent-loop'
import {
    createOpenPlanStopCheck,
    lastPlanItems,
    OPEN_PLAN_NUDGES_PER_TURN,
    openPlanItems,
} from '../../src/utils/plan-stop-check'

import type { LLMProvider } from '@december/providers'
import type { AgentMessage } from '@december/shared'

const echoTool = {
    name: 'echo',
    description: 'echo',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => 'ok',
}

const planCall = (id: string, items: Array<{ text: string; status: string }>): AgentMessage[] => [
    {
        role: 'assistant',
        content: '',
        toolCalls: [{ id, name: 'update_plan', input: JSON.stringify({ items }) }],
    },
    { role: 'tool', content: 'Plan updated.', toolCallId: id, toolName: 'update_plan' },
]

describe('#706: the host can end a run before a model call', () => {
    const scripted = (answers: number) => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                calls++
                if (calls > answers) {
                    yield { type: 'text', text: 'done' } as any
                    return
                }
                yield {
                    type: 'tool_call',
                    toolCall: { id: `t${calls}`, name: 'echo', input: '{}' },
                } as any
            },
        }
        const agent = new Agent({
            systemPrompt: 'x',
            llm,
            tools: [echoTool],
            operations: {} as any,
        })
        return { agent, calls: () => calls }
    }
    const run = async (agent: Agent) => {
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)
        return events
    }

    it('stops after the tools of the last answer, and keeps queued messages', async () => {
        const { agent, calls } = scripted(10)
        let asked = 0
        agent.hooks = { beforeModelCall: async () => ({ stop: ++asked > 2 }) }
        agent.followUpQueue.push({ role: 'user', content: 'later' })

        const events = await run(agent)

        expect(calls()).toBe(2)
        expect(asked).toBe(3)
        // each tool call of the last answer has its result
        expect(agent.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 't2' })
        expect(agent.messages[0]!.isUI).toBeUndefined()
        expect(agent.followUpQueue.length).toBe(1)
        expect(events.some((e) => e.type === 'AgentError')).toBe(false)
        expect(events.at(-1).type).toBe('AgentEnd')
    })

    it('a stop before the first call hides the prompt that got no answer', async () => {
        const { agent, calls } = scripted(1)
        agent.hooks = { beforeModelCall: async () => ({ stop: true }) }
        await run(agent)
        expect(calls()).toBe(0)
        expect(agent.messages.at(-1)).toMatchObject({ role: 'user', content: 'go', isUI: true })
    })

    it('a hook that does not stop changes nothing', async () => {
        const { agent, calls } = scripted(1)
        agent.hooks = { beforeModelCall: async () => undefined }
        const events = await run(agent)
        expect(calls()).toBe(2)
        expect(agent.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'done' })
        expect(events.at(-1).type).toBe('AgentEnd')
    })
})

describe('ST1-B: the turn limit of a run', () => {
    it('is 400 turns', () => {
        expect(MAX_TURNS_PER_RUN).toBe(400)
    })

    it('ends with TurnLimitReached, not as a normal finish, and leaves queued messages', async () => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                calls++
                yield {
                    type: 'tool_call',
                    toolCall: { id: `t${calls}`, name: 'echo', input: '{}' },
                } as any
            },
        }
        const agent = new Agent({
            systemPrompt: 'x',
            llm,
            tools: [echoTool],
            operations: {} as any,
        })
        agent.followUpQueue.push({ role: 'user', content: 'later' })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)

        expect(calls).toBe(MAX_TURNS_PER_RUN)
        const limit = events.findIndex((e) => e.type === 'TurnLimitReached')
        expect(limit).toBeGreaterThan(-1)
        expect(events[limit].limit).toBe(MAX_TURNS_PER_RUN)
        expect(events[limit + 1]?.type).toBe('AgentEnd')
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        // the next run (Continue) takes the queued message, not this one
        expect(agent.followUpQueue.length).toBe(1)
    })

    it('a run that ends by itself sends no TurnLimitReached', async () => {
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                yield { type: 'text', text: 'done' }
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)
        expect(events.some((e) => e.type === 'TurnLimitReached')).toBe(false)
    })
})

describe('ST4-B: a failed compaction', () => {
    it('does not fail the run: the model call goes on with the old context', async () => {
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                yield { type: 'text', text: 'done' }
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        let tries = 0
        agent.conversation.compactIfNeeded = async () => {
            tries++
            throw new Error('the summary request failed')
        }

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)

        expect(tries).toBe(1)
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(events.some((e) => e.type === 'ContextCompacted')).toBe(false)
        expect(events.filter((e) => e.type === 'StreamChunk').map((e) => e.content)).toEqual([
            'done',
        ])
    })
})

describe('ST2-B: the open plan stop check', () => {
    it('reads the last plan call that worked', () => {
        const messages: AgentMessage[] = [
            { role: 'user', content: 'go' },
            ...planCall('p1', [{ text: 'a', status: 'pending' }]),
            {
                role: 'assistant',
                content: '',
                toolCalls: [{ id: 'p2', name: 'update_plan', input: '{"items":[]}' }],
            },
            { role: 'tool', content: 'Error: the plan needs at least one item.', toolCallId: 'p2' },
        ]
        expect(lastPlanItems(messages)).toEqual([{ text: 'a', status: 'pending' }])
        expect(openPlanItems([{ role: 'user', content: 'go' }])).toEqual([])
    })

    it('nudges while plan items are open, at most twice for one message of the user', async () => {
        const messages: AgentMessage[] = [
            { id: 'u1', role: 'user', content: 'build it' },
            ...planCall('p1', [
                { text: 'Write the page', status: 'done' },
                { text: 'Run the tests', status: 'in_progress' },
                { text: 'Fix the lint', status: 'pending' },
            ]),
            { role: 'assistant', content: 'Working on the tests now.' },
        ]
        const check = createOpenPlanStopCheck(() => messages)

        const first = await check()
        expect(first?.continue).toBe(true)
        expect(first?.message).toContain('- Run the tests\n- Fix the lint')
        expect(first?.message).not.toContain('Write the page')
        messages.push({ role: 'user', content: first!.message })

        expect((await check())?.continue).toBe(true)
        expect(OPEN_PLAN_NUDGES_PER_TURN).toBe(2)
        expect(await check()).toBeUndefined()

        // a new message of the user starts a new count
        messages.push({ id: 'u2', role: 'user', content: 'go on' })
        expect((await check())?.continue).toBe(true)
    })

    it('lets the run end when every plan item is done', async () => {
        const messages: AgentMessage[] = [
            { role: 'user', content: 'go' },
            ...planCall('p1', [{ text: 'a', status: 'done' }]),
        ]
        expect(await createOpenPlanStopCheck(() => messages)()).toBeUndefined()
    })

    it('in the loop: a text reply with open items goes on, and the run ends after the nudges', async () => {
        let calls = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                calls++
                if (calls === 1) {
                    yield {
                        type: 'tool_call',
                        toolCall: {
                            id: 'p1',
                            name: 'update_plan',
                            input: JSON.stringify({
                                items: [{ text: 'Step one', status: 'in_progress' }],
                            }),
                        },
                    } as any
                    return
                }
                yield { type: 'text', text: `progress ${calls}` }
            },
        }
        const agent = new Agent({
            systemPrompt: 'x',
            llm,
            tools: [
                {
                    name: 'update_plan',
                    description: 'plan',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async () => 'Plan updated (0/1 done).',
                },
            ],
            operations: {} as any,
        })
        agent.hooks = { beforeStop: createOpenPlanStopCheck(() => agent.messages) }
        for await (const _ of runAgentLoop(agent, 'go')) {
            // consume
        }
        // the plan call, the first reply, then one reply after each of the 2 nudges
        expect(calls).toBe(4)
    })
})
