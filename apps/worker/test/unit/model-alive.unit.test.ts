import { Agent, runAgentLoop } from '@december/agent'
import { describe, expect, it } from 'bun:test'

import { MODEL_ALIVE_EVERY_MS, createModelAlivePulse } from '../../src/model-alive'

import type { LLMProvider } from '@december/providers'

// #677: a model that thinks with nothing to show is not a silent provider
describe('the event that the model works with nothing to show', () => {
    it('is sent when the model says that it works, before it writes a word', async () => {
        const order: string[] = []
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                yield { type: 'heartbeat' }
                // the loop hears the mark before the provider is asked for more
                await new Promise((resolve) => setTimeout(resolve, 0))
                order.push('first word')
                yield { type: 'text', text: 'done' }
            },
        }
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        agent.onModelAlive = createModelAlivePulse({
            send: (event) => {
                order.push(event.type)
            },
        })

        const types: string[] = []
        for await (const event of runAgentLoop(agent, 'think about it')) types.push(event.type)

        expect(order).toEqual(['ModelAlive', 'first word'])
        // the mark is not an event of the run: nothing of it is kept or saved
        expect(types).not.toContain('ModelAlive')
    })

    it('is sent at most one time in 5 seconds', () => {
        let now = 1_000_000
        const sent: Array<{ type: string }> = []
        const pulse = createModelAlivePulse({
            send: (event) => void sent.push(event),
            now: () => now,
        })

        pulse()
        pulse()
        now += MODEL_ALIVE_EVERY_MS - 1
        pulse()
        expect(sent).toEqual([{ type: 'ModelAlive' }])

        now += 1
        pulse()
        expect(sent).toEqual([{ type: 'ModelAlive' }, { type: 'ModelAlive' }])
    })

    it('a send that fails does not stop the run', async () => {
        const pulse = createModelAlivePulse({
            send: async () => {
                throw new Error('redis is away')
            },
        })

        expect(() => pulse()).not.toThrow()
        // the failed send is handled: no rejection is left open
        await new Promise((resolve) => setTimeout(resolve, 0))
    })
})
