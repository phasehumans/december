import { prisma } from '@december/database'

import { escapeLike } from '../../shared/escape-like'
import { sessionRepository } from '../session/session.repository'

import type {
    FindSessionsForPullRequests,
    HasSessionPullRequest,
    PullRequestSessionRow,
    PullRequestWebhookSession,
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

/** true when this pull request is one the session opened (a row of its pull requests) */
async function hasSessionPullRequest(data: HasSessionPullRequest) {
    const { sessionId, number } = data
    const row = await prisma.sessionPullRequest.findUnique({
        where: { sessionId_number: { sessionId, number } },
        select: { id: true },
    })
    return row !== null
}

/**
 * The GitHub sessions of these pull requests, matched like the pull request state sync:
 * by the repository id when the row saved one, else by owner and name (escaped, any case).
 * The newest pull request of a session (Session.prNumber) and its older ones (the
 * SessionPullRequest rows) both count; each session and number comes once
 */
async function findSessionsForPullRequests(
    data: FindSessionsForPullRequests
): Promise<PullRequestWebhookSession[]> {
    const { repoId, repoOwner, repoName, numbers } = data
    const byName: Prisma.SessionWhereInput = {
        githubRepoOwner: { equals: escapeLike(repoOwner), mode: 'insensitive' },
        githubRepoName: { equals: escapeLike(repoName), mode: 'insensitive' },
    }
    const [sessions, rows] = await Promise.all([
        prisma.session.findMany({
            where: {
                gitProvider: 'GITHUB',
                prNumber: { in: numbers },
                ...(repoId
                    ? { OR: [{ githubRepoId: repoId }, { githubRepoId: null, ...byName }] }
                    : { githubRepoId: null, ...byName }),
            },
            select: { id: true, prNumber: true },
        }),
        prisma.sessionPullRequest.findMany({
            where: {
                gitProvider: 'GITHUB',
                number: { in: numbers },
                ...(repoId
                    ? { OR: [{ repoId }, { repoId: null, session: byName }] }
                    : { repoId: null, session: byName }),
            },
            select: { sessionId: true, number: true },
        }),
    ])
    const found = new Map<string, PullRequestWebhookSession>()
    for (const session of sessions) {
        const number = session.prNumber as number
        found.set(`${session.id}:${number}`, { id: session.id, number })
    }
    for (const row of rows) {
        found.set(`${row.sessionId}:${row.number}`, { id: row.sessionId, number: row.number })
    }
    return [...found.values()]
}

/**
 * The pull request state after a merge, close or reopen from the tab: on its row, and on the
 * session when it is the newest pull request of the session. updatedAt of the session is
 * kept, so the session does not jump to the top of the lists
 */
async function savePullRequestState(data: SavePullRequestState) {
    const { sessionId, number, state, mergedAt, closedAt } = data
    const now = new Date()
    const { count: rowCount } = await prisma.sessionPullRequest.updateMany({
        where: { sessionId, number },
        data: {
            state,
            hostUpdatedAt: now,
            ...(mergedAt !== undefined ? { mergedAt } : {}),
            ...(closedAt !== undefined ? { closedAt } : {}),
        },
    })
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
            select: { updatedAt: true, prNumber: true },
        })
        // an older pull request of the session: only its row changes
        if (!row || row.prNumber !== number) return
        // written only while updatedAt is still the one read: a message that came in
        // between keeps its newer updatedAt
        const { count } = await prisma.session.updateMany({
            where: { id: sessionId, prNumber: number, updatedAt: row.updatedAt },
            data: { ...fields, updatedAt: row.updatedAt },
        })
        if (count > 0) {
            // a session saved before its rows were kept gets the row now
            if (rowCount === 0) await sessionRepository.saveNewestPullRequestRow(sessionId)
            return
        }
    }
    // the session changed on every try: the state is saved still
    await prisma.session.updateMany({ where: { id: sessionId, prNumber: number }, data: fields })
    if (rowCount === 0) await sessionRepository.saveNewestPullRequestRow(sessionId)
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
    hasSessionPullRequest,
    savePullRequestState,
}
