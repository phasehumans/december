import { prisma } from '@december/database'

import type { AppendScreenNotice } from './screenfiles.types'

/** the machine of the session, only when the session belongs to this user */
async function findOwnedSession(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, vmId: true, sandboxStatus: true },
    })
}

/**
 * Adds a notice row after the last message. The session row is locked first, so a prompt
 * saved at the same time cannot take the same sequence
 */
async function appendNotice(data: AppendScreenNotice) {
    const { sessionId, content, blocks } = data
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        const sequence = (last?.sequence ?? 0) + 1
        return tx.message.create({
            data: { sessionId, role: 'SYSTEM', content, sequence, blocks },
            select: {
                id: true,
                content: true,
                status: true,
                sequence: true,
                createdAt: true,
                updatedAt: true,
            },
        })
    })
}

export const screenFilesRepository = {
    findOwnedSession,
    appendNotice,
}
