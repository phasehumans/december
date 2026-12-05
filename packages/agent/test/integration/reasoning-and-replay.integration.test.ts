import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { MockLLM } from '../mock-provider'

const run = async (agent: Agent, prompt: string) => {
    const events: any[] = []
    for await (const event of runAgentLoop(agent, prompt)) events.push(event)
    return events
}

describe('the agent and the reasoning level', () => {
    it('sends the picked level to the provider as it is', async () => {
        const llm = new MockLLM()
        llm.pushResponse([{ type: 'text', text: 'ok' }])
        const agent = new Agent({
            llm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-5-5' },
            thinkingLevel: 'xhigh',
        })
        await run(agent, 'refactor the parser')
        expect(llm.calls[0]!.modelOptions?.thinkingLevel).toBe('xhigh')
    })

    it('sends the level for every model the prompt box shows levels for', async () => {
        // Claude Haiku 5.5 and GPT-5 take a level: the picked one is never dropped to off
        for (const model of ['claude-haiku-5-5', 'gpt-5.1']) {
            const llm = new MockLLM()
            llm.pushResponse([{ type: 'text', text: 'ok' }])
            const agent = new Agent({
                llm,
                tools: [],
                operations: {} as any,
                modelOptions: { model },
                thinkingLevel: 'high',
            })
            await run(agent, 'refactor the parser')
            expect(llm.calls[0]!.modelOptions?.thinkingLevel).toBe('high')
        }
    })

    it('reads the old cli speeds as levels: deep is high', async () => {
        const llm = new MockLLM()
        llm.pushResponse([{ type: 'text', text: 'ok' }])
        const agent = new Agent({
            llm,
            tools: [],
            operations: {} as any,
            modelOptions: { model: 'claude-opus-5-5' },
            thinkingLevel: 'deep',
        })
        await run(agent, 'refactor the parser')
        expect(llm.calls[0]!.modelOptions?.thinkingLevel).toBe('high')
    })
})

describe('the agent keeps the exact answer of the provider', () => {
    it('saves the blocks of an answer on its assistant message', async () => {
        const llm = new MockLLM()
        const blocks = [
            { type: 'thinking', thinking: 'short plan', signature: 'sig-1' },
            { type: 'text', text: 'Done' },
        ]
        llm.pushResponse([
            { type: 'thinking_delta', text: 'short plan' },
            { type: 'text', text: 'Done' },
            { type: 'provider_blocks', provider: 'anthropic', blocks },
        ])
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        await run(agent, 'say done')
        const assistant = agent.messages.find((m) => m.role === 'assistant')
        expect(assistant?.providerBlocks).toEqual({ provider: 'anthropic', blocks })
    })

    it('does not retry a refusal: the run ends with the error', async () => {
        const llm = new MockLLM()
        const refusal = new Error(
            'Claude declined this request (safety refusal). Rephrase the request or pick another model.'
        )
        llm.pushResponse(refusal)
        llm.pushResponse(refusal)
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        const events = await run(agent, 'something')
        expect(llm.calls.length).toBe(1)
        expect(events.some((e) => e.type === 'AgentError')).toBe(true)
    })
})
