import { generateSessionTitle } from '@december/agent'
import { prisma } from '@december/database'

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

/** the token counts of the title call, with the model, as an AgentUsage event has them */
export type TitleUsage = {
    model: string
    promptTokens: number
    completionTokens: number
    cacheCreationInputTokens?: number
    cacheReadInputTokens?: number
    promptTokensExcludeCache?: boolean
}

export interface NameSessionAfterRun {
    sessionId: string
    llm: LLMProvider
    model: string
    /** pays for the call like a step of the run (credits or the user's own key) */
    charge: (usage: TitleUsage) => Promise<void>
    /** sends an event to the session's open pages */
    publish: (event: Record<string, unknown>) => Promise<void>
    store?: SessionTitleStore
}

/**
 * Names a cloud session as the terminal does (upgradeAutoTitle): after a run, a session that
 * still has the title cut from its first prompt asks the run's model for a short title of
 * 3 to 6 words. It runs once: the saved title is AUTO from then on. A session someone
 * renamed (MANUAL), or one with a title made another way (empty), is never named.
 * Returns the new title, or null when there was none.
 */
export const nameSessionAfterRun = async (data: NameSessionAfterRun): Promise<string | null> => {
    const { sessionId, llm, model, charge, publish, store = prismaSessionTitleStore } = data

    const state = await store.readTitleState(sessionId)
    if (state?.titleSource !== 'PROMPT') return null

    const messages = await store.readConversation(sessionId)
    // a run that failed before any answer: the next run names it
    if (!messages.some((message) => message.role === 'assistant')) return null

    let usage: TitleUsage | null = null
    const title = await generateSessionTitle({
        llm,
        messages,
        modelOptions: { model },
        onUsage: (chunk) => {
            usage = { ...chunk, model }
        },
    })
    // the call is paid for even when no usable title came back
    if (usage) await charge(usage)
    if (!title) return null

    const saved = await store.saveAutoTitle({ sessionId, title, updatedAt: state.updatedAt })
    if (!saved) return null

    await publish({ type: 'SessionTitle', sessionId, title })
    return title
}
