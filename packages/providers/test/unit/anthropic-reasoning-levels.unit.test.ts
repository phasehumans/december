import { describe, expect, it } from 'bun:test'

import { anthropicProvider, buildAnthropicRequestOptions } from '../../src/providers/anthropic'

/** a mock client that records each request and streams nothing */
const recordingClient = () => {
    const calls: any[] = []
    const client: any = {
        messages: {
            create: async (payload: any) => {
                calls.push(payload)
                return (async function* () {
                    // an empty answer
                })()
            },
        },
    }
    return { client, calls }
}

/** the request body the provider sends for these model options */
const requestFor = async (modelOptions: Record<string, any>) => {
    const { client, calls } = recordingClient()
    const provider = anthropicProvider(undefined, undefined, client)
    for await (const _chunk of provider.stream(
        [{ role: 'user', content: 'hello' }],
        undefined,
        'system',
        modelOptions
    )) {
        // drain
    }
    return calls[0]
}

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const CLAUDE_5_5 = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const

describe('Anthropic request on Claude 5.5: every level reaches the API as effort', () => {
    for (const model of CLAUDE_5_5) {
        for (const level of LEVELS) {
            it(`${model} at ${level} sends output_config.effort ${level}`, async () => {
                const payload = await requestFor({ model, thinkingLevel: level })
                expect(payload.model).toBe(model)
                expect(payload.output_config).toEqual({ effort: level })
                expect(payload.thinking).toEqual({
                    type: 'adaptive',
                    display: 'summarized',
                    block_binding: { prefix_mismatch_behavior: 'drop_block' },
                })
            })
        }
    }

    it('never sends budget_tokens on Claude 5.5, at any level', async () => {
        for (const model of CLAUDE_5_5) {
            for (const level of LEVELS) {
                const payload = await requestFor({ model, thinkingLevel: level })
                expect(payload.thinking.budget_tokens).toBeUndefined()
            }
        }
    })

    it('never sends a temperature on Claude 5.5, even when one is asked for', async () => {
        for (const model of CLAUDE_5_5) {
            const payload = await requestFor({ model, thinkingLevel: 'high', temperature: 0.2 })
            expect('temperature' in payload).toBe(false)
        }
    })

    it('caps the output at 64,000 tokens on Claude 5.5 at every level', async () => {
        for (const model of CLAUDE_5_5) {
            for (const level of LEVELS) {
                expect((await requestFor({ model, thinkingLevel: level })).max_tokens).toBe(64000)
            }
        }
    })

    it('keeps a max_tokens the caller asks for', async () => {
        const payload = await requestFor({ model: 'claude-opus-5-5', max_tokens: 4096 })
        expect(payload.max_tokens).toBe(4096)
    })

    it('runs Claude 5.5 at medium when no level is given', async () => {
        for (const model of CLAUDE_5_5) {
            expect((await requestFor({ model })).output_config).toEqual({ effort: 'medium' })
        }
    })

    it('runs Claude 5.5 at medium when the level is not a level', async () => {
        const payload = await requestFor({ model: 'claude-opus-5-5', thinkingLevel: 'turbo' })
        expect(payload.output_config).toEqual({ effort: 'medium' })
    })

    it('reads the anthropic/ prefix and a dotted version as the Claude 5.5 id', async () => {
        const prefixed = await requestFor({
            model: 'anthropic/claude-haiku-5-5',
            thinkingLevel: 'xhigh',
        })
        expect(prefixed.model).toBe('claude-haiku-5-5')
        expect(prefixed.output_config).toEqual({ effort: 'xhigh' })
        const dotted = await requestFor({ model: 'claude-sonnet-5.5', thinkingLevel: 'max' })
        expect(dotted.model).toBe('claude-sonnet-5-5')
        expect(dotted.output_config).toEqual({ effort: 'max' })
    })
})

describe('Anthropic request on a model with fewer levels: the level is fitted', () => {
    // Claude 4.6 has low, medium, high and max (no extra high)
    it('Claude 4.6 takes low, medium, high and max as they are', async () => {
        for (const level of ['low', 'medium', 'high', 'max']) {
            const payload = await requestFor({ model: 'claude-opus-4-6', thinkingLevel: level })
            expect(payload.output_config).toEqual({ effort: level })
            expect(payload.thinking).toEqual({
                type: 'adaptive',
                display: 'summarized',
                block_binding: { prefix_mismatch_behavior: 'drop_block' },
            })
        }
    })

    it('Claude 4.6 runs extra high at the nearest level below: high', async () => {
        const payload = await requestFor({ model: 'claude-opus-4-6', thinkingLevel: 'xhigh' })
        expect(payload.output_config).toEqual({ effort: 'high' })
    })

    // Claude 3.7 to 4.5 have low, medium and high, as a token budget
    it('Claude 4.5 runs max as a thinking budget, never as effort', async () => {
        const payload = await requestFor({ model: 'claude-sonnet-4-5', thinkingLevel: 'max' })
        expect(payload.output_config).toBeUndefined()
        expect(payload.thinking.type).toBe('enabled')
        expect(payload.thinking.budget_tokens).toBeGreaterThan(0)
        // the output cap leaves room for the budget
        expect(payload.max_tokens).toBeGreaterThan(payload.thinking.budget_tokens)
    })

    it('Claude 4.5 turns thinking off at off and keeps the temperature', async () => {
        const payload = await requestFor({
            model: 'claude-sonnet-4-5',
            thinkingLevel: 'off',
            temperature: 0.3,
        })
        expect(payload.thinking).toBeUndefined()
        expect(payload.output_config).toBeUndefined()
        expect(payload.temperature).toBe(0.3)
    })

    it('Claude 3.5 has no thinking at any level', async () => {
        for (const level of LEVELS) {
            const payload = await requestFor({ model: 'claude-3-5-sonnet', thinkingLevel: level })
            expect(payload.thinking).toBeUndefined()
            expect(payload.output_config).toBeUndefined()
        }
    })
})

describe('buildAnthropicRequestOptions', () => {
    it('marks thinking on for Claude 5.5 even at off, since these models always think', () => {
        const options = buildAnthropicRequestOptions({
            model: 'claude-sonnet-5-5',
            thinkingLevel: 'off',
        })
        expect(options.thinkingEnabled).toBe(true)
        expect(options.output_config).toEqual({ effort: 'low' })
        expect(options.temperature).toBeUndefined()
    })
})
