import { prisma } from '@december/database'

/** the machine of the session, only when the session belongs to this user */
async function findOwnedSession(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, vmId: true, sandboxStatus: true },
    })
}

export const screenFilesRepository = {
    findOwnedSession,
}
