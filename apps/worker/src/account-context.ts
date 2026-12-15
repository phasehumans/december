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
    MEMORIES_PER_USER_MAX,
    MEMORY_MAX_CHARS,
    MEMORY_WRITES_PER_RUN,
    buildMemorySection,
} from '@december/shared/agent-context'

import type { Tool } from '@december/shared'

export type MemoryRow = { id: string; content: string }

export type AccountContext = {
    /** the text of the memories from the user that are on, newest first: always read (M4) */
    userMemories: string[]
    /** "Let December save memories" */
    memoryEnabled: boolean
    /** December's own memories that are on, newest first. empty while memoryEnabled is off */
    memories: MemoryRow[]
}

const NO_CONTEXT: AccountContext = { userMemories: [], memoryEnabled: false, memories: [] }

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
        return {
            userMemories: rows.filter((row) => row.source !== 'agent').map((row) => row.content),
            memoryEnabled,
            memories: memoryEnabled
                ? rows
                      .filter((row) => row.source === 'agent')
                      .slice(0, MEMORIES_PER_USER_MAX)
                      .map((row) => ({ id: row.id, content: row.content }))
                : [],
        }
    } catch (error) {
        console.warn('[WORKER] could not load the memory:', error)
        return NO_CONTEXT
    }
}

/** the short name of December's memory at this place of the list, for the prompt and the tool */
export const memoryHandle = (index: number) => `m${index + 1}`

/**
 * The account parts of the system prompt: the one Memory section first (M9: the memories from
 * the user as instructions, the lowest level like the global AGENTS.md of the cli, then
 * December's notes with their handles), then what the run already has.
 */
export const withAccountContext = (data: {
    context: AccountContext
    userRules: string | undefined
}): string => {
    const { context, userRules } = data
    const memory = buildMemorySection({
        userMemories: context.userMemories,
        notes: context.memoryEnabled
            ? context.memories.map((row, index) => ({
                  handle: memoryHandle(index),
                  content: row.content,
              }))
            : [],
    })
    return [memory, userRules]
        .map((part) => (part ?? '').trim())
        .filter(Boolean)
        .join('\n\n')
}

/** where the memory tool reads and writes; the default is the database */
export type MemoryStore = {
    isEnabled: (userId: string) => Promise<boolean>
    count: (userId: string) => Promise<number>
    create: (row: {
        userId: string
        content: string
        sessionId: string | null
        sessionTitle: string | null
    }) => Promise<MemoryRow>
    /** returns false when the row is not the user's, is not December's own, or is gone */
    update: (userId: string, id: string, content: string) => Promise<boolean>
    remove: (userId: string, id: string) => Promise<boolean>
}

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

export type MemoryToolInput = {
    action: 'save' | 'update' | 'delete'
    content?: string
    id?: string
}

const MEMORY_TOOL_SCHEMA = {
    type: 'object',
    properties: {
        action: {
            type: 'string',
            enum: ['save', 'update', 'delete'],
            description:
                '"save": a new memory. "update": change the memory `id`. "delete": remove the memory `id`.',
        },
        content: {
            type: 'string',
            description: `For "save" and "update": one short fact, at most ${MEMORY_MAX_CHARS} characters.`,
        },
        id: {
            type: 'string',
            description:
                'For "update" and "delete": the handle of one of your notes, like m3. The memories from the user have no handle and cannot be changed.',
        },
    },
    required: ['action'],
}

/**
 * The memory tool of one run. `memories` is the list of December's notes the prompt shows,
 * so the handles match (m1 is the newest). A memory saved in the run gets the next handle.
 * The memories from the user have no handle, so the tool cannot reach them (M5). Secret
 * values of the run are refused, and a run can make at most `MEMORY_WRITES_PER_RUN` changes.
 */
export const createMemoryTool = (data: {
    userId: string
    sessionId: string | null
    sessionTitle: string | null
    memories: MemoryRow[]
    /** the values of the secrets in the sandbox: never saved in a memory */
    secretValues?: string[]
    store?: MemoryStore
}): Tool<MemoryToolInput> => {
    const {
        userId,
        sessionId,
        sessionTitle,
        memories,
        secretValues = [],
        store = prismaMemoryStore,
    } = data
    const ids = new Map(memories.map((row, index) => [memoryHandle(index), row.id]))
    const secrets = secretValues.filter((value) => value.length >= 6)
    let writes = 0
    // handles are never used twice in a run, also after a delete
    let nextIndex = memories.length

    const checkContent = (content: string | undefined): string | { error: string } => {
        const text = (content ?? '').replace(/\s+/g, ' ').trim()
        if (!text) return { error: 'Error: write the memory in "content".' }
        if (text.length > MEMORY_MAX_CHARS) {
            return { error: `Error: a memory is at most ${MEMORY_MAX_CHARS} characters.` }
        }
        if (secrets.some((value) => text.includes(value))) {
            return { error: 'Error: a memory must not hold a secret value.' }
        }
        return text
    }

    return {
        name: 'memory',
        description:
            'Save, update or delete what you remember about the user across sessions. Save only lasting facts and preferences the user tells you or that will help in later tasks, one short fact per memory. Never save secrets, keys, passwords or personal data the user did not ask you to keep. You can update or delete only your own notes; the memories from the user are read-only.',
        inputSchema: MEMORY_TOOL_SCHEMA,
        executionMode: 'sequential',
        execute: async (input) => {
            const action = input?.action
            if (action !== 'save' && action !== 'update' && action !== 'delete') {
                return 'Error: action must be "save", "update" or "delete".'
            }
            if (writes >= MEMORY_WRITES_PER_RUN) {
                return `Error: this session already changed ${MEMORY_WRITES_PER_RUN} memories.`
            }
            if (!(await store.isEnabled(userId))) {
                return 'Error: the user turned off saving memories.'
            }

            if (action === 'save') {
                const text = checkContent(input.content)
                if (typeof text !== 'string') return text.error
                if ((await store.count(userId)) >= MEMORIES_PER_USER_MAX) {
                    return `Error: memory is full (${MEMORIES_PER_USER_MAX}). Update or delete a memory first.`
                }
                const row = await store.create({ userId, content: text, sessionId, sessionTitle })
                const handle = memoryHandle(nextIndex++)
                ids.set(handle, row.id)
                writes++
                return `Saved as ${handle}.`
            }

            const handle = (input.id ?? '').trim()
            const id = ids.get(handle)
            if (!id) {
                return `Error: no note ${handle || 'with that id'}. You can change only your own notes, by their handle; the memories from the user are read-only.`
            }

            if (action === 'update') {
                const text = checkContent(input.content)
                if (typeof text !== 'string') return text.error
                if (!(await store.update(userId, id, text))) {
                    return `Error: note ${handle} is gone.`
                }
                writes++
                return `Updated ${handle}.`
            }

            if (!(await store.remove(userId, id))) return `Error: note ${handle} is gone.`
            ids.delete(handle)
            writes++
            return `Deleted ${handle}.`
        },
    }
}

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
