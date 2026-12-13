import { prisma } from '@december/database'

import { escapeLike } from '../../shared/escape-like'

import type {
    FindSessionsForPullRequests,
    PullRequestSessionRow,
    SavePullRequestState,
} from './pullrequest.types'
import type { Prisma } from '@december/database'

/** a session of this user with its pull request fields; null when not theirs */
async function findPullRequestSession(
    sessionId: string,
    userId: string
): Promise<PullRequestSessionRow | null> {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: {
            id: true,
            userId: true,
            gitProvider: true,
            githubRepoOwner: true,
            githubRepoName: true,
            githubRepoId: true,
            prNumber: true,
            prState: true,
        },
    })
}

/** the GitHub token the user connected */
async function findUserGithubToken(userId: string) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { githubToken: true },
    })
    return user?.githubToken ?? null
}

/**
 * The GitHub sessions of these pull requests, matched like the pull request state sync:
 * by the repository id when the row saved one, else by owner and name (escaped, any case).
 */
async function findSessionsForPullRequests(data: FindSessionsForPullRequests) {
    const { repoId, repoOwner, repoName, numbers } = data
    const byName: Prisma.SessionWhereInput = {
        githubRepoOwner: { equals: escapeLike(repoOwner), mode: 'insensitive' },
        githubRepoName: { equals: escapeLike(repoName), mode: 'insensitive' },
    }
    return prisma.session.findMany({
        where: {
            gitProvider: 'GITHUB',
            prNumber: { in: numbers },
            ...(repoId
                ? { OR: [{ githubRepoId: repoId }, { githubRepoId: null, ...byName }] }
                : { githubRepoId: null, ...byName }),
        },
        select: { id: true, prNumber: true },
    })
}

/**
 * The pull request state after a merge, close or reopen from the tab. updatedAt is kept, so
 * the session does not jump to the top of the lists
 */
async function savePullRequestState(data: SavePullRequestState) {
    const { sessionId, state, mergedAt, closedAt } = data
    const now = new Date()
    const fields = {
        prState: state,
        prCheckedAt: now,
        prUpdatedAt: now,
        ...(mergedAt !== undefined ? { prMergedAt: mergedAt } : {}),
        ...(closedAt !== undefined ? { prClosedAt: closedAt } : {}),
    }
    for (let attempt = 0; attempt < 3; attempt++) {
        const row = await prisma.session.findUnique({
            where: { id: sessionId },
            select: { updatedAt: true },
        })
        if (!row) return
        // written only while updatedAt is still the one read: a message that came in
        // between keeps its newer updatedAt
        const { count } = await prisma.session.updateMany({
            where: { id: sessionId, updatedAt: row.updatedAt },
            data: { ...fields, updatedAt: row.updatedAt },
        })
        if (count > 0) return
    }
    // the session changed on every try: the state is saved still
    await prisma.session.updateMany({ where: { id: sessionId }, data: fields })
}

/** the GitHub login the user signed in with, for the role check of app-token calls */
async function findUserGithubLogin(userId: string) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { githubUsername: true },
    })
    return user?.githubUsername ?? null
}

export const pullRequestRepository = {
    findPullRequestSession,
    findUserGithubToken,
    findUserGithubLogin,
    findSessionsForPullRequests,
    savePullRequestState,
}
