import { describe, expect, it } from 'bun:test'

import {
    loadSavedConversation,
    loadSavedEnvironment,
    savedConversationRepository,
    type SavedConversationStore,
} from '../../src/saved-conversation'

import type { AgentMessage } from '@december/shared'

/** a store in memory: the saved row, and the sequences of the user messages in the chat */
const memoryStore = (userSequences: number[] = []) => {
    const rows = new Map<string, any>()
    const store: SavedConversationStore = {
        find: async (sessionId) => rows.get(sessionId) ?? null,
        hasUserMessage: async (_sessionId, sequence) => userSequences.includes(sequence),
        save: async (row) => {
            rows.set(row.sessionId, structuredClone(row))
        },
    }
    return { store, rows, userSequences }
}

const conversation: AgentMessage[] = [
    { role: 'system', content: 'old system prompt' },
    { role: 'user', content: 'read a.ts' },
    {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'tu_1', name: 'read_file', input: '{"path":"a.ts"}' }],
        providerBlocks: {
            provider: 'anthropic',
            blocks: [{ type: 'thinking', thinking: 'plan', signature: 'sig' }],
        },
    },
    { role: 'tool', toolCallId: 'tu_1', content: 'export const a = 1' },
    { role: 'assistant', content: 'a is 1' },
]

describe('the saved conversation of a cloud session', () => {
    it('a run saves the conversation without the system prompt, and the next run loads it', async () => {
        const { store } = memoryStore([4])
        const repo = savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 4,
        })
        await repo.saveContext('s1', conversation)

        const loaded = await loadSavedConversation({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            userMessageSequence: 6,
        })
        expect(loaded).toEqual(conversation.slice(1))
        // the thinking block and its signature come back as they were
        expect(loaded?.[1]?.providerBlocks?.blocks).toEqual([
            { type: 'thinking', thinking: 'plan', signature: 'sig' },
        ])
    })

    it('is not used after /clear or /compact moved the start of the context', async () => {
        const { store } = memoryStore([4])
        await savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 4,
        }).saveContext('s1', conversation)

        expect(
            await loadSavedConversation({
                store,
                sessionId: 's1',
                contextStartSequence: 5,
                userMessageSequence: 6,
            })
        ).toBeNull()
    })

    it('is not used after /rewind removed the last prompt it holds', async () => {
        const { store, userSequences } = memoryStore([4])
        await savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 4,
        }).saveContext('s1', conversation)
        userSequences.length = 0

        expect(
            await loadSavedConversation({
                store,
                sessionId: 's1',
                contextStartSequence: 0,
                userMessageSequence: 4,
            })
        ).toBeNull()
    })

    it('a message the agent read mid-run moves the last prompt it holds', async () => {
        const { store, rows } = memoryStore([4, 7])
        const repo = savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 4,
        })
        repo.markThrough(7)
        await repo.saveContext('s1', conversation)
        expect(rows.get('s1').throughSequence).toBe(7)
    })

    it('a session with nothing saved has no saved conversation', async () => {
        const { store } = memoryStore()
        expect(
            await loadSavedConversation({
                store,
                sessionId: 's1',
                contextStartSequence: 0,
                userMessageSequence: 2,
            })
        ).toBeNull()
    })

    it('adds the notice rows saved since the last run (the user used the computer)', async () => {
        const { store } = memoryStore([4])
        await savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 4,
        }).saveContext('s1', conversation)
        const asked: number[][] = []
        store.findNotices = async (_sessionId, after, before) => {
            asked.push([after, before])
            return ['The user took over the computer for 2 min, then gave it back.']
        }

        const loaded = await loadSavedConversation({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            userMessageSequence: 7,
        })
        expect(asked).toEqual([[4, 7]])
        expect(loaded?.at(-1)).toEqual({
            role: 'system',
            content: 'The user took over the computer for 2 min, then gave it back.',
        })
        expect(loaded?.length).toBe(conversation.length)
    })

    it('keeps the environment block of the first run for the next runs', async () => {
        const { store } = memoryStore([1])
        const environment = { shell: 'bash', isGitRepo: true, gitStatus: '', tree: ['src/'] }
        await savedConversationRepository({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            throughSequence: 1,
            environment,
        }).saveContext('s1', conversation)

        expect(
            await loadSavedEnvironment({ store, sessionId: 's1', contextStartSequence: 0 })
        ).toEqual(environment)
        // /clear or /compact moved the start: the next run reads the sandbox again
        expect(
            await loadSavedEnvironment({ store, sessionId: 's1', contextStartSequence: 5 })
        ).toBeNull()
        expect(
            await loadSavedEnvironment({ store, sessionId: 'other', contextStartSequence: 0 })
        ).toBeNull()
    })
})
