import { afterEach, describe, expect, test } from 'bun:test'

import {
    DEFAULT_CONTEXT_WINDOW,
    forgetContextWindows,
    isContextOverflowError,
    learnedContextWindows,
    loadLearnedContextWindows,
    modelIdVariants,
    onContextWindowLearned,
    parseContextLimitFromError,
    rememberContextWindow,
    resolveContextWindow,
} from '../../src/context-window'

afterEach(() => {
    forgetContextWindows()
    onContextWindowLearned(undefined)
})

describe('modelIdVariants', () => {
    test('strips prefixes, suffixes, -latest and dates, most exact first', () => {
        expect(modelIdVariants('openrouter/Anthropic/Claude-Opus-5-5:free')).toEqual([
            'openrouter/Anthropic/Claude-Opus-5-5:free',
            'openrouter/anthropic/claude-opus-5-5:free',
            'claude-opus-5-5:free',
            'claude-opus-5-5',
        ])
        expect(modelIdVariants('models/gemini-3.5-flash')).toContain('gemini-3.5-flash')
        expect(modelIdVariants('claude-opus-5-5-20261001')).toContain('claude-opus-5-5')
        expect(modelIdVariants('gpt-5.5-2026-10-01')).toContain('gpt-5.5')
        expect(modelIdVariants('mistral-large-latest')).toContain('mistral-large')
        expect(modelIdVariants('')).toEqual([])
    })

    test('keeps 4-digit version numbers, which name a different model', () => {
        expect(modelIdVariants('mistral-large-2411')).toEqual(['mistral-large-2411'])
    })
})

describe('resolveContextWindow', () => {
    test('finds ids that are not exact catalog keys', () => {
        expect(resolveContextWindow({ model: 'claude-fable-5-2' })).toBe(1_000_000)
        expect(resolveContextWindow({ model: 'anthropic/claude-opus-5-5' })).toBe(1_000_000)
        expect(resolveContextWindow({ model: 'claude-opus-5-5-20261001' })).toBe(1_000_000)
    })

    test('uses this provider entry before others', () => {
        expect(resolveContextWindow({ model: 'claude-opus-5-5', provider: 'anthropic' })).toBe(
            1_000_000
        )
    })

    test('is undefined for an unknown model, so the caller picks the default', () => {
        expect(resolveContextWindow({ model: 'totally-unknown-model' })).toBeUndefined()
        expect(resolveContextWindow({ model: '' })).toBeUndefined()
        expect(DEFAULT_CONTEXT_WINDOW).toBe(500_000)
    })

    test("the provider's own list wins over the catalog", () => {
        expect(resolveContextWindow({ model: 'claude-opus-5-5', live: 200_000 })).toBe(200_000)
    })

    test('a window learned from a provider error wins over everything', () => {
        rememberContextWindow(undefined, 'my-local-model', 32_768)
        expect(resolveContextWindow({ model: 'my-local-model', live: 128_000 })).toBe(32_768)
        expect(resolveContextWindow({ model: 'my-local-model', provider: 'ollama' })).toBe(32_768)
    })
})

describe('learned windows', () => {
    test('tells the host about each new window, so it can save them', () => {
        const saved: Record<string, number>[] = []
        onContextWindowLearned((learned) => saved.push(learned))
        rememberContextWindow(undefined, 'Local-Model', 8_192)
        expect(saved).toEqual([{ '|local-model': 8_192 }])
        expect(learnedContextWindows()).toEqual({ '|local-model': 8_192 })
    })

    test('loads windows saved by an earlier run and skips bad entries', () => {
        loadLearnedContextWindows({ '|my-model': 16_384, broken: 5, 'x|y': -1 } as any)
        expect(resolveContextWindow({ model: 'my-model' })).toBe(16_384)
        expect(learnedContextWindows()).toEqual({ '|my-model': 16_384 })
    })
})

describe('context overflow errors', () => {
    const cases: Array<[string, number | undefined]> = [
        [
            '400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 215000 tokens > 200000 maximum"}}',
            200_000,
        ],
        [
            "This model's maximum context length is 128000 tokens. However, your messages resulted in 130512 tokens.",
            128_000,
        ],
        [
            "This endpoint's maximum context length is 131,072 tokens. However, you requested about 140000 tokens",
            131_072,
        ],
        [
            'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).',
            1_048_576,
        ],
        [
            'Prompt contains 40000 tokens and 0 draft tokens, too large for model with 32768 maximum context length',
            32_768,
        ],
        [
            "This model's maximum prompt length is 131072 but the request contains 140000 tokens.",
            131_072,
        ],
        ['context_length_exceeded: Please reduce the length of the messages.', undefined],
        ['the request exceeds the available context size, try increasing it', undefined],
    ]

    for (const [message, limit] of cases) {
        test(`reads: ${message.slice(0, 50)}`, () => {
            expect(isContextOverflowError(message)).toBe(true)
            expect(parseContextLimitFromError(message)).toBe(limit)
        })
    }

    test('other errors are not overflow', () => {
        expect(isContextOverflowError('429 rate limit exceeded')).toBe(false)
        expect(isContextOverflowError('insufficient_quota')).toBe(false)
        expect(isContextOverflowError('max_tokens must be less than 8192')).toBe(false)
    })
})
