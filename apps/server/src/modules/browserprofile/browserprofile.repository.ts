import { prisma } from '@december/database'

import type { ProfileOfRepo, SaveProfileRow } from './browserprofile.types'

/** the session with its machine and repository, only when it belongs to this user */
async function findOwnedSession(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: {
            id: true,
            vmId: true,
            sandboxStatus: true,
            gitProvider: true,
            githubRepoOwner: true,
            githubRepoName: true,
            repoUrl: true,
            githubRepoUrl: true,
        },
    })
}

async function findProfile(data: ProfileOfRepo) {
    const { userId, repoKey } = data
    return prisma.browserProfile.findUnique({
        where: { userId_repoKey: { userId, repoKey } },
        select: { fileKey: true, sizeBytes: true, savedAt: true },
    })
}

async function upsertProfile(data: SaveProfileRow) {
    const { userId, repoKey, fileKey, sizeBytes } = data
    const savedAt = new Date()
    return prisma.browserProfile.upsert({
        where: { userId_repoKey: { userId, repoKey } },
        create: { userId, repoKey, fileKey, sizeBytes, savedAt },
        update: { fileKey, sizeBytes, savedAt },
        select: { sizeBytes: true, savedAt: true },
    })
}

async function deleteProfile(data: ProfileOfRepo) {
    const { userId, repoKey } = data
    const result = await prisma.browserProfile.deleteMany({ where: { userId, repoKey } })
    return result.count
}

async function deleteUserProfiles(userId: string) {
    const result = await prisma.browserProfile.deleteMany({ where: { userId } })
    return result.count
}

export const browserProfileRepository = {
    findOwnedSession,
    findProfile,
    upsertProfile,
    deleteProfile,
    deleteUserProfiles,
}
