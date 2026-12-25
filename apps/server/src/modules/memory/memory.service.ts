import {
    MEMORIES_PER_USER_MAX,
    USER_MEMORIES_TOTAL_MAX_BYTES,
} from '@december/shared/agent-context'

import { AppError } from '../../shared/appError'

import { memoryRepository } from './memory.repository'
import { isOverUserTotal, memoryLengthError, toPublicMemory } from './memory.utils'

import type {
    AddMemory,
    AddNote,
    MemoryRef,
    SetMemoryEnabled,
    UpdateMemory,
    UpdateNote,
    UserRef,
} from './memory.types'

const USER_TOTAL_ERROR = `All your memories together can be up to ${USER_MEMORIES_TOTAL_MAX_BYTES / 1024} KiB. Make one shorter.`

/** every memory, newest first, and whether December saves and reads its own (M4) */
const listMemories = async (data: UserRef) => {
    const { userId } = data
    const [enabled, memories] = await Promise.all([
        memoryRepository.findMemoryEnabled(userId),
        memoryRepository.findMemories(userId),
    ])
    return { enabled, memories: memories.map(toPublicMemory) }
}

const setMemoryEnabled = async (data: SetMemoryEnabled) => {
    const { userId, enabled } = data
    const user = await memoryRepository.setMemoryEnabled(userId, enabled)
    return { enabled: user.memoryEnabled }
}

/** a memory from the user: up to 16 KiB, and 100 memories in all (M7, M8) */
const addMemory = async (data: AddMemory) => {
    const { userId, content } = data
    const lengthError = memoryLengthError('user', content)
    if (lengthError) throw new AppError(lengthError, 400)
    if ((await memoryRepository.countMemories(userId)) >= MEMORIES_PER_USER_MAX) {
        throw new AppError(
            `You can keep up to ${MEMORIES_PER_USER_MAX} memories. Delete one first.`,
            409
        )
    }
    const memories = await memoryRepository.findMemories(userId)
    if (isOverUserTotal({ memories, before: '', after: content })) {
        throw new AppError(USER_TOTAL_ERROR, 400)
    }
    const memory = await memoryRepository.createMemory({ userId, content })
    return { memory: toPublicMemory(memory) }
}

/** a new text, the switch (M3), or both. the text keeps the limit of its source (M7) */
const updateMemory = async (data: UpdateMemory) => {
    const { userId, id, content, enabled } = data
    const existing = await memoryRepository.findMemory(userId, id)
    if (!existing) throw new AppError('Memory not found', 404)
    if (content !== undefined) {
        const lengthError = memoryLengthError(existing.source, content)
        if (lengthError) throw new AppError(lengthError, 400)
        if (existing.source !== 'agent') {
            const memories = await memoryRepository.findMemories(userId)
            if (isOverUserTotal({ memories, before: existing.content, after: content })) {
                throw new AppError(USER_TOTAL_ERROR, 400)
            }
        }
    }
    const memory = await memoryRepository.updateMemory(existing.id, {
        ...(content !== undefined ? { content } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
    })
    return { memory: toPublicMemory(memory) }
}

/** December saves and changes its notes only while the user lets it (M4) */
const requireMemoryOn = async (data: UserRef) => {
    const { userId } = data
    if (!(await memoryRepository.findMemoryEnabled(userId))) {
        throw new AppError('Saving memories is off.', 403)
    }
}

/**
 * A note December saved with its memory tool in a terminal session. The same limits as a
 * note of a cloud run: 500 characters, and 100 memories in all (M7, M8).
 */
const addNote = async (data: AddNote) => {
    const { userId, content, sessionTitle } = data
    await requireMemoryOn({ userId })
    const lengthError = memoryLengthError('agent', content)
    if (lengthError) throw new AppError(lengthError, 400)
    if ((await memoryRepository.countMemories(userId)) >= MEMORIES_PER_USER_MAX) {
        throw new AppError(
            `You can keep up to ${MEMORIES_PER_USER_MAX} memories. Delete one first.`,
            409
        )
    }
    const memory = await memoryRepository.createNote({ userId, content, sessionTitle })
    return { memory: toPublicMemory(memory) }
}

/** a new text for one of December's notes; a memory from the user is not found here (M5) */
const updateNote = async (data: UpdateNote) => {
    const { userId, id, content } = data
    await requireMemoryOn({ userId })
    const lengthError = memoryLengthError('agent', content)
    if (lengthError) throw new AppError(lengthError, 400)
    const result = await memoryRepository.updateNote({ userId, id, content })
    if (result.count === 0) throw new AppError('Memory not found', 404)
    return { updated: true }
}

const deleteNote = async (data: MemoryRef) => {
    const { userId, id } = data
    await requireMemoryOn({ userId })
    const result = await memoryRepository.deleteNote(userId, id)
    if (result.count === 0) throw new AppError('Memory not found', 404)
    return { deleted: true }
}

const deleteMemory = async (data: MemoryRef) => {
    const { userId, id } = data
    const result = await memoryRepository.deleteMemory(userId, id)
    if (result.count === 0) throw new AppError('Memory not found', 404)
    return { deleted: true }
}

const deleteAllMemories = async (data: UserRef) => {
    const { userId } = data
    const result = await memoryRepository.deleteAllMemories(userId)
    return { deleted: result.count }
}

export const memoryService = {
    listMemories,
    setMemoryEnabled,
    addMemory,
    addNote,
    updateNote,
    deleteNote,
    updateMemory,
    deleteMemory,
    deleteAllMemories,
}
