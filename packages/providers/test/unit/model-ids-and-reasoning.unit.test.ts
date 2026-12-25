import { describe, expect, it } from 'bun:test'

import { isNonThinkingModel, supportsModelThinking } from '../../src/models'
import { geminiProvider, resolveGeminiModel } from '../../src/providers/gemini'
import {
    OPENAI_FALLBACK_MODEL,
    openaiProvider,
    requestReasoningEffort,
} from '../../src/providers/openai'

import type { LLMProvider } from '../../src/types'

/** a mock Gemini client that records each request and streams nothing */
const geminiRequestFor = async (modelOptions: Record<string, any>) => {
    const calls: any[] = []
    const client: any = {
        models: {
            generateContentStream: async (request: any) => {
                calls.push(request)
                return (async function* () {
                    // an empty answer
                })()
            },
        },
    }
    const provider = geminiProvider('test-key', client)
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

/** a mock OpenAI client that records each request and streams nothing */
const mockOpenAIClient = () => {
    const chat: any[] = []
    const responses: any[] = []
    const emptyAnswer = (calls: any[]) => async (payload: any) => {
        calls.push(payload)
        return (async function* () {
            // an empty answer
        })()
    }
    const client: any = {
        chat: { completions: { create: emptyAnswer(chat) } },
        responses: { create: emptyAnswer(responses) },
    }
    return { client, chat, responses }
}

const drainOpenAI = async (provider: LLMProvider, modelOptions: Record<string, any>) => {
    for await (const _chunk of provider.stream(
        [{ role: 'user', content: 'hello' }],
        undefined,
        undefined,
        modelOptions
    )) {
        // drain
    }
}

/** the Chat Completions request of an endpoint that is not openai's own */
const openaiRequestFor = async (modelOptions: Record<string, any>) => {
    const { client, chat } = mockOpenAIClient()
    await drainOpenAI(
        openaiProvider('https://llm.example.test/v1', 'test-key', undefined, client),
        modelOptions
    )
    return chat[0]
}

/** the Responses API request of openai's own endpoint */
const openaiResponsesRequestFor = async (modelOptions: Record<string, any>) => {
    const { client, chat, responses } = mockOpenAIClient()
    await drainOpenAI(openaiProvider(undefined, 'test-key', undefined, client), modelOptions)
    expect(chat).toHaveLength(0)
    return responses[0]
}

describe('resolveGeminiModel keeps the picked id', () => {
    it('sends every 3.x id as it is', () => {
        for (const id of [
            'gemini-3.8-flash',
            'gemini-3.7-flash',
            'gemini-3.6-flash',
            'gemini-3.5-flash-lite',
            'gemini-3.1-pro-preview',
            'gemini-3-pro-preview',
        ]) {
            expect(resolveGeminiModel(id)).toBe(id)
            expect(resolveGeminiModel(`google/${id}`)).toBe(id)
        }
    })

    it('keeps the -latest ids, with or without the google/ prefix', () => {
        expect(resolveGeminiModel('gemini-flash-latest')).toBe('gemini-flash-latest')
        expect(resolveGeminiModel('google/gemini-pro-latest')).toBe('gemini-pro-latest')
        expect(resolveGeminiModel('gemini-flash-lite-latest')).toBe('gemini-flash-lite-latest')
    })

    it('reads google/gemini-flash and google/gemini-pro as the latest of the family', () => {
        expect(resolveGeminiModel('google/gemini-flash')).toBe('gemini-flash-latest')
        expect(resolveGeminiModel('google/gemini-pro')).toBe('gemini-pro-latest')
    })

    it('uses gemini-flash-latest for an empty model', () => {
        expect(resolveGeminiModel('')).toBe('gemini-flash-latest')
    })
})

describe('Gemini request: the model id and the thinking config', () => {
    it('sends a 3.x id to Google as it is, with the google/ prefix removed', async () => {
        const request = await geminiRequestFor({ model: 'google/gemini-3.8-flash' })
        expect(request.model).toBe('gemini-3.8-flash')
    })

    it('sends the -latest id when no model is named, with thinking on', async () => {
        const request = await geminiRequestFor({ thinkingLevel: 'high' })
        expect(request.model).toBe('gemini-flash-latest')
        expect(request.config.thinkingConfig).toEqual({
            thinkingBudget: 8192,
            includeThoughts: true,
        })
    })

    it('applies a thinking budget per level on gemini-flash-latest', async () => {
        const expected: Record<string, unknown> = {
            off: { thinkingBudget: 0 },
            low: { thinkingBudget: 1024, includeThoughts: true },
            medium: { thinkingBudget: 4096, includeThoughts: true },
            high: { thinkingBudget: 8192, includeThoughts: true },
            xhigh: { thinkingBudget: 16384, includeThoughts: true },
            max: { thinkingBudget: 16384, includeThoughts: true },
        }
        for (const [level, config] of Object.entries(expected)) {
            const request = await geminiRequestFor({
                model: 'gemini-flash-latest',
                thinkingLevel: level,
            })
            expect(request.config.thinkingConfig).toEqual(config)
        }
    })

    it('applies thinking on the bare family name, read as -latest', async () => {
        const request = await geminiRequestFor({ model: 'gemini-flash', thinkingLevel: 'low' })
        expect(request.model).toBe('gemini-flash-latest')
        expect(request.config.thinkingConfig).toEqual({
            thinkingBudget: 1024,
            includeThoughts: true,
        })
    })

    it('applies thinking on gemini-pro-latest', async () => {
        const request = await geminiRequestFor({
            model: 'google/gemini-pro-latest',
            thinkingLevel: 'xhigh',
        })
        expect(request.model).toBe('gemini-pro-latest')
        expect(request.config.thinkingConfig).toEqual({
            thinkingBudget: 16384,
            includeThoughts: true,
        })
    })

    it('applies thinking on gemini-flash-lite-latest', async () => {
        const request = await geminiRequestFor({
            model: 'gemini-flash-lite-latest',
            thinkingLevel: 'medium',
        })
        expect(request.config.thinkingConfig).toEqual({
            thinkingBudget: 4096,
            includeThoughts: true,
        })
    })

    it('sends a thinking level, not a budget, to Gemini 4 models', async () => {
        const table: Array<[string, string, Record<string, unknown>]> = [
            // Gemini 4 always thinks: off is the lowest level, without the thoughts
            ['gemini-4-neon', 'off', { thinkingLevel: 'LOW' }],
            ['gemini-4-neon', 'low', { thinkingLevel: 'LOW', includeThoughts: true }],
            ['gemini-4-neon', 'medium', { thinkingLevel: 'MEDIUM', includeThoughts: true }],
            ['gemini-4-carbon', 'high', { thinkingLevel: 'HIGH', includeThoughts: true }],
            [
                'google/gemini-4-hydrogen',
                'xhigh',
                { thinkingLevel: 'XHIGH', includeThoughts: true },
            ],
            ['gemini-helium', 'max', { thinkingLevel: 'XHIGH', includeThoughts: true }],
            // carbon and argon stop at high and refuse xhigh
            ['gemini-4-carbon', 'max', { thinkingLevel: 'HIGH', includeThoughts: true }],
            ['gemini-4-argon', 'xhigh', { thinkingLevel: 'HIGH', includeThoughts: true }],
        ]
        for (const [model, thinkingLevel, config] of table) {
            const request = await geminiRequestFor({ model, thinkingLevel })
            expect(request.config.thinkingConfig).toEqual(config)
        }
    })

    it('sends no thinking config to a model with no thinking', async () => {
        const request = await geminiRequestFor({ model: 'gemini-1.5-pro', thinkingLevel: 'high' })
        expect(request.config.thinkingConfig).toBeUndefined()
    })
})

describe('supportsModelThinking for the ids of the change', () => {
    const table: Array<[string, boolean]> = [
        // Claude follows the shared levels list
        ['claude-opus-5-5', true],
        ['claude-sonnet-5-5', true],
        ['claude-haiku-5-5', true],
        ['anthropic/claude-haiku-5-5', true],
        ['claude-sonnet-5.5', true],
        ['claude-opus-4-6', true],
        ['claude-sonnet-4-5', true],
        ['claude-3-7-sonnet-latest', true],
        ['claude-3-5-sonnet-latest', false],
        ['claude-3-haiku-20240307', false],
        // OpenAI: GPT-5 and gpt-oss take a reasoning effort
        ['gpt-5', true],
        ['gpt-5.5', true],
        ['gpt-5.6-sol', true],
        ['openai/gpt-5.4-mini', true],
        ['gpt-oss-20b', true],
        ['gpt-oss-120b', true],
        ['openai/gpt-oss-120b', true],
        ['gpt-4.1', false],
        // Gemini: the -latest ids think, the bare family names do not
        ['gemini-flash-latest', true],
        ['gemini-pro-latest', true],
        ['gemini-flash-lite-latest', true],
        ['google/gemini-flash-latest', true],
        ['gemini-flash', false],
        ['gemini-pro', false],
        ['gemini-flash-latest-preview', false],
        ['gemini-4-neon', true],
        ['google/gemini-4-carbon', true],
        ['gemini-helium', true],
        ['gemini-1.5-pro', false],
    ]

    for (const [model, thinks] of table) {
        it(`${model} ${thinks ? 'takes' : 'does not take'} a reasoning level`, () => {
            expect(supportsModelThinking(model)).toBe(thinks)
        })
    }
})

describe('isNonThinkingModel', () => {
    it('is true only for models that are known to answer at once', () => {
        for (const model of ['gpt-4o', 'claude-3-5-sonnet-latest', 'gemini-1.5-pro', 'llama-3.3']) {
            expect(isNonThinkingModel(model)).toBe(true)
        }
        for (const model of ['gemini-4-neon', 'claude-opus-5-6', 'gpt-6', 'grok-5', 'new-model']) {
            expect(isNonThinkingModel(model)).toBe(false)
        }
        expect(isNonThinkingModel(undefined)).toBe(false)
    })
})

describe('OpenAI request: the reasoning effort of each level', () => {
    const expected: Record<string, string | undefined> = {
        low: 'low',
        medium: 'medium',
        high: 'high',
        // OpenAI has no extra high or max: both run at high
        xhigh: 'high',
        max: 'high',
        off: undefined,
    }

    for (const model of ['o4-mini', 'gpt-oss-120b']) {
        for (const [level, effort] of Object.entries(expected)) {
            it(`${model} at ${level} sends reasoning_effort ${effort ?? 'none'}`, async () => {
                const payload = await openaiRequestFor({ model, thinkingLevel: level })
                expect(payload.model).toBe(model)
                expect(payload.reasoning_effort).toBe(effort)
            })
        }
    }

    it('sends no reasoning_effort to a model with no reasoning, at any level', async () => {
        for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
            const payload = await openaiRequestFor({ model: 'gpt-4.1', thinkingLevel: level })
            expect(payload.reasoning_effort).toBeUndefined()
        }
    })

    it('sends no reasoning_effort when no level is given', async () => {
        const payload = await openaiRequestFor({ model: 'o4-mini' })
        expect(payload.reasoning_effort).toBeUndefined()
    })

    it('sends a GPT-5 id as it is, with the reasoning effort of the level', async () => {
        const payload = await openaiRequestFor({ model: 'gpt-5.5', thinkingLevel: 'medium' })
        expect(payload.model).toBe('gpt-5.5')
        expect(payload.reasoning_effort).toBe('medium')
    })
})

describe('OpenAI chat request: the model id goes out as it is', () => {
    it('sends every picked id unchanged', async () => {
        for (const id of [
            'gpt-5.5',
            'gpt-5.6-sol',
            'gpt-4o-mini',
            'o4-mini',
            'vendor/some-model:free',
            'my-local-model',
        ]) {
            const payload = await openaiRequestFor({ model: id })
            expect(payload.model).toBe(id)
        }
    })

    it('uses the fallback model only when no model is given', async () => {
        expect(OPENAI_FALLBACK_MODEL).toBe('gpt-4o')
        expect((await openaiRequestFor({})).model).toBe(OPENAI_FALLBACK_MODEL)
    })
})

describe('OpenAI chat request: the levels a model states', () => {
    const all = ['low', 'medium', 'high', 'xhigh', 'max']

    it('sends the picked level as it is when the model has it', async () => {
        for (const level of all) {
            const payload = await openaiRequestFor({
                model: 'my-local-model',
                thinkingLevel: level,
                reasoningLevels: all,
            })
            expect(payload.reasoning_effort).toBe(level)
        }
    })

    it('sends no effort when the level is off or the model states no levels', async () => {
        const off = await openaiRequestFor({
            model: 'my-local-model',
            thinkingLevel: 'off',
            reasoningLevels: all,
        })
        expect(off.reasoning_effort).toBeUndefined()
        const none = await openaiRequestFor({
            model: 'gpt-5.5',
            thinkingLevel: 'high',
            reasoningLevels: [],
        })
        expect(none.reasoning_effort).toBeUndefined()
    })

    it('requestReasoningEffort fits the level to the nearest one the model has', () => {
        expect(
            requestReasoningEffort({ thinkingLevel: 'max', reasoningLevels: ['low', 'high'] })
        ).toBe('high')
        expect(requestReasoningEffort({ thinkingLevel: 'xhigh', reasoningLevels: all })).toBe(
            'xhigh'
        )
        expect(requestReasoningEffort({ thinkingLevel: 'off', reasoningLevels: all })).toBe(
            undefined
        )
        expect(requestReasoningEffort({ reasoningLevels: all })).toBe(undefined)
    })
})

describe('OpenAI Responses request (own endpoint): the model id and the reasoning effort', () => {
    it('sends a GPT-5 id as it is, with the reasoning effort of the level', async () => {
        const payload = await openaiResponsesRequestFor({
            model: 'gpt-5.5',
            thinkingLevel: 'medium',
        })
        expect(payload.model).toBe('gpt-5.5')
        expect(payload.reasoning.effort).toBe('medium')
    })

    it('removes the openai/ prefix and keeps the id', async () => {
        const payload = await openaiResponsesRequestFor({ model: 'openai/gpt-5.6-sol' })
        expect(payload.model).toBe('gpt-5.6-sol')
    })

    const expected: Record<string, string | undefined> = {
        fast: 'low',
        low: 'low',
        medium: 'medium',
        high: 'high',
        // the same mapping as Chat Completions: extra high and max run at high
        xhigh: 'high',
        max: 'high',
        off: undefined,
    }
    for (const [level, effort] of Object.entries(expected)) {
        it(`o4-mini at ${level} sends reasoning effort ${effort ?? 'none'}`, async () => {
            const payload = await openaiResponsesRequestFor({
                model: 'o4-mini',
                thinkingLevel: level,
            })
            expect(payload.model).toBe('o4-mini')
            expect(payload.reasoning?.effort).toBe(effort)
        })
    }

    it('sends no reasoning to a model with no reasoning, at any level', async () => {
        for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
            const payload = await openaiResponsesRequestFor({
                model: 'gpt-4.1',
                thinkingLevel: level,
            })
            expect(payload.reasoning).toBeUndefined()
            expect(payload.include).toBeUndefined()
        }
    })
})
