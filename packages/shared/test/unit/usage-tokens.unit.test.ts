import { describe, expect, test } from 'bun:test'

import {
    calculateGenerationCost,
    costOfTokens,
    pricedModelName,
    readUsageTokens,
    resolveModelRate,
} from '../../src/usage-rates'

// prices are the first-party Claude API list prices, USD per 1M tokens. costs are cents:
// cents = tokens * usd per 1M / 10,000

describe('readUsageTokens: the token counts a usage report holds', () => {
    test('Anthropic counts cache tokens apart from the prompt: they are read apart', () => {
        expect(
            readUsageTokens({
                promptTokens: 120,
                completionTokens: 40,
                cacheCreationInputTokens: 3000,
                cacheReadInputTokens: 9000,
                promptTokensExcludeCache: true,
            })
        ).toEqual({
            inputTokens: 120,
            outputTokens: 40,
            cacheWriteTokens: 3000,
            cacheReadTokens: 9000,
            webSearches: 0,
        })
    })

    test('cached tokens inside the prompt (OpenAI, Gemini) come out of the plain input (R5)', () => {
        // OpenAI: the 9000 cached tokens are already part of the 9120 prompt tokens, so 120
        // are plain input and 9000 are priced as cache reads, once
        expect(
            readUsageTokens({
                promptTokens: 9120,
                completionTokens: 40,
                cacheReadInputTokens: 9000,
            })
        ).toEqual({
            inputTokens: 120,
            outputTokens: 40,
            cacheWriteTokens: 0,
            cacheReadTokens: 9000,
            webSearches: 0,
        })
    })

    test('a cache count over the prompt never makes the plain input negative', () => {
        expect(readUsageTokens({ promptTokens: 100, cacheReadInputTokens: 500 })).toEqual({
            inputTokens: 0,
            outputTokens: 0,
            cacheWriteTokens: 0,
            cacheReadTokens: 100,
            webSearches: 0,
        })
    })

    test('missing or bad counts read as 0', () => {
        expect(readUsageTokens({})).toEqual({
            inputTokens: 0,
            outputTokens: 0,
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            webSearches: 0,
        })
        expect(
            readUsageTokens({
                promptTokens: Number.NaN,
                completionTokens: undefined,
                cacheReadInputTokens: Number.NaN,
                promptTokensExcludeCache: true,
            })
        ).toEqual({
            inputTokens: 0,
            outputTokens: 0,
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            webSearches: 0,
        })
    })
})

describe('pricedModelName: the model a usage row is priced at', () => {
    test('auto and december-auto are priced as Claude Opus 5.5, the credits default', () => {
        expect(pricedModelName('auto')).toBe('claude-opus-5-5')
        expect(pricedModelName('december-auto')).toBe('claude-opus-5-5')
    })

    test('any other model keeps its name', () => {
        expect(pricedModelName('claude-opus-5-5')).toBe('claude-opus-5-5')
        expect(pricedModelName('gpt-5.1')).toBe('gpt-5.1')
    })
})

describe('the price of the Claude models December credits run', () => {
    test('Claude Opus 5.5: $4 in, $20 out, $5 cache write, $0.20 cache read', () => {
        // 1M each: 400 + 2000 + 500 + 20 = 2920 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-opus-5-5',
                inputTokens: 1_000_000,
                outputTokens: 1_000_000,
                cacheWriteTokens: 1_000_000,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(2920)
    })

    test('a cache write kept for 1 hour costs 2x the input price, the rest 1.25x', () => {
        // 1M writes, 600K of them for 1 hour: 400K * $5 + 600K * $8 = $2 + $4.80
        expect(
            calculateGenerationCost({
                modelName: 'claude-opus-5-5',
                inputTokens: 0,
                outputTokens: 0,
                cacheWriteTokens: 1_000_000,
                cacheWrite1hTokens: 600_000,
            })
        ).toBeCloseTo(680, 6)
        expect(
            readUsageTokens({
                promptTokens: 5,
                cacheCreationInputTokens: 100,
                cacheCreation1hInputTokens: 60,
                promptTokensExcludeCache: true,
            })
        ).toMatchObject({ cacheWriteTokens: 100, cacheWrite1hTokens: 60 })
    })

    test('Claude Sonnet 5.5: $2 in, $10 out, $2.50 cache write, $0.10 cache read', () => {
        // 1M each: 200 + 1000 + 250 + 10 = 1460 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-sonnet-5-5',
                inputTokens: 1_000_000,
                outputTokens: 1_000_000,
                cacheWriteTokens: 1_000_000,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(1460)
    })

    test('Claude Haiku 5.5 up to 100K prompt tokens: $0.10 in, $0.50 out, cache read 0.1x', () => {
        // 40K in = 0.4, 10K out = 0.5, 20K cache write at $0.125 = 0.25,
        // 40K cache read at $0.01 = 0.04: 1.19 cents. the prompt is exactly 100K
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 40_000,
                outputTokens: 10_000,
                cacheWriteTokens: 20_000,
                cacheReadTokens: 40_000,
            })
        ).toBe(1.19)
    })

    test('Claude Haiku 5.5 over 100K prompt tokens: every token at $0.50 in and $2.50 out', () => {
        // the prompt is 100,001 tokens: 1 in = 0.00005, 100K cache read at $0.05 = 0.5,
        // 10K out at $2.50 = 2.5: 3.00005 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 1,
                outputTokens: 10_000,
                cacheReadTokens: 100_000,
            })
        ).toBe(3.00005)
    })

    test('the Haiku long prompt rate also prices cache writes at 1.25x the long input price', () => {
        // 200K cache write at $0.625 = 12.5 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 0,
                outputTokens: 0,
                cacheWriteTokens: 200_000,
            })
        ).toBe(12.5)
    })

    test('Claude Fable 5.2 and 5.1 cache reads are $0.20 and $0.25', () => {
        expect(
            calculateGenerationCost({
                modelName: 'claude-fable-5-2',
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(20)
        expect(
            calculateGenerationCost({
                modelName: 'claude-fable-5-1',
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(25)
    })

    test('a provider prefix does not change the price', () => {
        const plain = calculateGenerationCost({
            modelName: 'claude-opus-5-5',
            inputTokens: 1000,
            outputTokens: 1000,
        })
        expect(
            calculateGenerationCost({
                modelName: 'anthropic/claude-opus-5-5',
                inputTokens: 1000,
                outputTokens: 1000,
            })
        ).toBe(plain)
        // 1K in = 0.4, 1K out = 2: 2.4 cents
        expect(plain).toBe(2.4)
    })

    test('auto is charged as Claude Opus 5.5', () => {
        // 1M in = 400, 1M out = 2000
        expect(
            calculateGenerationCost({
                modelName: 'december-auto',
                inputTokens: 1_000_000,
                outputTokens: 1_000_000,
            })
        ).toBe(2400)
    })
})

describe('costOfTokens: the cost of one call at a rate', () => {
    const rate = { name: 'test-model', inputRate: 3, outputRate: 15 }

    test('a call with no tokens costs nothing', () => {
        expect(costOfTokens(rate, { inputTokens: 0, outputTokens: 0 })).toBe(0)
        expect(
            costOfTokens(rate, {
                inputTokens: 0,
                outputTokens: 0,
                cacheWriteTokens: 0,
                cacheReadTokens: 0,
            })
        ).toBe(0)
    })

    test('a call that only read from the cache still costs', () => {
        // no own cache price: 0.1x of $3 = $0.30 per 1M. 1M read = 30 cents
        expect(
            costOfTokens(rate, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })
        ).toBe(30)
    })

    test('a free model costs nothing at any size', () => {
        expect(
            costOfTokens(
                { name: 'free', inputRate: 0, outputRate: 0 },
                { inputTokens: 5_000_000, outputTokens: 5_000_000, cacheReadTokens: 1_000_000 }
            )
        ).toBe(0)
    })

    test('a sub-cent cost keeps micro-cent precision', () => {
        // 7 tokens in at $3 = 0.0021 cents, 3 out at $15 = 0.0045: 0.0066 cents
        expect(costOfTokens(rate, { inputTokens: 7, outputTokens: 3 })).toBe(0.0066)
    })

    test('a long prompt rate starts only above its size', () => {
        const tiered = {
            ...rate,
            longPrompt: { aboveTokens: 1000, inputRate: 6, outputRate: 30 },
        }
        // 1000 in at $3 = 0.3 cents: at the size, not above it
        expect(costOfTokens(tiered, { inputTokens: 1000, outputTokens: 0 })).toBe(0.3)
        // 1001 in at $6 = 0.6006 cents
        expect(costOfTokens(tiered, { inputTokens: 1001, outputTokens: 0 })).toBe(0.6006)
    })
})

describe('resolveModelRate: the rate of a model', () => {
    test('the Claude 5.5 models carry their own cache price, Haiku its long prompt rate', () => {
        expect(resolveModelRate('claude-opus-5-5').cacheReadRate).toBe(0.2)
        expect(resolveModelRate('claude-sonnet-5-5').cacheReadRate).toBe(0.1)
        expect(resolveModelRate('claude-haiku-5-5').longPrompt).toEqual({
            aboveTokens: 100_000,
            inputRate: 0.5,
            outputRate: 2.5,
        })
    })

    test('an unknown model falls back to $2 in and $8 out', () => {
        const rate = resolveModelRate('some-unknown-model-xyz')
        expect(rate.inputRate).toBe(2)
        expect(rate.outputRate).toBe(8)
    })
})

describe('official Anthropic list prices (usage review, 2026-12-20)', () => {
    test('Opus 5.5 cache reads are $0.20 per 1M (0.05x input), not 0.1x', () => {
        // 1M cache reads = $0.20 = 20 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-opus-5-5',
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 1_000_000,
            })
        ).toBeCloseTo(20, 6)
    })

    test('Fable 5.2 cache writes are 1.25x input: $10 per 1M', () => {
        expect(
            calculateGenerationCost({
                modelName: 'claude-fable-5-2',
                inputTokens: 0,
                outputTokens: 0,
                cacheWriteTokens: 1_000_000,
            })
        ).toBeCloseTo(1000, 6)
    })

    test('a web search on a Claude model costs 1 cent on top of its tokens', () => {
        const tokens = { inputTokens: 10_000, outputTokens: 1_000 }
        const plain = calculateGenerationCost({ modelName: 'claude-haiku-5-5', ...tokens })
        expect(
            calculateGenerationCost({ modelName: 'claude-haiku-5-5', ...tokens, webSearches: 3 })
        ).toBeCloseTo(plain + 3, 6)
        // a search with no tokens reported still costs its fee
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 0,
                outputTokens: 0,
                webSearches: 1,
            })
        ).toBe(1)
    })

    test('searches on other providers carry no Anthropic fee', () => {
        expect(
            calculateGenerationCost({
                modelName: 'gemini-3.5-flash',
                inputTokens: 0,
                outputTokens: 0,
                webSearches: 2,
            })
        ).toBe(0)
    })
})
