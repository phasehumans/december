import { prisma } from '@december/database'

const artifactSelect = {
    id: true,
    kind: true,
    name: true,
    title: true,
    contentType: true,
    sizeBytes: true,
    sourcePath: true,
    createdAt: true,
} as const

/** the session, only when it belongs to this user */
async function findOwnedSession(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true },
    })
}

/** the artifacts of a session, newest first */
async function findBySession(sessionId: string) {
    return prisma.sessionArtifact.findMany({
        where: { sessionId },
        select: artifactSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
}

/** one artifact of a session, only when the session belongs to this user */
async function findOwnedArtifact(data: { sessionId: string; userId: string; artifactId: string }) {
    const { sessionId, userId, artifactId } = data
    return prisma.sessionArtifact.findFirst({
        where: { id: artifactId, sessionId, session: { userId } },
        select: { ...artifactSelect, fileKey: true },
    })
}

async function deleteArtifact(data: { sessionId: string; artifactId: string }) {
    const { sessionId, artifactId } = data
    const result = await prisma.sessionArtifact.deleteMany({
        where: { id: artifactId, sessionId },
    })
    return result.count
}

export const artifactRepository = {
    findOwnedSession,
    findBySession,
    findOwnedArtifact,
    deleteArtifact,
}
