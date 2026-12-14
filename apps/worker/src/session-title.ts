import { generateSessionTitle } from '@december/agent'
import { prisma } from '@december/database'
import { anthropicProvider } from '@december/providers'
import { WALLET_HELPER_MODEL } from '@december/shared'

import type { LLMProvider } from '@december/providers'
import type { AgentMessage } from '@december/shared'

/** the first messages are enough to say what a session is about */
const TITLE_MESSAGE_COUNT = 12

/** the reads and the write of the naming step, apart so tests need no database */
export interface SessionTitleStore {
    /** how the session's title was made, and when the session last changed */
    readTitleState: (sessionId: string) => Promise<{
        titleSource: 'PROMPT' | 'AUTO' | 'MANUAL' | null
        updatedAt: Date
    } | null>
    /** the first user and assistant messages, oldest first */
    readConversation: (sessionId: string) => Promise<AgentMessage[]>
    /** saves the title only while it is still the prompt title. false when it was not */
    saveAutoTitle: (data: { sessionId: string; title: string; updatedAt: Date }) => Promise<boolean>
}

export const prismaSessionTitleStore: SessionTitleStore = {
    readTitleState: (sessionId) =>
        prisma.session.findUnique({
            where: { id: sessionId },
            select: { titleSource: true, updatedAt: true },
        }),
    readConversation: async (sessionId) => {
        const rows = await prisma.message.findMany({
            where: { sessionId, role: { in: ['USER', 'ASSISTANT'] } },
            orderBy: { sequence: 'asc' },
            take: TITLE_MESSAGE_COUNT,
            select: { role: true, content: true },
        })
        return rows.map((row) => ({
            role: row.role === 'USER' ? 'user' : 'assistant',
            content: row.content,
        })) as AgentMessage[]
    },
    saveAutoTitle: async ({ sessionId, title, updatedAt }) => {
        // a rename while the model wrote the title wins: it set MANUAL. the same updatedAt,
        // so a new title does not move the session in the recent list
        const { count } = await prisma.session.updateMany({
            where: { id: sessionId, titleSource: 'PROMPT' },
            data: { title, titleSource: 'AUTO', updatedAt },
        })
        return count > 0
    },
}

export interface NameSessionAtRunStart {
    sessionId: string
    /** December's Anthropic key. With none the session keeps its prompt title */
    apiKey?: string
    /** sends an event to the session's open pages */
    publish: (event: Record<string, unknown>) => Promise<void>
    /** the model client. Tests pass a fake; the run uses Anthropic with apiKey */
    llm?: LLMProvider
    store?: SessionTitleStore
}

/**
 * Names a cloud session when its run starts, in parallel with the run: a session that
 * still has the title cut from its first prompt asks a small model (Claude Haiku on
 * December's key, never charged to the user) for a short title of 3 to 6 words, from the
 * prompt alone. It runs once: the saved title is AUTO from then on. A session someone
 * renamed (MANUAL), or one with a title made another way (empty), is never named. When
 * the call fails the next run tries again. Returns the new title, or null when there was none.
 */
export const nameSessionAtRunStart = async (
    data: NameSessionAtRunStart
): Promise<string | null> => {
    const { sessionId, apiKey, publish, llm, store = prismaSessionTitleStore } = data

    const key = apiKey?.trim()
    if (!llm && !key) return null

    const state = await store.readTitleState(sessionId)
    if (state?.titleSource !== 'PROMPT') return null

    const messages = await store.readConversation(sessionId)
    if (!messages.some((message) => message.role === 'user')) return null

    const title = await generateSessionTitle({
        llm: llm ?? anthropicProvider(undefined, key),
        messages,
        modelOptions: { model: WALLET_HELPER_MODEL },
    })
    if (!title) return null

    const saved = await store.saveAutoTitle({ sessionId, title, updatedAt: state.updatedAt })
    if (!saved) return null

    await publish({ type: 'SessionTitle', sessionId, title })
    return title
}
