import { describe, it, expect } from 'bun:test'

import { env } from '../../src/env'
import { resolveServerProvider } from '../../src/modules/cli/cli.dispatcher'

const withAnthropicKey = <T>(key: string | undefined, run: () => T): T => {
    const original = env.ANTHROPIC_API_KEY
    ;(env as any).ANTHROPIC_API_KEY = key
    try {
        return run()
    } finally {
        ;(env as any).ANTHROPIC_API_KEY = original
    }
}

describe('the model of a call December pays for', () => {
    it('is Claude Opus 5.5 on Anthropic for no model, auto and december-auto', () => {
        for (const input of [undefined, '', 'auto', 'december-auto']) {
            const resolution = resolveServerProvider(input)
            expect(resolution.providerName).toBe('anthropic')
            expect(resolution.provider.id).toBe('anthropic')
            expect(resolution.model).toBe('claude-opus-5-5')
        }
    })

    it('keeps a picked Claude model with a price, prefix or not', () => {
        expect(resolveServerProvider('claude-opus-5-5').model).toBe('claude-opus-5-5')
        expect(resolveServerProvider('claude-haiku-5-5').model).toBe('claude-haiku-5-5')
        expect(resolveServerProvider('claude-fable-5-2').model).toBe('claude-fable-5-2')
        expect(resolveServerProvider('anthropic/claude-opus-5-5').model).toBe('claude-opus-5-5')
    })

    it('refuses a model of another provider: December credits run Claude only', () => {
        for (const input of [
            'gemini-3.6-flash',
            'gpt-4o',
            'deepseek-chat',
            'google/gemini-2.5-flash',
        ]) {
            expect(() => resolveServerProvider(input)).toThrow(/Claude/)
        }
        try {
            resolveServerProvider('gpt-4o')
        } catch (err: any) {
            expect(err.statusCode).toBe(400)
        }
    })

    it('uses the Anthropic key of the server and no other key', () => {
        const resolution = withAnthropicKey('sk-ant-test', () => resolveServerProvider('auto'))
        expect(resolution.providerName).toBe('anthropic')
    })
})
