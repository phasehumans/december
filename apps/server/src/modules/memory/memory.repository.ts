import { prisma } from '@december/database'

import type { MemoryChange } from './memory.types'

/** every memory of the account, newest first (M6). old rules may put it over the cap (M8) */
const findMemories = async (userId: string) => {
    return prisma.userMemory.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    })
}

const countMemories = async (userId: string) => {
    return prisma.userMemory.count({ where: { userId } })
}

const findMemory = async (userId: string, id: string) => {
    return prisma.userMemory.findFirst({ where: { id, userId } })
}

/** a memory from the user */
const createMemory = async (data: { userId: string; content: string }) => {
    return prisma.userMemory.create({ data: { ...data, source: 'user', enabled: true } })
}

const updateMemory = async (id: string, data: MemoryChange) => {
    return prisma.userMemory.update({ where: { id }, data })
}

const deleteMemory = async (userId: string, id: string) => {
    return prisma.userMemory.deleteMany({ where: { id, userId } })
}

const deleteAllMemories = async (userId: string) => {
    return prisma.userMemory.deleteMany({ where: { userId } })
}

const findMemoryEnabled = async (userId: string) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { memoryEnabled: true },
    })
    return user?.memoryEnabled ?? false
}

const setMemoryEnabled = async (userId: string, enabled: boolean) => {
    return prisma.user.update({
        where: { id: userId },
        data: { memoryEnabled: enabled },
        select: { memoryEnabled: true },
    })
}

export const memoryRepository = {
    findMemories,
    countMemories,
    findMemory,
    createMemory,
    updateMemory,
    deleteMemory,
    deleteAllMemories,
    findMemoryEnabled,
    setMemoryEnabled,
}
