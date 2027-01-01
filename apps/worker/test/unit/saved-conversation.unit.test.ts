import { describe, expect, it } from 'bun:test'

import { CONTEXT_PICTURES_LIVE_1H_MS } from '../../src/context-pictures'
import { usesLongPromptCache } from '../../src/llm-source'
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

describe('screenshots come back for as long as the prompt cache lives', () => {
    const savedAt = new Date('2027-01-01T10:00:00Z')
    const load = async (data: { minutesLater: number; picturesLiveMs?: number }) => {
        const { minutesLater, picturesLiveMs } = data
        const key = 'sessions/s1/context/a.png'
        const store: SavedConversationStore = {
            pictures: {
                put: async () => {},
                load: async () => new Uint8Array([1, 2, 3]),
                remove: async () => {},
            },
            find: async () => ({
                sessionId: 's1',
                messages: [
                    {
                        role: 'tool',
                        toolCallId: 't1',
                        content: 'screen',
                        savedPictures: [{ mediaType: 'image/png', key }],
                    },
                ],
                contextStartSequence: 0,
                throughSequence: 4,
                updatedAt: savedAt,
            }),
            hasUserMessage: async () => true,
            save: async () => {},
        }
        const heard: Date[] = []
        const messages = await loadSavedConversation({
            store,
            sessionId: 's1',
            contextStartSequence: 0,
            userMessageSequence: 6,
            now: savedAt.getTime() + minutesLater * 60_000,
            ...(picturesLiveMs ? { picturesLiveMs } : {}),
            onSavedAt: (at) => heard.push(at),
        })
        return { hasImage: Boolean(messages?.[0]?.images?.length), heard }
    }

    it('5-minute cache: gone after 10 minutes', async () => {
        expect((await load({ minutesLater: 3 })).hasImage).toBe(true)
        expect((await load({ minutesLater: 10 })).hasImage).toBe(false)
    })

    it('1-hour cache: still there after 40 minutes, gone after an hour', async () => {
        const picturesLiveMs = CONTEXT_PICTURES_LIVE_1H_MS
        const later = await load({ minutesLater: 40, picturesLiveMs })
        expect(later.hasImage).toBe(true)
        expect(later.heard).toEqual([savedAt])
        expect((await load({ minutesLater: 60, picturesLiveMs })).hasImage).toBe(false)
    })
})

describe('usesLongPromptCache', () => {
    const chat = { source: 'CREDITS' as const, freePlan: false, githubRun: false }

    it('only a chat on December credits keeps its prompt cache for 1 hour', () => {
        expect(usesLongPromptCache(chat)).toBe(true)
        expect(usesLongPromptCache({ ...chat, source: 'OWN_KEY' })).toBe(false)
        expect(usesLongPromptCache({ ...chat, freePlan: true })).toBe(false)
        expect(usesLongPromptCache({ ...chat, githubRun: true })).toBe(false)
    })
})
