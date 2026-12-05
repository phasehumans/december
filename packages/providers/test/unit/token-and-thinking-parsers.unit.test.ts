import { describe, expect, it } from 'bun:test'

import { getModelContextWindow } from '../../src/context-window'

describe('Provider Token & Model Context Parsers (Unit)', () => {
    it('resolves exact context sizes across all top-tier providers', () => {
        expect(getModelContextWindow('gemini-3.7-flash')).toBe(1048576)
        expect(getModelContextWindow('gpt-4o')).toBe(128_000)
        expect(getModelContextWindow('o3-mini')).toBe(200_000)
    })

    it('finds ids with a vendor prefix', () => {
        expect(getModelContextWindow('groq/llama-3.3-70b')).toBe(128_000)
        expect(getModelContextWindow('google/gemini-2.5-pro')).toBe(1048576)
    })
})
