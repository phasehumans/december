import { Agent, runAgentLoop } from '@december/agent'
import { describe, expect, it } from 'bun:test'

import { runModelConfig } from '../../src/llm-source'

import type { LLMProvider } from '@december/providers'

/** the reasoning level of each model call of one run with this configuration */
const levelsInModelCalls = async (config: ReturnType<typeof runModelConfig>) => {
    const levels: unknown[] = []
    const llm: LLMProvider = {
        id: 'mock',
        stream: async function* (_messages, _tools, _system, modelOptions) {
            levels.push(modelOptions?.thinkingLevel)
            yield { type: 'text', text: 'done' }
        },
    }
    const agent = new Agent({ llm, tools: [], operations: {} as any, ...config })
    for await (const _event of runAgentLoop(agent, 'refactor the parser')) {
        // drain events
    }
    return levels
}

// the reasoning level the user picked is the level of every model call of the run
describe('the reasoning level of a session reaches the model', () => {
    it('a picked level runs the model call at that level', async () => {
        const config = runModelConfig({ model: 'claude-sonnet-5-5', effort: 'xhigh' })

        expect(await levelsInModelCalls(config)).toEqual(['xhigh'])
    })

    it('high runs the model call at high', async () => {
        const config = runModelConfig({ model: 'claude-opus-5-5', effort: 'high' })

        expect(await levelsInModelCalls(config)).toEqual(['high'])
    })

    it('a run with no level (the github app) runs at medium', async () => {
        const config = runModelConfig({ model: 'claude-sonnet-5-5' })

        expect(await levelsInModelCalls(config)).toEqual(['medium'])
    })

    it('a model with no reasoning control runs in standard mode, as in the cli', async () => {
        const config = runModelConfig({ model: 'claude-3-5-sonnet', effort: 'high' })

        expect(await levelsInModelCalls(config)).toEqual(['off'])
    })

    it('names the model, and gives the level to the agent itself, not only to the model options', () => {
        expect(runModelConfig({ model: 'm-1', effort: 'max' })).toEqual({
            modelOptions: {
                model: 'm-1',
                thinkingLevel: 'max',
                modelFacts: { surface: 'web' },
            },
            thinkingLevel: 'max',
        })
    })
})
