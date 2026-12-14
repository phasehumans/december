import { prisma } from '@december/database'

import type { AgentMessage } from '@december/shared'

/**
 * The real conversation of a cloud session (AgentContext), as the cli keeps it in its
 * session files: tool calls, tool results, thinking blocks with their signatures and
 * compaction summaries. The next run goes on from it. The chat rows (Message) stay for
 * the web only; the conversation is rebuilt from them only when nothing usable is saved.
 */
export interface SavedConversationRow {
    sessionId: string
    messages: AgentMessage[]
    contextStartSequence: number
    throughSequence: number
}

export interface SavedConversationStore {
    find(sessionId: string): Promise<SavedConversationRow | null>
    /** true when the chat still has the user message with this sequence */
    hasUserMessage(sessionId: string, sequence: number): Promise<boolean>
    save(row: SavedConversationRow): Promise<void>
    /**
     * The notice rows (role SYSTEM with a `notice` block, e.g. "You used the computer")
     * after one sequence and before another: text the agent reads in its history.
     */
    findNotices?(
        sessionId: string,
        afterSequence: number,
        beforeSequence: number
    ): Promise<string[]>
}

/**
 * true for the blocks of a notice row the agent still has to read (screen give back, files
 * dropped). A row marked `toldAgent` is left out: the run that followed it gave the words
 * to the agent itself (a new sandbox, task-branch.ts), so they are in the conversation
 */
export const isNoticeRow = (blocks: unknown): boolean =>
    Array.isArray(blocks) &&
    blocks.some((block: any) => block && block.type === 'notice' && block.toldAgent !== true)

export const prismaSavedConversationStore: SavedConversationStore = {
    find: async (sessionId) => {
        const row = await prisma.agentContext.findUnique({ where: { sessionId } })
        if (!row || !Array.isArray(row.messages)) return null
        return {
            sessionId,
            messages: row.messages as unknown as AgentMessage[],
            contextStartSequence: row.contextStartSequence,
            throughSequence: row.throughSequence,
        }
    },
    hasUserMessage: async (sessionId, sequence) => {
        const message = await prisma.message.findFirst({
            where: { sessionId, sequence, role: 'USER' },
            select: { id: true },
        })
        return Boolean(message)
    },
    findNotices: async (sessionId, afterSequence, beforeSequence) => {
        const rows = await prisma.message.findMany({
            where: {
                sessionId,
                role: 'SYSTEM',
                sequence: { gt: afterSequence, lt: beforeSequence },
            },
            orderBy: { sequence: 'asc' },
            select: { content: true, blocks: true },
        })
        return rows.filter((row) => isNoticeRow(row.blocks)).map((row) => row.content)
    },
    save: async (row) => {
        const data = {
            messages: row.messages as any,
            contextStartSequence: row.contextStartSequence,
            throughSequence: row.throughSequence,
        }
        await prisma.agentContext.upsert({
            where: { sessionId: row.sessionId },
            create: { sessionId: row.sessionId, ...data },
            update: data,
        })
    },
}

/** the system prompt is written fresh for each run (rules, skills, memory change) */
const withoutSystemPrompt = (messages: AgentMessage[]) =>
    messages[0]?.role === 'system' ? messages.slice(1) : messages

/**
 * The saved conversation for a new run, or null when it must be rebuilt from the chat:
 * nothing saved, /clear or /compact moved the start of the context, or /rewind removed
 * the last prompt it holds.
 */
export const loadSavedConversation = async (data: {
    store: SavedConversationStore
    sessionId: string
    contextStartSequence: number
    /** the prompt of this run */
    userMessageSequence: number
}): Promise<AgentMessage[] | null> => {
    const { store, sessionId, contextStartSequence, userMessageSequence } = data
    const row = await store.find(sessionId)
    if (!row || row.messages.length === 0) return null
    if (row.contextStartSequence !== contextStartSequence) return null
    if (row.throughSequence >= userMessageSequence) return null
    if (!(await store.hasUserMessage(sessionId, row.throughSequence))) return null
    // notices saved since the last run (the user used the computer): the agent reads them
    // before the new prompt, as the rebuilt history would show them
    const notices = store.findNotices
        ? await store
              .findNotices(sessionId, row.throughSequence, userMessageSequence)
              .catch((error: unknown) => {
                  console.warn('[SavedConversation] notices unread:', (error as Error)?.message)
                  return [] as string[]
              })
        : []
    return [
        ...withoutSystemPrompt(row.messages),
        ...notices.map((content): AgentMessage => ({ role: 'system', content })),
    ]
}

/**
 * The agent's session repository for one run: every save of the agent writes the
 * conversation to the session. `markThrough` records a message the agent read mid-run.
 */
export const savedConversationRepository = (data: {
    store: SavedConversationStore
    sessionId: string
    contextStartSequence: number
    /** the prompt of this run */
    throughSequence: number
}) => {
    const { store, sessionId, contextStartSequence } = data
    let throughSequence = data.throughSequence
    return {
        markThrough: (sequence: number) => {
            if (Number.isInteger(sequence) && sequence > throughSequence) throughSequence = sequence
        },
        saveContext: async (_agentSessionId: string, messages: AgentMessage[]) => {
            await store.save({
                sessionId,
                messages: withoutSystemPrompt(messages),
                contextStartSequence,
                throughSequence,
            })
        },
        // the run loads the conversation itself, before the agent starts
        loadContext: async (_agentSessionId: string): Promise<AgentMessage[]> => [],
    }
}
