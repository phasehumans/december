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

// #622: send now stops the model's answer (the step), not the turn
describe('send now: step abort (#622)', () => {
    /** streams `chunks`, then waits until the call is stopped */
    const hangingStream = (chunks: any[]) => () =>
        (async function* () {
            for (const chunk of chunks) yield chunk
            await new Promise(() => {
                // Intentionally never settles: only the step abort ends this answer
            })
        })()

    it('cuts the answer off, keeps its text, and adds the steered prompt at once', async () => {
        const llm = new MockLLM()
        llm.pushResponse(
            hangingStream([
                { type: 'thinking_delta', text: 'half a thought' },
                { type: 'text', text: 'a long answer that' },
                { type: 'tool_call_delta', id: 'tc-partial', name: 'step', inputDelta: '{"a' },
            ])
        )
        llm.pushResponse('ok, using pnpm')
        const agent = makeAgent(llm, () => {})

        const events: AgentEvent[] = []
        let result: string | undefined
        for await (const event of runAgentLoop(agent, 'start')) {
            events.push(event)
            if (event.type === 'StreamChunk' && result === undefined) {
                agent.steer(userSteer('use pnpm'))
                result = agent.interruptStep()
            }
        }

        expect(result).toBe('interrupted')
        // no retry of the cut-off call: one call for it, one for the steered prompt
        expect(llm.calls.length).toBe(2)
        const types = events.map((e) => e.type)
        expect(types).toContain('StepInterrupted')
        expect(types).not.toContain('AgentInterrupt')
        expect(types).not.toContain('AgentError')
        expect(events.filter((e) => e.type === 'SteerInjected')).toEqual([
            { type: 'SteerInjected', content: 'use pnpm' },
        ])
        // the cut-off answer stays, marked; no partial tool call and no partial thinking
        const cut = agent.messages.find((m) => m.interrupted)!
        expect(cut).toMatchObject({ role: 'assistant', content: 'a long answer that' })
        expect(cut.toolCalls).toBeUndefined()
        expect(cut.thinking).toBeUndefined()
        expect(agent.messages.some((m) => m.content.includes('Interrupted ·'))).toBe(false)

        const second = llm.calls[1]!.messages
        expect(second.some((m) => (m as any).toolCalls?.length)).toBe(false)
        expect(second.some((m) => m.role === 'tool')).toBe(false)
        const texts = second.map((m) => m.content).join('\n')
        expect(texts).toContain('a long answer that\n\n[interrupted:')
        expect(texts).toContain('use pnpm')
        expect(agent.messages[agent.messages.length - 1]!.content).toBe('ok, using pnpm')
        expect(agent.stepPhase).toBe('idle')
    })

    it('does not stop a running tool: the prompt goes in when it ends', async () => {
        const llm = new MockLLM()
        llm.pushResponse(toolCall('tc-1'))
        llm.pushResponse('done')
        let result: string | undefined
        let toolFinished = false
        const agent = makeAgent(llm, (a) => {
            a.steer(userSteer('also add tests'))
            result = a.interruptStep()
            toolFinished = true
        })

        const events = await collect(agent, 'start')

        expect(result).toBe('tool-running')
        expect(toolFinished).toBe(true)
        expect(llm.calls.length).toBe(2)
        expect(sentTexts(llm, 1).join('\n')).toContain('also add tests')
        const types = events.map((e) => e.type)
        expect(types).not.toContain('StepInterrupted')
        expect(types).not.toContain('AgentInterrupt')
        const toolResult = events.find((e) => e.type === 'ToolCallResult') as any
        expect(toolResult.result.error).toBeUndefined()
    })

    it('does nothing when no steered prompt waits', async () => {
        const llm = new MockLLM()
        llm.pushResponse([
            { type: 'text', text: 'all' },
            { type: 'text', text: ' of it' },
        ])
        const agent = makeAgent(llm, () => {})
        expect(agent.interruptStep()).toBe('idle')

        const results: string[] = []
        for await (const event of runAgentLoop(agent, 'start')) {
            if (event.type === 'StreamChunk') results.push(agent.interruptStep())
        }

        expect(results).toEqual(['idle', 'idle'])
        expect(llm.calls.length).toBe(1)
        expect(agent.messages[agent.messages.length - 1]!.content).toBe('all of it')
    })

    it('esc still stops the whole turn with AgentInterrupt', async () => {
        const llm = new MockLLM()
        llm.pushResponse(hangingStream([{ type: 'text', text: 'partial' }]))
        const agent = makeAgent(llm, () => {})

        const events: AgentEvent[] = []
        for await (const event of runAgentLoop(agent, 'start')) {
            events.push(event)
            if (event.type === 'StreamChunk') agent.abort()
        }

        const types = events.map((e) => e.type)
        expect(types).toContain('AgentInterrupt')
        expect(types).not.toContain('StepInterrupted')
        expect(llm.calls.length).toBe(1)
    })
})
