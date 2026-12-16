import { describe, expect, it } from 'bun:test'

// the preload in bunfig.toml (packages/shared/test/no-paid-calls.ts) must run for this package
const guard = (globalThis as { __paidCallGuard?: typeof fetch }).__paidCallGuard

describe('tests never call a paid service', () => {
    it('the preload guards fetch', () => {
        expect(typeof guard).toBe('function')
    })

    it('blocks a request to a model provider before it leaves the machine', async () => {
        await expect(
            guard!('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })
        ).rejects.toThrow(/never call a paid service/)
        await expect(guard!(new URL('https://openrouter.ai/api/v1/models'))).rejects.toThrow(
            /never call a paid service/
        )
    })

    // an empty value is no key: .env.test lists every key, some of them empty
    it('never sees a real provider key', () => {
        expect(process.env.ANTHROPIC_API_KEY || undefined).toBeUndefined()
        expect(process.env.OPENAI_API_KEY || undefined).toBeUndefined()
        expect(process.env.GEMINI_API_KEY || undefined).toBeUndefined()
        expect(process.env.OPENROUTER_API_KEY || undefined).toBeUndefined()
    })
})
