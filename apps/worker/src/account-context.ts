/**
 * The memory of a cloud run (the Memory tab of Connections). The memories from the user that
 * are on (the old account rules moved in here) always go into the system prompt; December's
 * own memories that are on go in, and the memory tool may save new ones, only while the user
 * lets December save memories (User.memoryEnabled). The tool changes only December's own
 * memories (M5). It runs in the worker, never in the sandbox, and only ever reads or writes
 * the rows of the user of the run.
 */
import { prisma } from '@december/database'
import {
    NO_ACCOUNT_CONTEXT,
    createMemoryTool as createSharedMemoryTool,
    toAccountContext,
} from '@december/shared/agent-context'

import type { Tool } from '@december/shared'
import type {
    AccountContext,
    MemoryRow,
    MemoryStore,
    MemoryToolInput,
} from '@december/shared/agent-context'

// the parts a signed-in terminal uses too live in the shared package
export { memoryHandle, withAccountContext } from '@december/shared/agent-context'
export type { AccountContext, MemoryRow, MemoryStore, MemoryToolInput }

const NO_CONTEXT = NO_ACCOUNT_CONTEXT

/**
 * The memories of the user that are on (M3): those from the user always, December's own only
 * while memory is on (M4). A run with no user, or a read that fails, has none: the run goes on
 * without them.
 */
export const loadAccountContext = async (userId: string | undefined): Promise<AccountContext> => {
    if (!userId) return NO_CONTEXT
    try {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { memoryEnabled: true },
        })
        const memoryEnabled = Boolean(user?.memoryEnabled)
        const rows = await prisma.userMemory.findMany({
            where: {
                userId,
                enabled: true,
                ...(memoryEnabled ? {} : { source: { not: 'agent' } }),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            select: { id: true, content: true, source: true },
        })
        return toAccountContext({ memoryEnabled, rows })
    } catch (error) {
        console.warn('[WORKER] could not load the memory:', error)
        return NO_CONTEXT
    }
}

/** the default place of the memory tool of a cloud run: the database */
export const prismaMemoryStore: MemoryStore = {
    isEnabled: async (userId) => {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { memoryEnabled: true },
        })
        return Boolean(user?.memoryEnabled)
    },
    count: (userId) => prisma.userMemory.count({ where: { userId } }),
    create: (row) =>
        prisma.userMemory.create({
            data: { ...row, source: 'agent' },
            select: { id: true, content: true },
        }),
    // only December's own memories: the user's are read-only to the tool (M5)
    update: async (userId, id, content) =>
        (
            await prisma.userMemory.updateMany({
                where: { id, userId, source: 'agent' },
                data: { content },
            })
        ).count > 0,
    remove: async (userId, id) =>
        (await prisma.userMemory.deleteMany({ where: { id, userId, source: 'agent' } })).count > 0,
}

/** the memory tool of one cloud run (the shared tool on the rows of the database) */
export const createMemoryTool = (data: {
    userId: string
    sessionId: string | null
    sessionTitle: string | null
    memories: MemoryRow[]
    /** the values of the secrets in the sandbox: never saved in a memory */
    secretValues?: string[]
    store?: MemoryStore
}): Tool<MemoryToolInput> =>
    createSharedMemoryTool({ ...data, store: data.store ?? prismaMemoryStore })

/** the title the memories saved in this session show; null when it cannot be read */
export const readSessionTitle = async (sessionId: string): Promise<string | null> => {
    try {
        const session = await prisma.session.findUnique({
            where: { id: sessionId },
            select: { title: true },
        })
        return session?.title?.slice(0, 200) ?? null
    } catch (error) {
        console.warn('[WORKER] could not read the session title for memory:', error)
        return null
    }
}
