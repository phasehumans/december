import { Prisma, prisma } from '@december/database'
import { STALE_SANDBOX_START_MS } from '@december/shared'
import { toPullRequestRowFields } from '@december/shared/git'

import { AppError } from '../../shared/appError'
import { escapeLike } from '../../shared/escape-like'

import {
    PULL_REQUEST_SORT_FALLBACK,
    encodePullRequestCursor,
    searchedPullRequestNumber,
    splitRepoFilter,
    summarizeCheckSuites,
    toPullRequestChecks,
} from './session.utils'

import type {
    PullRequestChecksDetail,
    PullRequestChecksRow,
    PullRequestCursor,
    PullRequestFilters,
    RemovedPin,
    SessionFacetRepoRow,
    SessionFacetRows,
    SessionFilters,
} from './session.types'

/**
 * The sessions of one repository, for the repository filter of the sessions list and of
 * the pull requests list. `owner/name` matches that repository, a name alone matches it
 * under every owner. A row that knows its repository only by its link matches by the
 * end of the link.
 */
const repoFilterWhere = (repo: string): Prisma.SessionWhereInput => {
    const split = splitRepoFilter(repo)
    const owner = split.owner === null ? null : escapeLike(split.owner)
    const name = escapeLike(split.name)
    return {
        OR: owner
            ? [
                  {
                      githubRepoOwner: { equals: owner, mode: 'insensitive' },
                      githubRepoName: { equals: name, mode: 'insensitive' },
                  },
                  // an old row has only the link: the owner and name are its end
                  ...[`/${owner}/${name}`, `/${owner}/${name}.git`].map((end) => ({
                      githubRepoName: null,
                      repoUrl: { endsWith: end, mode: 'insensitive' as const },
                  })),
              ]
            : [
                  { githubRepoName: { equals: name, mode: 'insensitive' } },
                  { repoUrl: { endsWith: `/${name}`, mode: 'insensitive' } },
                  { repoUrl: { endsWith: `/${name}.git`, mode: 'insensitive' } },
              ],
    }
}

export async function findManySessions(userId: string, filters?: SessionFilters) {
    const where: Prisma.SessionWhereInput = {
        userId,
    }
    const and: Prisma.SessionWhereInput[] = []

    if (filters?.type) where.type = filters.type
    if (filters?.isArchived !== undefined) where.isArchived = filters.isArchived
    if (filters?.tags && filters.tags.length > 0) {
        where.tags = { hasEvery: filters.tags }
    }
    if (filters?.hasPr) where.prNumber = { not: null }
    if (filters?.needsAnswer) where.pendingQuestionAt = { not: null }
    if (filters?.vmStatus) {
        if (filters.vmStatus === 'running') {
            // the Running filter: the agent works, or only the computer is on
            and.push(sessionIsOnWhere())
        } else if (filters.vmStatus === 'active') {
            where.vmStatus = { in: ['PROVISIONING', 'RUNNING'] }
        } else {
            where.vmStatus = filters.vmStatus as any
        }
    }

    if (filters?.search && filters.search.trim().length > 0) {
        const searchTerms = escapeLike(filters.search.trim())
        const titleMatch: Prisma.SessionWhereInput = {
            title: { contains: searchTerms, mode: 'insensitive' },
        }
        and.push(
            filters.searchIn === 'title'
                ? titleMatch
                : {
                      OR: [
                          titleMatch,
                          {
                              messages: {
                                  some: {
                                      content: { contains: searchTerms, mode: 'insensitive' },
                                  },
                              },
                          },
                      ],
                  }
        )
    }

    if (filters?.titleAny && filters.titleAny.length > 0) {
        and.push({
            OR: filters.titleAny.map((word) => ({
                title: { contains: escapeLike(word), mode: 'insensitive' as const },
            })),
        })
    }
    if (filters?.repoName) and.push(repoFilterWhere(filters.repoName))
    if (filters?.updatedAfter) where.updatedAt = { gte: filters.updatedAfter }
    if (and.length > 0) where.AND = and

    const sort: Prisma.SessionOrderByWithRelationInput = {
        [filters?.sortBy ?? 'updatedAt']: filters?.sortOrder || 'desc',
    }
    // pinned rows first (newest pin first), then the asked sort; the id breaks ties, so
    // pages do not repeat or skip rows with the same time
    const orderBy: Prisma.SessionOrderByWithRelationInput[] = filters?.pinnedFirst
        ? [{ pinnedAt: { sort: 'desc', nulls: 'last' } }, sort, { id: 'desc' }]
        : [sort, { id: 'desc' }]

    const page = filters?.page || 1
    const limit = filters?.limit || 50
    const skip = (page - 1) * limit

    const [total, sessions] = await Promise.all([
        prisma.session.count({ where }),
        prisma.session.findMany({
            where,
            orderBy,
            skip,
            take: limit,
            include: {
                user: {
                    select: {
                        name: true,
                        email: true,
                        githubUsername: true,
                    },
                },
                // the row shows a short preview of the last message: its text, not its blocks
                messages: {
                    orderBy: { sequence: 'desc' },
                    take: 1,
                    select: { content: true },
                },
            },
        }),
    ])

    return {
        sessions,
        firstPrompts: await findFirstPrompts(
            sessions.filter((session) => !session.title?.trim()).map((session) => session.id)
        ),
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        },
    }
}

/** the first prompt of the user in each session, by session id: an untitled row's name */
async function findFirstPrompts(sessionIds: string[]): Promise<Record<string, string>> {
    if (sessionIds.length === 0) return {}
    const rows = await prisma.message.findMany({
        where: { sessionId: { in: sessionIds }, role: 'USER' },
        orderBy: [{ sessionId: 'asc' }, { sequence: 'asc' }],
        distinct: ['sessionId'],
        select: { sessionId: true, content: true },
    })
    return Object.fromEntries(rows.map((row) => [row.sessionId, row.content]))
}

export async function createSession(data: Prisma.SessionUncheckedCreateInput) {
    return prisma.session.create({ data })
}

/** the session row only: most callers check it exists or read a field, never the chat */
export async function findSessionById(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: {
            id: sessionId,
            userId,
        },
    })
}

/**
 * the session with its chat, oldest first. with `messageLimit`, only the newest that many
 * (and one more, so the caller can tell older ones exist)
 */
export async function findSessionWithMessages(
    sessionId: string,
    userId: string,
    messageLimit?: number
) {
    const session = await prisma.session.findFirst({
        where: {
            id: sessionId,
            userId,
        },
        include: {
            messages:
                messageLimit === undefined
                    ? { orderBy: { sequence: 'asc' } }
                    : { orderBy: { sequence: 'desc' }, take: messageLimit + 1 },
        },
    })
    if (session && messageLimit !== undefined) session.messages.reverse()
    return session
}

export async function updateSession(
    sessionId: string,
    userId: string,
    data: Prisma.SessionUpdateInput
) {
    const session = await prisma.session.findFirst({
        where: {
            id: sessionId,
            userId,
        },
    })
    if (!session) throw new AppError('Session not found', 404)

    return prisma.session.update({
        where: { id: sessionId },
        data,
    })
}

export async function findSessionOwner(sessionId: string) {
    return prisma.session.findUnique({
        where: { id: sessionId },
        select: {
            id: true,
            userId: true,
            // the notification names the session (#636)
            title: true,
            // delete stops a live sandbox first
            vmId: true,
            sandboxStatus: true,
        },
    })
}

/** the credits of a user, in cents. null when the user is gone */
export async function findUserCreditBalance(userId: string) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { creditBalance: true },
    })
    return user ? user.creditBalance : null
}

// every session of a user, with what is needed to stop its sandbox first (#636)
/** a batch of the sessions last changed before the date, the oldest first */
/**
 * what the daily sweep deletes: sessions archived before the date. a session whose pull
 * request is still open or draft stays (a new mention on it goes on in the session), and
 * so does a pinned one or one whose computer runs
 */
const expiredArchiveWhere = (before: Date): Prisma.SessionWhereInput => ({
    isArchived: true,
    archivedAt: { lt: before },
    pinnedAt: null,
    vmStatus: { notIn: ['PROVISIONING', 'RUNNING'] },
    // the empty values are written out: NOT IN alone would leave out the null rows
    AND: [
        { OR: [{ prState: null }, { prState: { notIn: ['open', 'draft'] } }] },
        { OR: [{ sandboxStatus: null }, { sandboxStatus: { notIn: ['RUNNING', 'STARTING'] } }] },
    ],
})

export async function findSessionsArchivedBefore(before: Date, take: number) {
    return prisma.session.findMany({
        where: expiredArchiveWhere(before),
        select: { id: true, vmId: true, sandboxStatus: true },
        orderBy: { archivedAt: 'asc' },
        take,
    })
}

/** which of these computer ids belong to a session today */
export async function findOwnedVmIds(vmIds: string[]) {
    if (vmIds.length === 0) return []
    const rows = await prisma.session.findMany({
        where: { vmId: { in: vmIds } },
        select: { vmId: true },
    })
    return rows.flatMap((row) => (row.vmId ? [row.vmId] : []))
}

/**
 * Sessions whose paused computer had no activity since the date: their computer is deleted.
 * A row without a sandbox status is from before that column. A session whose agent works
 * is never one of them
 */
export async function findSessionsWithIdleComputer(before: Date, take: number) {
    return prisma.session.findMany({
        where: {
            vmId: { not: null },
            OR: [{ sandboxStatus: 'PAUSED' }, { sandboxStatus: null }],
            vmStatus: { notIn: [...ACTIVE_VM_STATUSES] },
            AND: [
                {
                    OR: [
                        { vmLastActivityAt: { lt: before } },
                        { vmLastActivityAt: null, updatedAt: { lt: before } },
                    ],
                },
            ],
        },
        select: { id: true, vmId: true, sandboxStatus: true, vmStatus: true },
        orderBy: { updatedAt: 'asc' },
        take,
    })
}

/** these sessions, when they are still not changed since the date (a new message keeps one) */
/** deletes the given sessions if the sweep rule still holds (an unarchive in between keeps one) */
export async function deleteSessionsArchivedBefore(data: { sessionIds: string[]; before: Date }) {
    const { sessionIds, before } = data
    await keepUsageNames(sessionIds)
    return prisma.session.deleteMany({
        where: { id: { in: sessionIds }, ...expiredArchiveWhere(before) },
    })
}

export async function findSessionsForDeleteAll(userId: string) {
    return prisma.session.findMany({
        where: { userId },
        select: { id: true, vmId: true, sandboxStatus: true },
    })
}

export async function deleteSessionsByIds(data: { userId: string; sessionIds: string[] }) {
    const { userId, sessionIds } = data
    await keepUsageNames(sessionIds)
    return prisma.session.deleteMany({
        where: { userId, id: { in: sessionIds } },
    })
}

/**
 * U3: before sessions go, their usage rows keep the session's id and name in metadata, so
 * the Usage page still shows one named row for each (the sessionId column is cleared)
 */
async function keepUsageNames(sessionIds: string[]) {
    if (sessionIds.length === 0) return
    await prisma.$executeRaw`
        UPDATE "UsageEvent" u
        SET metadata = COALESCE(u.metadata, '{}'::jsonb)
            || jsonb_build_object('deletedSessionId', s."id", 'sessionTitle', s."title")
        FROM "Session" s
        WHERE u."sessionId" = s."id" AND s."id" = ANY(${sessionIds})`
}

export async function deleteSession(sessionId: string) {
    await keepUsageNames([sessionId])
    return prisma.session.delete({
        where: { id: sessionId },
    })
}

export async function findMessagesBySessionId(data: {
    sessionId: string
    beforeSequence?: number
    limit?: number
}) {
    const { sessionId, beforeSequence, limit = 50 } = data
    const where: Prisma.MessageWhereInput = {
        sessionId,
        ...(beforeSequence !== undefined ? { sequence: { lt: beforeSequence } } : {}),
    }

    const messages = await prisma.message.findMany({
        where,
        orderBy: { sequence: 'desc' },
        take: limit,
    })

    return messages.reverse()
}

/** saves that the agent waits for an answer; returns the owner, or null when nothing changed */
export async function setPendingQuestion(sessionId: string) {
    const result = await prisma.session.updateMany({
        where: { id: sessionId, pendingQuestionAt: null },
        data: { pendingQuestionAt: new Date() },
    })
    if (result.count === 0) return null
    return findSessionOwner(sessionId)
}

/**
 * clears the waiting state of a session of this user; returns true when it changed. a
 * session that asks about a spend limit keeps waiting: only takeLimitQuestion ends that
 */
export async function clearPendingQuestion(sessionId: string, userId: string) {
    const result = await prisma.session.updateMany({
        where: { id: sessionId, userId, pendingQuestionAt: { not: null }, limitQuestionKind: null },
        data: { pendingQuestionAt: null },
    })
    return result.count > 0
}

/** the open spend limit question of a session of this user (#638) */
export async function findLimitQuestion(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: {
            id: true,
            limitQuestionKind: true,
            limitQuestionCents: true,
            limitHeldRun: true,
        },
    })
}

/**
 * saves the spend limit question and marks the session as waiting. true for the first
 * caller only, so one server node asks and notifies
 */
export async function setLimitQuestion(data: {
    sessionId: string
    kind: 'session' | 'day'
    limitCents: number
}) {
    const { sessionId, kind, limitCents } = data
    const result = await prisma.session.updateMany({
        where: { id: sessionId, limitQuestionKind: null },
        data: {
            limitQuestionKind: kind,
            limitQuestionCents: limitCents,
            pendingQuestionAt: new Date(),
        },
    })
    return result.count > 0
}

/**
 * ends the spend limit question (an answer, a stop, a new prompt). true for the first
 * caller only, so an answer that arrives twice continues the run once
 */
export async function takeLimitQuestion(sessionId: string, userId: string) {
    const result = await prisma.session.updateMany({
        where: { id: sessionId, userId, limitQuestionKind: { not: null } },
        data: {
            limitQuestionKind: null,
            limitQuestionCents: null,
            limitHeldRun: Prisma.DbNull,
            pendingQuestionAt: null,
        },
    })
    return result.count > 0
}

/**
 * puts back a spend limit question that takeLimitQuestion ended, with its held run: the
 * "Continue" could not queue the run. only a session with no open question changes
 */
export async function restoreLimitQuestion(data: {
    sessionId: string
    kind: 'session' | 'day'
    limitCents: number | null
    heldRun: Record<string, unknown> | null
}) {
    const { sessionId, kind, limitCents, heldRun } = data
    const result = await prisma.session.updateMany({
        where: { id: sessionId, limitQuestionKind: null },
        data: {
            limitQuestionKind: kind,
            limitQuestionCents: limitCents,
            limitHeldRun: heldRun ? (heldRun as Prisma.InputJsonValue) : Prisma.DbNull,
            pendingQuestionAt: new Date(),
        },
    })
    return result.count > 0
}

/**
 * clears a held run that no question asks about: nothing would ever continue it, and it
 * must not start with the answer to a later question
 */
export async function clearStaleHeldRun(sessionId: string) {
    const result = await prisma.session.updateMany({
        where: { id: sessionId, limitQuestionKind: null, limitHeldRun: { not: Prisma.DbNull } },
        data: { limitHeldRun: Prisma.DbNull },
    })
    return result.count > 0
}

// the agent of the session starts or works
const ACTIVE_VM_STATUSES = ['PROVISIONING', 'RUNNING'] as const

// the computer of the session runs, or started a short while ago. an older start is left
// over from a crashed worker
const computerIsOnConditions = (now: Date = new Date()): Prisma.SessionWhereInput[] => [
    { sandboxStatus: 'RUNNING' },
    {
        sandboxStatus: 'STARTING',
        updatedAt: { gt: new Date(now.getTime() - STALE_SANDBOX_START_MS) },
    },
]

// "Running" in the list and its count: the agent works, or only the computer is on
const sessionIsOnWhere = (): Prisma.SessionWhereInput => ({
    OR: [{ vmStatus: { in: [...ACTIVE_VM_STATUSES] } }, ...computerIsOnConditions()],
})

// what "Archive merged" archives, and what its count counts: keep the two in step
const mergedIdleWhere = (userId: string): Prisma.SessionWhereInput => ({
    userId,
    isArchived: false,
    prState: 'merged',
    vmStatus: { notIn: [...ACTIVE_VM_STATUSES] },
})

/** archives every merged, not running session of the user; returns their ids and the
 * pins that the archive removed, for the undo */
export async function archiveMergedSessions(userId: string) {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.session.findMany({
            where: mergedIdleWhere(userId),
            select: { id: true, pinnedAt: true },
        })
        const sessionIds = rows.map((row) => row.id)
        const pins: RemovedPin[] = rows.flatMap((row) =>
            row.pinnedAt ? [{ sessionId: row.id, pinnedAt: row.pinnedAt }] : []
        )
        if (sessionIds.length > 0) {
            // raw SQL, because updateMany sets updatedAt and the list order would change.
            // archive drops the pin
            await tx.$executeRaw`UPDATE "Session" SET "isArchived" = true, "archivedAt" = NOW(), "pinnedAt" = NULL WHERE "userId" = ${userId} AND "id" = ANY(${sessionIds})`
        }
        return { sessionIds, pins }
    })
}

/**
 * unarchives the given sessions of the user and puts back the given pins of those
 * sessions, while the user has fewer than `pinLimit` pins. returns the ids that changed
 */
export async function unarchiveSessions(
    userId: string,
    sessionIds: string[],
    pins: RemovedPin[],
    pinLimit: number
) {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.session.findMany({
            where: { id: { in: sessionIds }, userId, isArchived: true },
            select: { id: true },
        })
        const changed = rows.map((row) => row.id)
        if (changed.length === 0) return changed

        // raw SQL keeps updatedAt, so undo puts the sessions back where they were.
        // unarchivedAt: "archive after" counts from here, so the daily archive does not
        // take the sessions back
        await tx.$executeRaw`UPDATE "Session" SET "isArchived" = false, "archivedAt" = NULL, "unarchivedAt" = NOW() WHERE "userId" = ${userId} AND "id" = ANY(${changed})`

        const restore = pins.filter((pin) => changed.includes(pin.sessionId))
        if (restore.length > 0) {
            // the same lock as a pin, so the limit holds
            await tx.$executeRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`
            const pinned = await tx.session.count({ where: { userId, pinnedAt: { not: null } } })
            const room = Math.max(0, pinLimit - pinned)
            for (const pin of restore.slice(0, room)) {
                await tx.$executeRaw`UPDATE "Session" SET "pinnedAt" = ${pin.pinnedAt} WHERE "userId" = ${userId} AND "id" = ${pin.sessionId}`
            }
        }
        return changed
    })
}

// a state that was never saved reads as open
const OPEN_PULL_REQUEST: Prisma.SessionWhereInput = {
    OR: [{ prState: null }, { prState: { in: ['open', 'draft'] } }],
}

/**
 * the rows of the Pull requests page. the list and its Open count use this one rule, so
 * the count is never different from the rows. `isArchived` not given: an open or draft
 * pull request of an archived session is left out. a merged or closed one stays, because
 * a merge archives its session ("archive on merge", #637)
 */
const pullRequestRowsWhere = (userId: string, isArchived?: boolean): Prisma.SessionWhereInput => ({
    userId,
    prNumber: { not: null },
    type: { not: 'SEARCH' },
    ...(isArchived === undefined
        ? { OR: [{ isArchived: false }, { NOT: OPEN_PULL_REQUEST }] }
        : { isArchived }),
})

/**
 * pullRequestRowsWhere (isArchived not given) in SQL, for the facets: the filter menu of
 * the Pull requests page lists only repositories and tags that can show a row
 */
const PULL_REQUEST_ROWS_SQL = Prisma.sql`(
    "prNumber" IS NOT NULL
    AND "type" <> 'SEARCH'
    AND ("isArchived" = false OR ("prState" IS NOT NULL AND "prState" NOT IN ('open', 'draft')))
)`

/** counts for the list switches and menus; archived sessions left out */
export async function countSessions(userId: string) {
    const active = { userId, isArchived: false }
    const [running, needsAnswer, needsYou, openPullRequests, merged] = await Promise.all([
        prisma.session.count({
            where: { ...active, ...sessionIsOnWhere() },
        }),
        prisma.session.count({ where: { ...active, pendingQuestionAt: { not: null } } }),
        // the Home Recent count: running or waiting for an answer, each session once
        prisma.session.count({
            where: {
                ...active,
                OR: [
                    { vmStatus: { in: [...ACTIVE_VM_STATUSES] } },
                    { pendingQuestionAt: { not: null } },
                ],
            },
        }),
        prisma.session.count({
            where: { AND: [pullRequestRowsWhere(userId), OPEN_PULL_REQUEST] },
        }),
        prisma.session.count({ where: mergedIdleWhere(userId) }),
    ])
    return { running, needsAnswer, needsYou, openPullRequests, merged }
}

/**
 * every repository spelling and every tag on the user's sessions that are not deleted,
 * archived ones included (#641). the database makes the lists short, so a user with many
 * sessions does not load them all. hasPr keeps only the sessions that are rows of the Pull
 * requests page, so each choice in its filter menu can show a row
 */
export async function findSessionFacets(userId: string, hasPr: boolean): Promise<SessionFacetRows> {
    const [repos, tags] = await Promise.all([
        prisma.$queryRaw<SessionFacetRepoRow[]>`
            SELECT "githubRepoOwner", "githubRepoName",
                CASE WHEN "githubRepoName" IS NULL THEN "repoUrl" END AS "repoUrl",
                COUNT(*)::int AS "sessions"
            FROM "Session"
            WHERE "userId" = ${userId}
                AND (${hasPr}::boolean = false OR ${PULL_REQUEST_ROWS_SQL})
                AND ("githubRepoName" IS NOT NULL OR "repoUrl" IS NOT NULL)
            GROUP BY 1, 2, 3`,
        prisma.$queryRaw<{ tag: string }[]>`
            SELECT DISTINCT unnest("tags") AS "tag"
            FROM "Session"
            WHERE "userId" = ${userId}
                AND (${hasPr}::boolean = false OR ${PULL_REQUEST_ROWS_SQL})`,
    ])
    return { repos, tags: tags.map((row) => row.tag) }
}

/**
 * pins the session when the user has fewer than `limit` pins. the user row is locked
 * first, so two pins at the same time cannot both pass the limit. returns null when full
 */
export async function pinSessionWithinLimit(sessionId: string, userId: string, limit: number) {
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`
        const pinned = await tx.session.count({ where: { userId, pinnedAt: { not: null } } })
        if (pinned >= limit) return null
        const session = await tx.session.findFirst({ where: { id: sessionId, userId } })
        if (!session) return null
        // the same updatedAt, so the session keeps its place in "Last updated"
        return tx.session.update({
            where: { id: sessionId },
            data: { pinnedAt: new Date(), updatedAt: session.updatedAt },
        })
    })
}

/** distinct repo names across the user's sessions, for AI search filters */
export async function findUserRepoNames(userId: string) {
    const rows = await prisma.session.findMany({
        where: { userId, githubRepoName: { not: null } },
        select: { githubRepoName: true },
        distinct: ['githubRepoName'],
        take: 50,
    })
    return rows.map((row) => row.githubRepoName).filter((name): name is string => Boolean(name))
}

/**
 * Sessions whose agent is working (vmStatus). An idle sandbox left running after a turn
 * (sandboxStatus) does not count: the worker pauses those past the limit per user (#624).
 */
export async function countWorkingSessions(userId: string) {
    return prisma.session.count({
        where: { userId, vmStatus: { in: ['PROVISIONING', 'RUNNING'] } },
    })
}

export async function touchSandboxActivity(sessionId: string) {
    await prisma.session
        .updateMany({
            where: { id: sessionId, sandboxStatus: 'RUNNING' },
            data: { vmLastActivityAt: new Date() },
        })
        .catch((err: any) => {
            // a missed touch only starts the idle window a little earlier
            console.warn('[session] preview activity touch failed:', err?.message || err)
        })
}

/**
 * The run state of a session that the lists show (R2): its owner, the agent status and
 * whether it waits for an answer. Null for a session that is gone.
 */
export async function findSessionRunStatus(sessionId: string) {
    return prisma.session.findUnique({
        where: { id: sessionId },
        select: {
            id: true,
            userId: true,
            vmStatus: true,
            sandboxStatus: true,
            pendingQuestionAt: true,
            // the checks of its pull request travel with the run state (#672)
            prNumber: true,
            prChecks: true,
            prChecksDetail: true,
        },
    })
}

/**
 * The server took a prompt for this session (R3): it shows as starting from now on, not
 * from when the worker picks the job. Returns the status before, for the undo of a run that
 * is refused before it starts, and the owner. Null for a session that is gone.
 */
export async function markRunAccepted(sessionId: string) {
    const before = await prisma.session.findUnique({
        where: { id: sessionId },
        select: { userId: true, vmStatus: true },
    })
    if (!before) return null
    // raw SQL, because update sets updatedAt and the list order would change
    await prisma.$executeRaw`UPDATE "Session" SET "vmStatus" = 'PROVISIONING' WHERE "id" = ${sessionId} AND "vmStatus" <> 'RUNNING'`
    return before
}

/**
 * A run that the server marked as starting was refused before the worker got it: the
 * status goes back. A run that started since keeps its status.
 */
export async function undoRunAccepted(data: { sessionId: string; vmStatus: string | null }) {
    const { sessionId, vmStatus } = data
    const result = await prisma.session.updateMany({
        where: { id: sessionId, vmStatus: 'PROVISIONING' },
        // a run that failed before keeps showing it; anything else was idle
        data: { vmStatus: vmStatus === 'FAILED' ? 'FAILED' : 'STOPPED' },
    })
    return result.count > 0
}

/** the agent run and the sandbox of a session of this user, for a stop (#637) */
export async function findSessionRunState(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, vmId: true, vmStatus: true, sandboxStatus: true },
    })
}

/**
 * Ends a run that only the saved status still shows: no run is queued or active, so no
 * worker clears it (a worker that crashed). A run that started since keeps its status
 */
export async function markLeftoverRunStopped(sessionId: string, userId: string) {
    const result = await prisma.session.updateMany({
        where: { id: sessionId, userId, vmStatus: { in: ['PROVISIONING', 'RUNNING'] } },
        data: { vmStatus: 'STOPPED' },
    })
    return result.count > 0
}

/**
 * The sessions of this user whose sandbox starts or runs, newest first (#637). A start
 * that has gone on for too long is left over from a crashed worker: the worker does not
 * count it as running, so the list does not show it either.
 */
export async function findRunningSandboxes(userId: string, now: Date = new Date()) {
    return prisma.session.findMany({
        where: {
            userId,
            OR: computerIsOnConditions(now),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        // far over the 3 running computers a user can have (#668)
        take: 100,
        select: {
            id: true,
            title: true,
            githubRepoOwner: true,
            githubRepoName: true,
            createdAt: true,
            sandboxStartedAt: true,
            sandboxStatus: true,
            // when it stops: the worker pauses it after the user's idle time with no activity
            vmStatus: true,
            vmLastActivityAt: true,
            updatedAt: true,
            user: { select: { idleStopMinutes: true } },
        },
    })
}

/** the cost of each session on december credits, in cents. own-key runs are not counted */
export async function sumCreditCostBySession(sessionIds: string[]) {
    if (sessionIds.length === 0) return new Map<string, number>()
    const rows = await prisma.usageEvent.groupBy({
        by: ['sessionId'],
        where: { sessionId: { in: sessionIds }, billingSource: 'CREDITS' },
        _sum: { costInCents: true },
    })
    return new Map(rows.map((row) => [row.sessionId, row._sum.costInCents ?? 0]))
}

const PULL_REQUEST_SELECT = {
    id: true,
    title: true,
    tags: true,
    type: true,
    gitProvider: true,
    githubRepoOwner: true,
    githubRepoName: true,
    repoUrl: true,
    githubRepoUrl: true,
    branch: true,
    prNumber: true,
    prState: true,
    prTitle: true,
    prUrl: true,
    prBranch: true,
    prAdditions: true,
    prDeletions: true,
    prOpenedAt: true,
    prMergedAt: true,
    prClosedAt: true,
    prUpdatedAt: true,
    // the Pull requests page rows show Running and offer Stop, Archive or Unarchive
    vmStatus: true,
    // Stop session also shows while only the sandbox (Computer) is up
    sandboxStatus: true,
    // Needs answer wins over Running on the row (R1)
    pendingQuestionAt: true,
    isArchived: true,
    archivedAt: true,
    // an archive takes the pin off: the undo of the page puts this one back
    pinnedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.SessionSelect

/** the pull requests december opened for this user, one row per session (#632) */
export async function findPullRequests(userId: string, filters: PullRequestFilters) {
    const page = filters.page ?? 1
    const limit = filters.limit ?? 50
    const and: Prisma.SessionWhereInput[] = [pullRequestRowsWhere(userId, filters.isArchived)]

    if (filters.states && filters.states.length > 0) {
        const states = new Set(filters.states)
        // a state that was never saved reads as open
        and.push({
            OR: [
                { prState: { in: [...states] } },
                ...(states.has('open') ? [{ prState: null }] : []),
            ],
        })
    }
    if (filters.repo) and.push(repoFilterWhere(filters.repo))
    if (filters.tag) and.push({ tags: { has: filters.tag } })
    if (filters.search && filters.search.trim()) {
        const needle = filters.search.trim().replace(/^#/, '')
        // a number past the Int column cannot be a pull request number: only the text matches
        const asNumber = searchedPullRequestNumber(needle)
        const pattern = escapeLike(needle)
        // "owner/name" as the row's title tip shows it: the end of the owner and the start
        // of the name, so "humans/dec" finds phasehumans/december
        const slash = needle.indexOf('/')
        const ownerPart = slash > 0 ? needle.slice(0, slash) : ''
        const namePart = slash > 0 ? needle.slice(slash + 1) : ''
        const fullName: Prisma.SessionWhereInput[] =
            ownerPart && namePart && !namePart.includes('/')
                ? [
                      {
                          githubRepoOwner: { endsWith: escapeLike(ownerPart), mode: 'insensitive' },
                          githubRepoName: { startsWith: escapeLike(namePart), mode: 'insensitive' },
                      },
                  ]
                : []
        and.push({
            OR: [
                { title: { contains: pattern, mode: 'insensitive' } },
                { prTitle: { contains: pattern, mode: 'insensitive' } },
                { prBranch: { contains: pattern, mode: 'insensitive' } },
                { githubRepoName: { contains: pattern, mode: 'insensitive' } },
                // a number ("#42") asks for a pull request, not an owner whose name has
                // those digits in it
                ...(asNumber === null
                    ? [{ githubRepoOwner: { contains: pattern, mode: 'insensitive' as const } }]
                    : []),
                ...fullName,
                ...(asNumber !== null ? [{ prNumber: asNumber }] : []),
            ],
        })
    }

    const where: Prisma.SessionWhereInput = { AND: and }
    const sortBy = filters.sortBy ?? 'updatedAt'
    const sortOrder = filters.sortOrder ?? 'desc'
    // a row with no opened date (or no host date) sorts after the dated rows, by the
    // session date. the id breaks ties, so pages do not repeat or skip rows with the same time
    const fallback = PULL_REQUEST_SORT_FALLBACK[sortBy]
    const orderBy: Prisma.SessionOrderByWithRelationInput[] = fallback
        ? [
              { [sortBy]: { sort: sortOrder, nulls: 'last' } },
              { [fallback]: sortOrder },
              { id: 'desc' },
          ]
        : [{ [sortBy]: sortOrder }, { id: 'desc' }]

    // a cursor: the rows after the last row of the page before. else the page by number
    const pageWhere: Prisma.SessionWhereInput = filters.cursor
        ? { AND: [where, afterPullRequestCursor(filters.cursor)] }
        : where
    const [found, total] = await Promise.all([
        prisma.session.findMany({
            where: pageWhere,
            orderBy,
            ...(filters.cursor ? {} : { skip: (page - 1) * limit }),
            // one more row than the page: it says whether a next page exists
            take: limit + 1,
            select: PULL_REQUEST_SELECT,
        }),
        prisma.session.count({ where }),
    ])
    const rows = found.slice(0, limit)
    const last = rows.at(-1)
    const nextCursor =
        found.length > limit && last
            ? encodePullRequestCursor({
                  sortBy,
                  sortOrder,
                  value: dateOrNull(last[sortBy]),
                  fallback: fallback ? dateOrNull(last[fallback]) : null,
                  id: last.id,
              })
            : null

    return {
        rows,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            nextCursor,
        },
    }
}

const dateOrNull = (value: Date | null | undefined): string | null =>
    value ? value.toISOString() : null

/**
 * the rows that come after the cursor in the sort of findPullRequests: [sort column (empty
 * last), fallback column, id desc]
 */
const afterPullRequestCursor = (cursor: PullRequestCursor): Prisma.SessionWhereInput => {
    const { sortBy, sortOrder, value, fallback, id } = cursor
    const after = sortOrder === 'desc' ? 'lt' : 'gt'
    const afterId: Prisma.SessionWhereInput = { id: { lt: id } }
    const fallbackColumn = PULL_REQUEST_SORT_FALLBACK[sortBy]

    // the order inside rows with the same sort value: the fallback column, then the id
    const afterInTie = (): Prisma.SessionWhereInput =>
        fallbackColumn && fallback
            ? {
                  OR: [
                      { [fallbackColumn]: { [after]: new Date(fallback) } },
                      { AND: [{ [fallbackColumn]: new Date(fallback) }, afterId] },
                  ],
              }
            : afterId

    // the cursor row has no value: only rows with no value come after it
    if (value === null) return { AND: [{ [sortBy]: null }, afterInTie()] }
    const at = new Date(value)
    return {
        OR: [
            { [sortBy]: { [after]: at } },
            { AND: [{ [sortBy]: at }, afterInTie()] },
            // rows with no value sort last
            ...(fallbackColumn ? [{ [sortBy]: null }] : []),
        ],
    }
}

/** the open and draft pull requests of the user, as the Open count of the list counts them */
export async function countOpenPullRequests(userId: string) {
    return prisma.session.count({
        where: { AND: [pullRequestRowsWhere(userId), OPEN_PULL_REQUEST] },
    })
}

/** open or draft pull requests of this user that were not read from the host lately */
export async function findStalePullRequests(userId: string, checkedBefore: Date, take: number) {
    return prisma.session.findMany({
        where: {
            userId,
            prNumber: { not: null },
            githubRepoOwner: { not: null },
            githubRepoName: { not: null },
            OR: [{ prState: null }, { prState: { in: ['open', 'draft'] } }],
            AND: [{ OR: [{ prCheckedAt: null }, { prCheckedAt: { lt: checkedBefore } }] }],
        },
        orderBy: { updatedAt: 'desc' },
        take,
        select: {
            id: true,
            gitProvider: true,
            githubRepoOwner: true,
            githubRepoName: true,
            prNumber: true,
        },
    })
}

/**
 * The pull request as the host reports it now; only the given fields change. The session
 * keeps its updatedAt, so a state check does not move it up the sessions list.
 */
export async function updatePullRequestFields(
    where: Prisma.SessionWhereInput,
    data: Prisma.SessionUpdateManyMutationInput
) {
    const sessions = await prisma.session.findMany({
        where,
        select: { id: true, userId: true, updatedAt: true, prState: true },
    })
    const written = await Promise.all(
        sessions.map(async (session) => {
            let current: { updatedAt: Date; prState: string | null } = session
            for (let attempt = 0; attempt < PR_WRITE_ATTEMPTS; attempt++) {
                // written only while updatedAt is still the one read: a message that came
                // in between keeps its newer updatedAt, and the write is tried again
                const { count } = await prisma.session.updateMany({
                    where: { id: session.id, updatedAt: current.updatedAt },
                    data: { ...data, updatedAt: current.updatedAt },
                })
                if (count > 0) {
                    return {
                        id: session.id,
                        userId: session.userId,
                        previousState: current.prState,
                    }
                }
                const fresh = await prisma.session.findUnique({
                    where: { id: session.id },
                    select: { updatedAt: true, prState: true },
                })
                // deleted in between: nothing to write
                if (!fresh) return null
                current = fresh
            }
            // the session changed on every try: the state is saved still, with the newest
            // updatedAt read (the pull request state is not lost for a busy session)
            const { count } = await prisma.session.updateMany({
                where: { id: session.id },
                data: { ...data, updatedAt: current.updatedAt },
            })
            return count > 0
                ? { id: session.id, userId: session.userId, previousState: current.prState }
                : null
        })
    )
    // previousState: the state before this write, so the caller sees a change to merged
    return written.filter((row): row is NonNullable<typeof row> => row !== null)
}

/** tries of one pull request write when the session changes at the same moment */
const PR_WRITE_ATTEMPTS = 3

/**
 * Changes the saved checks of the pull request of these sessions (#672). `change` gets the
 * saved columns and returns the new detail, or null for no change. The row is locked from
 * the read to the write: two webhooks at the same moment (two check suites of one push)
 * do not lose the suite of the other. The session keeps its updatedAt, so a check does not
 * move it up the lists. Returns the sessions whose state in the lists changed.
 */
export async function updatePullRequestChecks(
    where: Prisma.SessionWhereInput,
    change: (row: PullRequestChecksRow) => PullRequestChecksDetail | null
) {
    const sessions = await prisma.session.findMany({
        where,
        select: { id: true, userId: true },
    })
    const changed = await Promise.all(
        sessions.map((session) =>
            prisma.$transaction(async (tx) => {
                const [row] = await tx.$queryRaw<
                    PullRequestChecksRow[]
                >`SELECT "prNumber", "prChecks", "prChecksDetail" FROM "Session" WHERE "id" = ${session.id} FOR UPDATE`
                // deleted in between: nothing to write
                if (!row) return null
                const detail = change(row)
                if (!detail) return null
                const prChecks = summarizeCheckSuites(detail.suites)
                await tx.$executeRaw`UPDATE "Session" SET "prChecks" = ${prChecks}, "prChecksDetail" = ${JSON.stringify(detail)}::jsonb WHERE "id" = ${session.id}`
                return toPullRequestChecks(row) === prChecks ? null : session
            })
        )
    )
    return changed.filter((session): session is NonNullable<typeof session> => session !== null)
}

/**
 * A session is archived when its pull request merges (#637): archives the given sessions,
 * but not a session that works right now, like "Archive merged". returns the archived ids
 */
export async function archiveSessionsOnMerge(sessionIds: string[]) {
    if (sessionIds.length === 0) return []
    return prisma.$transaction(async (tx) => {
        const rows = await tx.session.findMany({
            where: {
                id: { in: sessionIds },
                isArchived: false,
                vmStatus: { notIn: [...ACTIVE_VM_STATUSES] },
            },
            select: { id: true },
        })
        const ids = rows.map((row) => row.id)
        if (ids.length > 0) {
            // raw SQL keeps updatedAt, so the list order does not change. archive drops the pin
            await tx.$executeRaw`UPDATE "Session" SET "isArchived" = true, "archivedAt" = NOW(), "pinnedAt" = NULL WHERE "id" = ANY(${ids})`
        }
        return ids
    })
}

/**
 * the sequence of the user message for this prompt; reuses an unanswered same prompt.
 * `blocks` holds a review from the Changes tab, for the chat's card, and what "Try again"
 * sends again
 */
export async function saveUserPrompt(
    sessionId: string,
    prompt: string,
    blocks?: Prisma.InputJsonValue[]
) {
    return prisma.$transaction(async (tx) => {
        // the session row is locked, so two prompts at once get the next numbers in turn
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { id: true, sequence: true, role: true, content: true },
        })
        if (last && last.role === 'USER' && last.content === prompt) {
            // the first prompt of a new session was saved with its text only
            if (blocks) await tx.message.update({ where: { id: last.id }, data: { blocks } })
            return last.sequence
        }
        const sequence = (last?.sequence ?? 0) + 1
        await tx.message.create({
            data: {
                sessionId,
                role: 'USER',
                content: prompt,
                sequence,
                ...(blocks ? { blocks } : {}),
            },
        })
        return sequence
    })
}

/**
 * names a session that still has the title it was made with (no prompt, no repo) from its
 * first prompt, as a PROMPT title the worker then shortens. true when it was named
 */
export async function setPromptTitle(sessionId: string, title: string, untitled: string) {
    const { count } = await prisma.session.updateMany({
        where: { id: sessionId, title: untitled, titleSource: null },
        data: { title, titleSource: 'PROMPT' },
    })
    return count > 0
}

/**
 * adds a message after the last one and returns its sequence. the session row is locked
 * first, so two requests at once cannot take the same sequence (a unique key)
 */
export async function appendMessage(data: {
    sessionId: string
    role: 'USER' | 'ASSISTANT'
    content: string
}) {
    const { sessionId, role, content } = data
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        const sequence = (last?.sequence ?? 0) + 1
        await tx.message.create({ data: { sessionId, role, content, sequence } })
        return sequence
    })
}

/** true when the project is a project of this user */
export async function isProjectOfUser(projectId: string, userId: string) {
    const project = await prisma.project.findFirst({
        where: { id: projectId, userId },
        select: { id: true },
    })
    return project !== null
}

/** the saved web preferences of a user (#636), for `messageWhileWorking` (#637) */
export async function findUserPreferences(userId: string) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { preferences: true },
    })
    return user?.preferences ?? null
}

/** the user's saved default for a new session: plan first */
export async function findUserRunDefaults(userId: string) {
    return prisma.user.findUnique({
        where: { id: userId },
        select: {
            defaultPlanFirst: true,
        },
    })
}

/**
 * The sessions of this user that a prompt mentions, never the session it is sent to. Each
 * comes with its first prompt, its last replies and its latest /compact summary.
 */
export async function findMentionedSessions(
    ids: string[],
    userId: string,
    excludeId: string,
    recentReplies = 1
) {
    const sessions = await prisma.session.findMany({
        where: { id: { in: ids, not: excludeId }, userId },
        select: {
            id: true,
            title: true,
            githubRepoOwner: true,
            githubRepoName: true,
            repoUrl: true,
            branch: true,
            prUrl: true,
            messages: {
                where: { role: 'USER' },
                orderBy: { sequence: 'asc' },
                take: 1,
                select: { content: true },
            },
        },
    })
    return Promise.all(
        sessions.map(async (session) => {
            const [replies, summary] = await Promise.all([
                // the last replies, newest first; a /compact summary is not a reply
                prisma.message.findMany({
                    where: {
                        sessionId: session.id,
                        role: 'ASSISTANT',
                        // a NOT alone would leave out the rows with no status (sql null)
                        OR: [{ status: null }, { status: { not: 'summary' } }],
                    },
                    orderBy: { sequence: 'desc' },
                    take: recentReplies,
                    select: { content: true },
                }),
                prisma.message.findFirst({
                    where: { sessionId: session.id, role: 'ASSISTANT', status: 'summary' },
                    orderBy: { sequence: 'desc' },
                    select: { content: true },
                }),
            ])
            return {
                ...session,
                lastReply: replies[0]?.content ?? null,
                recentReplies: replies.map((reply) => reply.content).reverse(),
                summary: summary?.content ?? null,
            }
        })
    )
}

/** the saved config of a session of this user; null when the session is not theirs */
export async function findSessionRunConfig(sessionId: string, userId: string) {
    const session = await prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, settings: { select: { config: true } } },
    })
    if (!session) return null
    return { config: session.settings?.config ?? null }
}

/** merges the run config into the session's settings, keeping any other saved keys */
export async function saveSessionRunConfig(
    sessionId: string,
    config: Prisma.InputJsonObject,
    previous: unknown
) {
    const base =
        previous && typeof previous === 'object' && !Array.isArray(previous)
            ? (previous as Prisma.InputJsonObject)
            : {}
    const merged = { ...base, ...config }
    return prisma.sessionSettings.upsert({
        where: { sessionId },
        create: { sessionId, config: merged },
        update: { config: merged },
    })
}

const pullRequestSessionSelect = {
    id: true,
    title: true,
    gitProvider: true,
    githubRepoOwner: true,
    githubRepoName: true,
    branch: true,
    prBranch: true,
    prNumber: true,
    prUrl: true,
    prState: true,
    prTitle: true,
    prAdditions: true,
    prDeletions: true,
    prOpenedAt: true,
    prUpdatedAt: true,
    prCheckedAt: true,
    githubRepoId: true,
    vmStatus: true,
    settings: { select: { config: true } },
} as const

/** a session of this user with what opening its pull request needs; null when not theirs */
export async function findSessionForPullRequest(sessionId: string, userId: string) {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: pullRequestSessionSelect,
    })
}

export async function findPullRequestSettingsRow(userId: string) {
    return prisma.pullRequestSettings.findUnique({ where: { userId } })
}

/**
 * Saves the opened pull request on the session and turns `openPullRequest` on in its run
 * config, so the next runs update the pull request
 */
export async function savePullRequest(
    sessionId: string,
    fields: Prisma.SessionUpdateInput,
    previousConfig: unknown
) {
    const base =
        previousConfig && typeof previousConfig === 'object' && !Array.isArray(previousConfig)
            ? (previousConfig as Prisma.InputJsonObject)
            : {}
    const config = { ...base, openPullRequest: true }
    const [session] = await prisma.$transaction([
        prisma.session.update({
            where: { id: sessionId },
            data: fields,
            select: pullRequestSessionSelect,
        }),
        prisma.sessionSettings.upsert({
            where: { sessionId },
            create: { sessionId, config },
            update: { config },
        }),
    ])
    return session
}

// ---- SessionPullRequest: one row for each pull request a session opened ----

const sessionPullRequestRowSelect = {
    number: true,
    gitProvider: true,
    url: true,
    title: true,
    state: true,
    headRef: true,
    baseRef: true,
    openedAt: true,
    hostUpdatedAt: true,
    additions: true,
    deletions: true,
    changedFiles: true,
} as const

/** every pull request row of a session, newest first */
export async function findSessionPullRequestRows(sessionId: string) {
    return prisma.sessionPullRequest.findMany({
        where: { sessionId },
        orderBy: [{ openedAt: { sort: 'desc', nulls: 'last' } }, { number: 'desc' }],
        select: sessionPullRequestRowSelect,
    })
}

/**
 * The row of the newest pull request (the pr* fields of Session) made the same as those
 * fields, created when it is missing. Called after every write to those fields, so the row
 * of the newest pull request never falls behind. A session with no pull request: nothing
 */
export async function saveNewestPullRequestRow(
    sessionId: string,
    // what only the opening knows: the base branch it was opened on, the files it changes
    opened: { baseRef?: string | null; changedFiles?: number | null } = {}
) {
    const session = await prisma.session.findUnique({
        where: { id: sessionId },
        select: {
            gitProvider: true,
            githubRepoId: true,
            branch: true,
            prNumber: true,
            prUrl: true,
            prState: true,
            prTitle: true,
            prBranch: true,
            prOpenedAt: true,
            prMergedAt: true,
            prClosedAt: true,
            prUpdatedAt: true,
            prAdditions: true,
            prDeletions: true,
        },
    })
    if (!session?.prNumber) return
    // a field the session does not know keeps what the row has
    const known = toPullRequestRowFields({
        githubRepoId: session.githubRepoId ?? undefined,
        prUrl: session.prUrl ?? undefined,
        prTitle: session.prTitle ?? undefined,
        prBranch: session.prBranch ?? undefined,
        prOpenedAt: session.prOpenedAt ?? undefined,
        prUpdatedAt: session.prUpdatedAt ?? undefined,
        prAdditions: session.prAdditions ?? undefined,
        prDeletions: session.prDeletions ?? undefined,
        // the state and its dates are always the session's: a reopen clears them
        prState: session.prState,
        prMergedAt: session.prMergedAt,
        prClosedAt: session.prClosedAt,
    })
    const fromOpening = {
        ...(opened.baseRef ? { baseRef: opened.baseRef } : {}),
        ...(typeof opened.changedFiles === 'number' ? { changedFiles: opened.changedFiles } : {}),
    }
    try {
        await prisma.sessionPullRequest.upsert({
            where: { sessionId_number: { sessionId, number: session.prNumber } },
            create: {
                sessionId,
                gitProvider: session.gitProvider,
                number: session.prNumber,
                // the base branch of the session
                baseRef: session.branch,
                ...known,
                ...fromOpening,
            },
            update: { ...known, ...fromOpening },
        })
    } catch (error) {
        // two writes made the row at the same moment: the other one saved it
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
            throw error
        }
        await prisma.sessionPullRequest.updateMany({
            where: { sessionId, number: session.prNumber },
            data: { ...known, ...fromOpening },
        })
    }
}

/**
 * The pull request as the host reports it now, on every row that matches (an older pull
 * request of a session too). previousState: the state before this write, so the caller sees
 * a change to merged or closed
 */
export async function updatePullRequestRows(
    where: Prisma.SessionPullRequestWhereInput,
    data: Prisma.SessionPullRequestUpdateManyMutationInput
) {
    const rows = await prisma.sessionPullRequest.findMany({
        where,
        select: { id: true, sessionId: true, state: true, session: { select: { userId: true } } },
    })
    if (rows.length === 0) return []
    await prisma.sessionPullRequest.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data,
    })
    return rows.map((row) => ({
        id: row.sessionId,
        userId: row.session.userId,
        previousState: row.state,
    }))
}

const computerStepSelect = {
    id: true,
    action: true,
    label: true,
    url: true,
    title: true,
    toolCallId: true,
    x: true,
    y: true,
    imageKey: true,
    createdAt: true,
} as const

/** the repo of a session of this user, for Start without repo and Retry push; null when not theirs */
async function findSessionRepo(data: { sessionId: string; userId: string }) {
    const { sessionId, userId } = data
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, githubRepoOwner: true, githubRepoName: true, prNumber: true },
    })
}

/**
 * Start without repo: the session forgets its repo. Only while it has no pull request, so a
 * pull request opened at the same time keeps its repo. Returns how many rows changed (0 or 1)
 */
async function clearSessionRepo(sessionId: string) {
    const { count } = await prisma.session.updateMany({
        where: { id: sessionId, prNumber: null },
        data: {
            repoUrl: null,
            // not nullable: back to the column default
            gitProvider: 'GITHUB',
            githubRepoOwner: null,
            githubRepoName: null,
            githubRepoUrl: null,
            githubRepoId: null,
            branch: null,
            gitRef: null,
        },
    })
    return count
}

/** the newest kept steps of the Computer tab, newest first */
async function findComputerSteps(data: { sessionId: string; limit: number }) {
    const { sessionId, limit } = data
    return prisma.sessionComputerStep.findMany({
        where: { sessionId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: computerStepSelect,
    })
}

/** one kept step of a session */
async function findComputerStep(data: { sessionId: string; stepId: string }) {
    const { sessionId, stepId } = data
    return prisma.sessionComputerStep.findFirst({
        where: { id: stepId, sessionId },
        select: computerStepSelect,
    })
}

export const sessionRepository = {
    findSessionRunStatus,
    markRunAccepted,
    undoRunAccepted,
    findComputerSteps,
    findComputerStep,
    markLeftoverRunStopped,
    findSessionForPullRequest,
    findSessionRepo,
    clearSessionRepo,
    findPullRequestSettingsRow,
    savePullRequest,
    appendMessage,
    isProjectOfUser,
    saveUserPrompt,
    setPromptTitle,
    findUserPreferences,
    findSessionsForDeleteAll,
    findSessionsArchivedBefore,
    findSessionsWithIdleComputer,
    findOwnedVmIds,
    deleteSessionsArchivedBefore,
    deleteSessionsByIds,
    findPullRequests,
    countOpenPullRequests,
    findStalePullRequests,
    updatePullRequestFields,
    updatePullRequestChecks,
    findSessionPullRequestRows,
    saveNewestPullRequestRow,
    updatePullRequestRows,
    archiveSessionsOnMerge,
    findUserRunDefaults,
    findSessionRunConfig,
    findMentionedSessions,
    saveSessionRunConfig,
    countWorkingSessions,
    touchSandboxActivity,
    findSessionRunState,
    findRunningSandboxes,
    sumCreditCostBySession,
    findManySessions,
    findUserRepoNames,
    pinSessionWithinLimit,
    archiveMergedSessions,
    unarchiveSessions,
    countSessions,
    findSessionFacets,
    setPendingQuestion,
    clearPendingQuestion,
    findLimitQuestion,
    setLimitQuestion,
    takeLimitQuestion,
    restoreLimitQuestion,
    clearStaleHeldRun,
    createSession,
    findSessionById,
    findSessionWithMessages,
    findMessagesBySessionId,
    updateSession,
    findSessionOwner,
    findUserCreditBalance,
    deleteSession,
}
