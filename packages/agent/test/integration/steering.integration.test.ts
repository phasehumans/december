import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { MockLLM } from '../mock-provider'

import type { AgentEvent } from '@december/shared'

// #621: prompts the user steers into a running turn

const toolCall = (id: string) => [
    { type: 'tool_call' as const, toolCall: { id, name: 'step', input: '{}' } },
]

const sentTexts = (llm: MockLLM, call: number) =>
    llm.calls[call]!.messages.map((m) => (typeof m.content === 'string' ? m.content : ''))

const userSteer = (content: string) => ({ role: 'user' as const, content, source: 'user' as const })

async function collect(agent: Agent, prompt: string): Promise<AgentEvent[]> {
    const events: AgentEvent[] = []
    for await (const event of runAgentLoop(agent, prompt)) events.push(event)
    return events
}

function makeAgent(
    llm: MockLLM,
    onStep: (agent: Agent, n: number) => void,
    mode?: 'all' | 'one-at-a-time'
) {
    let n = 0
    const holder: { agent?: Agent } = {}
    const tool = {
        name: 'step',
        description: 'one agent step',
        inputSchema: { type: 'object' },
        execute: async () => {
            onStep(holder.agent!, ++n)
            return 'ok'
        },
    }
    holder.agent = new Agent({
        llm,
        tools: [tool],
        operations: {} as any,
        steeringMode: mode,
    })
    return holder.agent
}

describe('steering (#621)', () => {
    it('sends a user steer to the model, unlike an isUI message', () => {
        const agent = new Agent({ llm: new MockLLM(), tools: [], operations: {} as any })
        agent.addMessage({ role: 'user', content: 'first' })
        agent.addMessage({ role: 'assistant', content: 'ok' })
        agent.addMessage({ role: 'user', content: 'steered', source: 'user' })
        agent.addMessage({ role: 'user', content: 'ui only', isUI: true })
        const sent = agent.convertToLlm(agent.messages).map((m) => m.content)
        expect(sent.some((c) => c.includes('steered'))).toBe(true)
        expect(sent.some((c) => c.includes('ui only'))).toBe(false)
    })

    it("mode 'all': prompts steered during a step are all added at the next step", async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse('done')
        const agent = makeAgent(llm, (a) => {
            a.steer(userSteer('first steer'))
            a.steer(userSteer('second steer'))
        })

        const events = await collect(agent, 'start')

        const second = sentTexts(llm, 1).join('\n')
        expect(second).toContain('first steer')
        expect(second).toContain('second steer')
        expect(llm.calls.length).toBe(2)
        expect(events.filter((e) => e.type === 'SteerInjected')).toEqual([
            { type: 'SteerInjected', content: 'first steer' },
            { type: 'SteerInjected', content: 'second steer' },
        ])
    })

    it("mode 'one-at-a-time': one steered prompt is added per step", async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse(toolCall('tc-2'))
        llm.pushResponse('done')
        const agent = makeAgent(
            llm,
            (a, n) => {
                if (n === 1) {
                    a.steer(userSteer('first steer'))
                    a.steer(userSteer('second steer'))
                }
            },
            'one-at-a-time'
        )

        await collect(agent, 'start')

        const second = sentTexts(llm, 1).join('\n')
        expect(second).toContain('first steer')
        expect(second).not.toContain('second steer')
        expect(sentTexts(llm, 2).join('\n')).toContain('second steer')
    })

    it('shows the typed text, not the expanded content, in SteerInjected', async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse('done')
        const agent = makeAgent(llm, (a) => {
            a.steer({
                role: 'user',
                content: 'see <context_file path="a.ts">x</context_file>',
                displayText: 'see @a.ts',
                source: 'user',
            })
        })

        const events = await collect(agent, 'start')

        expect(events.find((e) => e.type === 'SteerInjected')).toEqual({
            type: 'SteerInjected',
            content: 'see @a.ts',
        })
        expect(sentTexts(llm, 1).join('\n')).toContain('<context_file path="a.ts">')
    })

    it('adds task notifications without a SteerInjected event', async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse('done')
        const agent = makeAgent(llm, (a) => {
            a.steer({ role: 'user', content: 'task 1 finished' })
        })

        const events = await collect(agent, 'start')

        expect(sentTexts(llm, 1).join('\n')).toContain('task 1 finished')
        expect(events.some((e) => e.type === 'SteerInjected')).toBe(false)
    })

    it("runs a prompt steered during the model's last step in the same turn", async () => {
        const llm = new MockLLM()
        const holder: { agent?: Agent } = {}
        llm.pushResponse(() => {
            holder.agent!.steer(userSteer('late steer'))
            return 'first answer'
        })
        llm.pushResponse('second answer')
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        holder.agent = agent

        const events = await collect(agent, 'start')

        expect(llm.calls.length).toBe(2)
        expect(sentTexts(llm, 1).join('\n')).toContain('late steer')
        expect(agent.steeringQueue.length).toBe(0)
        expect(events.filter((e) => e.type === 'AgentEnd').length).toBe(1)
        expect(events.some((e) => e.type === 'SteerInjected')).toBe(true)
    })

    it('does not start another step for a steer after a model error', async () => {
        const llm = new MockLLM()
        const holder: { agent?: Agent } = {}
        llm.pushResponse(() => {
            holder.agent!.steer(userSteer('steer before error'))
            return new Error('provider down')
        })
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        holder.agent = agent

        await collect(agent, 'start')

        // The CLI takes the steer back to the input box; the loop must not send it
        expect(agent.takeUserSteers().map((m) => m.content)).toEqual(['steer before error'])
    })

    it('does not run another step for a steer after abort', async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse('should not be requested')
        const agent = makeAgent(llm, (a) => {
            a.steer(userSteer('steer then esc'))
            a.activeAbortController?.abort()
        })

        const events = await collect(agent, 'start')

        expect(llm.calls.length).toBe(1)
        expect(events.some((e) => e.type === 'SteerInjected')).toBe(false)
        expect(agent.takeUserSteers().map((m) => m.content)).toEqual(['steer then esc'])
    })

    it('takeUserSteers keeps task notifications queued', () => {
        const agent = new Agent({ llm: new MockLLM(), tools: [], operations: {} as any })
        agent.steer(userSteer('one'))
        agent.steer({ role: 'user', content: 'task done' })
        agent.steer(userSteer('two'))

        expect(agent.takeUserSteers().map((m) => m.content)).toEqual(['one', 'two'])
        expect(agent.steeringQueue.drain().map((m) => m.content)).toEqual(['task done'])
    })
})
