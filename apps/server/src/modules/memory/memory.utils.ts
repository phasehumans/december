import {
    MEMORY_MAX_CHARS,
    USER_MEMORIES_TOTAL_MAX_BYTES,
    USER_MEMORY_MAX_BYTES,
    utf8Bytes,
} from '@december/shared/agent-context'

import type { StoredMemory } from './memory.types'

/** a memory as the web sees it */
export const toPublicMemory = (memory: StoredMemory) => ({
    id: memory.id,
    content: memory.content,
    source: memory.source === 'agent' ? ('agent' as const) : ('user' as const),
    enabled: memory.enabled,
    sessionId: memory.sessionId,
    sessionTitle: memory.sessionTitle,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
})

/**
 * Why this text cannot be a memory of this source, or null (M7): the user writes up to
 * 16 KiB, a memory December saved stays at 500 characters, also when the user edits it.
 */
export const memoryLengthError = (source: string, content: string): string | null => {
    if (source === 'agent') {
        return content.length > MEMORY_MAX_CHARS
            ? `A memory December saved is at most ${MEMORY_MAX_CHARS} characters.`
            : null
    }
    return utf8Bytes(content) > USER_MEMORY_MAX_BYTES
        ? `A memory is at most ${USER_MEMORY_MAX_BYTES / 1024} KiB.`
        : null
}

/**
 * True when the memories from the user would go over their total once `before` becomes
 * `after`. A change that does not make them bigger is always allowed, so an account that is
 * over already (old rows) can still edit and shorten them.
 */
export const isOverUserTotal = (data: {
    memories: StoredMemory[]
    before: string
    after: string
}): boolean => {
    const { memories, before, after } = data
    const growth = utf8Bytes(after) - utf8Bytes(before)
    if (growth <= 0) return false
    const total = memories
        .filter((memory) => memory.source !== 'agent')
        .reduce((sum, memory) => sum + utf8Bytes(memory.content), 0)
    return total + growth > USER_MEMORIES_TOTAL_MAX_BYTES
}
