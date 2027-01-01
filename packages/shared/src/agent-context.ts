// what December remembers in every session (the Memory tab of Connections). the old
// account rules are memories from the user now. the server checks every save with these
// limits, the web checks a form before it sends it, and the worker builds the memory part
// of the system prompt of a cloud run with the builder below.

import type { Tool } from './types'

/** the longest memory the user writes, in bytes (utf-8) */
export const USER_MEMORY_MAX_BYTES = 16 * 1024
/** all memories from the user together, in bytes. every one that is on goes into each run */
export const USER_MEMORIES_TOTAL_MAX_BYTES = 32 * 1024

/** the longest memory December saves, in characters */
export const MEMORY_MAX_CHARS = 500
/** the most memories an account keeps, from the user and from December together */
export const MEMORIES_PER_USER_MAX = 100
/** December's notes in the system prompt stop at this many characters */
export const MEMORY_PROMPT_LIMIT = 8000
/** the most memories one run may save, update or delete */
export const MEMORY_WRITES_PER_RUN = 20

/** the size of a text in bytes, as it is saved */
export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length

export type MemoryForPrompt = { handle: string; content: string }

const MEMORY_HEADING = '# Memory'

const USER_PART_HEADING = [
    '## From the user',
    'The user saved these on their December account. Follow them in every task.',
].join('\n')

const NOTES_PART_HEADING = [
    '## Your notes',
    'What you saved about the user in earlier sessions. Use them when they help with the task.',
    'Keep them current with the memory tool: save a lasting fact or preference the user tells you, update one that changed, delete one that is wrong. You can change only these notes, by their handle; the memories from the user above are read-only to you.',
].join('\n')

/** a memory from the user: one line as a list item, longer text as a block of its own */
const userMemoryBlock = (content: string): string => {
    const text = content.trim()
    return text.includes('\n') ? text : `- ${text}`
}

/**
 * The one memory part of the system prompt (M9): the memories from the user that are on,
 * written as instructions to follow and stopping at `USER_MEMORIES_TOTAL_MAX_BYTES`, then
 * December's own notes, newest first, each with the handle the memory tool uses and stopping
 * at `MEMORY_PROMPT_LIMIT` characters. The caller passes only the memories the run reads.
 */
export const buildMemorySection = (data: {
    userMemories: string[]
    notes: MemoryForPrompt[]
}): string => {
    const { userMemories, notes } = data
    const parts: string[] = []

    const blocks: string[] = []
    let usedBytes = 0
    for (const content of userMemories) {
        if (!content.trim()) continue
        const block = userMemoryBlock(content)
        const size = utf8Bytes(block)
        if (usedBytes + size > USER_MEMORIES_TOTAL_MAX_BYTES) break
        blocks.push(block)
        usedBytes += size
    }
    if (blocks.length > 0) parts.push([USER_PART_HEADING, ...blocks].join('\n\n'))

    if (notes.length > 0) {
        const lines: string[] = []
        let used = NOTES_PART_HEADING.length
        for (const note of notes) {
            const line = `- [${note.handle}] ${note.content.replace(/\s+/g, ' ').trim()}`
            if (used + line.length + 1 > MEMORY_PROMPT_LIMIT) break
            lines.push(line)
            used += line.length + 1
        }
        const left = notes.length - lines.length
        parts.push(
            [
                NOTES_PART_HEADING,
                '',
                ...lines,
                ...(left > 0 ? [`(${left} older notes did not fit here.)`] : []),
            ].join('\n')
        )
    }

    return parts.length > 0 ? [MEMORY_HEADING, ...parts].join('\n\n') : ''
}

// the memory of one session, the same for a cloud run and for a signed-in terminal: which
// rows the session reads, the memory part of its prompt, and the memory tool. Only the
// place the rows live differs (the database in the worker, the server routes in the cli).

export type MemoryRow = { id: string; content: string }

export type AccountContext = {
    /** the text of the memories from the user that are on, newest first: always read (M4) */
    userMemories: string[]
    /** December saves and reads its own memories: on for every account, off with no account */
    memoryEnabled: boolean
    /** December's own memories that are on, newest first. empty while memoryEnabled is off */
    memories: MemoryRow[]
}

export const NO_ACCOUNT_CONTEXT: AccountContext = {
    userMemories: [],
    memoryEnabled: false,
    memories: [],
}

/**
 * What a session reads from the rows of an account, newest first (M3, M4): the memories
 * from the user that are on always, December's own only while memory is on.
 */
export const toAccountContext = (data: {
    memoryEnabled: boolean
    rows: Array<{ id: string; content: string; source: string; enabled?: boolean }>
}): AccountContext => {
    const { memoryEnabled } = data
    const rows = data.rows.filter((row) => row.enabled !== false)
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

/** where the memory tool reads and writes */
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
    /** the values of the secrets of the run: never saved in a memory */
    secretValues?: string[]
    store: MemoryStore
}): Tool<MemoryToolInput> => {
    const { userId, sessionId, sessionTitle, memories, secretValues = [], store } = data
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
