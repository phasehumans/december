import { describe, expect, test } from 'bun:test'

import { calculateGenerationCost } from '../../src/usage-rates'

// costs are in cents. Sonnet 5.5: $2 in, $10 out per 1M tokens
describe('calculateGenerationCost', () => {
    test('Claude Sonnet 5.5 is priced at its own rate, not the $2 / $8 fallback', () => {
        // 1M in = 200 cents, 1M out = 1000 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-sonnet-5-5',
                inputTokens: 1_000_000,
                outputTokens: 1_000_000,
            })
        ).toBe(1200)
    })

    test('cache writes cost 1.25x input, and Claude Sonnet 5.5 cache reads $0.10 per 1M', () => {
        // 1M written = 250 cents, 1M read = 10 cents, 100k uncached in = 20 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-sonnet-5-5',
                inputTokens: 100_000,
                outputTokens: 0,
                cacheWriteTokens: 1_000_000,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(280)
    })

    test('Claude Opus 5.5 cache reads cost $0.20 per 1M', () => {
        expect(
            calculateGenerationCost({
                modelName: 'claude-opus-5-5',
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 1_000_000,
            })
        ).toBe(20)
    })

    test('cache reads of a model with no own cache price cost 0.1x input', () => {
        const input = calculateGenerationCost({
            modelName: 'claude-sonnet-4-6',
            inputTokens: 1_000_000,
            outputTokens: 0,
        })
        const read = calculateGenerationCost({
            modelName: 'claude-sonnet-4-6',
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 1_000_000,
        })
        expect(read).toBeCloseTo(input * 0.1, 6)
    })

    test('Claude Haiku 5.5 costs $0.50 / $2.50 per 1M when the prompt is over 100k tokens', () => {
        // 100k prompt: $0.10 / $0.50 per 1M. 100k in = 1 cent, 10k out = 0.5 cent
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 100_000,
                outputTokens: 10_000,
            })
        ).toBe(1.5)
        // 200k prompt, cache tokens count as prompt: 50k in + 150k read. 50k in = 2.5 cents,
        // 150k read at 0.1x of $0.50 = 0.75 cent, 10k out = 2.5 cents
        expect(
            calculateGenerationCost({
                modelName: 'claude-haiku-5-5',
                inputTokens: 50_000,
                outputTokens: 10_000,
                cacheReadTokens: 150_000,
            })
        ).toBe(5.75)
    })
})
