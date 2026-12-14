import { WALLET_HELPER_MODEL } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { nameSessionAtRunStart } from '../../src/session-title'

import type { SessionTitleStore } from '../../src/session-title'
import type { LLMProvider } from '@december/providers'

type Calls = { count: number; models: string[] }

const fakeLlm = (reply: string, calls: Calls = { count: 0, models: [] }): LLMProvider =>
    ({
        stream: async function* (
            _messages: unknown,
            _tools: unknown,
            _system: unknown,
            options: { model?: string }
        ) {
            calls.count += 1
            calls.models.push(String(options?.model))
            yield { type: 'text', text: reply }
            yield { type: 'usage', promptTokens: 120, completionTokens: 8 }
        },
    }) as unknown as LLMProvider

const fakeStore = (
    titleSource: 'PROMPT' | 'AUTO' | 'MANUAL' | null,
    options: { prompted?: boolean; renamedMeanwhile?: boolean } = {}
) => {
    const saved: string[] = []
    const store: SessionTitleStore = {
        readTitleState: async () => ({ titleSource, updatedAt: new Date(0) }),
        // at run start only the first prompt is saved, with no answer yet
        readConversation: async () =>
            options.prompted === false
                ? []
                : [{ role: 'user', content: 'the computer tab crashes when ports load' } as any],
        saveAutoTitle: async ({ title }) => {
            if (options.renamedMeanwhile) return false
            saved.push(title)
            return true
        },
    }
    return { store, saved }
}

const run = (store: SessionTitleStore, llm?: LLMProvider, apiKey?: string) => {
    const events: Record<string, unknown>[] = []
    const result = nameSessionAtRunStart({
        sessionId: 's1',
        apiKey,
        ...(llm ? { llm } : {}),
        store,
        publish: async (event) => {
            events.push(event)
        },
    })
    return { result, events }
}

describe('nameSessionAtRunStart', () => {
    it('names a session from its first prompt with the small model and tells the page', async () => {
        const calls: Calls = { count: 0, models: [] }
        const { store, saved } = fakeStore('PROMPT')
        const { result, events } = run(store, fakeLlm('"Fix computer tab ports crash."', calls))
        expect(await result).toBe('Fix computer tab ports crash')
        expect(saved).toEqual(['Fix computer tab ports crash'])
        expect(calls.models).toEqual([WALLET_HELPER_MODEL])
        expect(events).toEqual([
            { type: 'SessionTitle', sessionId: 's1', title: 'Fix computer tab ports crash' },
        ])
    })

    it('never names a renamed, already named or otherwise titled session', async () => {
        for (const source of ['MANUAL', 'AUTO', null] as const) {
            const calls: Calls = { count: 0, models: [] }
            const { store } = fakeStore(source)
            const { result, events } = run(store, fakeLlm('Title', calls))
            expect(await result).toBeNull()
            expect(calls.count).toBe(0)
            expect(events).toHaveLength(0)
        }
    })

    it('keeps the prompt title when December has no Anthropic key', async () => {
        const { store, saved } = fakeStore('PROMPT')
        const { result, events } = run(store, undefined, '  ')
        expect(await result).toBeNull()
        expect(saved).toEqual([])
        expect(events).toHaveLength(0)
    })

    it('does not call the model before a prompt is saved', async () => {
        const calls: Calls = { count: 0, models: [] }
        const { store } = fakeStore('PROMPT', { prompted: false })
        const { result } = run(store, fakeLlm('Title', calls))
        expect(await result).toBeNull()
        expect(calls.count).toBe(0)
    })

    it('keeps a rename made while the model wrote the title', async () => {
        const { store, saved } = fakeStore('PROMPT', { renamedMeanwhile: true })
        const { result, events } = run(store, fakeLlm('Some title'))
        expect(await result).toBeNull()
        expect(saved).toEqual([])
        expect(events).toHaveLength(0)
    })

    it('keeps the prompt title when the model gives an empty answer', async () => {
        const { store, saved } = fakeStore('PROMPT')
        const { result } = run(store, fakeLlm('   '))
        expect(await result).toBeNull()
        expect(saved).toEqual([])
    })
})
