// what December remembers in every session (the Memory tab of Connections). the old
// account rules are memories from the user now. the server checks every save with these
// limits, the web checks a form before it sends it, and the worker builds the memory part
// of the system prompt of a cloud run with the builder below.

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
