import { describe, expect, it } from 'bun:test'

import { nameSessionAfterRun } from '../../src/session-title'

import type { SessionTitleStore, TitleUsage } from '../../src/session-title'
import type { LLMProvider } from '@december/providers'

const fakeLlm = (reply: string, calls: { count: number } = { count: 0 }): LLMProvider =>
    ({
        stream: async function* () {
            calls.count += 1
            yield { type: 'text', text: reply }
            yield { type: 'usage', promptTokens: 120, completionTokens: 8 }
        },
    }) as unknown as LLMProvider

const fakeStore = (
    titleSource: 'PROMPT' | 'AUTO' | 'MANUAL' | null,
    options: { answered?: boolean; renamedMeanwhile?: boolean } = {}
) => {
    const saved: string[] = []
    const store: SessionTitleStore = {
        readTitleState: async () => ({ titleSource, updatedAt: new Date(0) }),
        readConversation: async () => [
            { role: 'user', content: 'the computer tab crashes when ports load' } as any,
            ...(options.answered === false
                ? []
                : [{ role: 'assistant', content: 'fixed the iterable ports bug' } as any]),
        ],
        saveAutoTitle: async ({ title }) => {
            if (options.renamedMeanwhile) return false
            saved.push(title)
            return true
        },
    }
    return { store, saved }
}

const run = (store: SessionTitleStore, llm: LLMProvider) => {
    const charges: TitleUsage[] = []
    const events: Record<string, unknown>[] = []
    const result = nameSessionAfterRun({
        sessionId: 's1',
        llm,
        model: 'claude-test',
        store,
        charge: async (usage) => {
            charges.push(usage)
        },
        publish: async (event) => {
            events.push(event)
        },
    })
    return { result, charges, events }
}

describe('nameSessionAfterRun', () => {
    it('swaps a prompt title for the model title, pays for it and tells the page', async () => {
        const { store, saved } = fakeStore('PROMPT')
        const { result, charges, events } = run(store, fakeLlm('"Fix computer tab ports crash."'))
        expect(await result).toBe('Fix computer tab ports crash')
        expect(saved).toEqual(['Fix computer tab ports crash'])
        expect(charges).toHaveLength(1)
        expect(charges[0]).toMatchObject({ model: 'claude-test', promptTokens: 120 })
        expect(events).toEqual([
            { type: 'SessionTitle', sessionId: 's1', title: 'Fix computer tab ports crash' },
        ])
    })

    it('never names a renamed, already named or otherwise titled session', async () => {
        for (const source of ['MANUAL', 'AUTO', null] as const) {
            const calls = { count: 0 }
            const { store } = fakeStore(source)
            const { result, charges, events } = run(store, fakeLlm('Title', calls))
            expect(await result).toBeNull()
            expect(calls.count).toBe(0)
            expect(charges).toHaveLength(0)
            expect(events).toHaveLength(0)
        }
    })

    it('waits for an answer before naming', async () => {
        const calls = { count: 0 }
        const { store } = fakeStore('PROMPT', { answered: false })
        const { result } = run(store, fakeLlm('Title', calls))
        expect(await result).toBeNull()
        expect(calls.count).toBe(0)
    })

    it('keeps a rename made while the model wrote the title, but still pays', async () => {
        const { store, saved } = fakeStore('PROMPT', { renamedMeanwhile: true })
        const { result, charges, events } = run(store, fakeLlm('Some title'))
        expect(await result).toBeNull()
        expect(saved).toEqual([])
        expect(charges).toHaveLength(1)
        expect(events).toHaveLength(0)
    })

    it('pays for an empty answer and keeps the prompt title', async () => {
        const { store, saved } = fakeStore('PROMPT')
        const { result, charges } = run(store, fakeLlm('   '))
        expect(await result).toBeNull()
        expect(saved).toEqual([])
        expect(charges).toHaveLength(1)
    })
})
