import { prisma } from '@december/database'

import type { Prisma } from '@december/database'
import type { PullRequestSettingsValues } from '@december/shared'

async function findUserByIdForInfo(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: {
            name: true,
            githubConnected: true,
            githubAppInstall: true,
            _count: { select: { githubInstallations: true } },
        },
    })
}

async function findUserPasswordById(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: { id: true, email: true, password: true },
    })
}

// a new password ends every other sign-in: whoever knew the old one is signed out
async function updatePasswordAndRevokeOtherSessions(data: {
    userId: string
    passwordHash: string
    keepSessionId: string
}) {
    const { userId, passwordHash, keepSessionId } = data
    return prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { password: passwordHash } }),
        prisma.authSession.updateMany({
            where: { userId, isRevoked: false, id: { not: keepSessionId } },
            data: { isRevoked: true, revokedAt: new Date() },
        }),
    ])
}

async function countGithubInstallations(userId: string) {
    return prisma.githubAppInstallation.count({ where: { userId } })
}

async function findUserByIdForProfile(id: string, selectFields: Prisma.UserSelect) {
    return prisma.user.findUnique({
        where: { id },
        select: selectFields,
    })
}

async function findUserByIdForExistCheck(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: {
            id: true,
            email: true,
        },
    })
}

async function updateUserName(id: string, name: string) {
    return prisma.user.update({
        where: { id },
        data: { name },
        select: {
            name: true,
        },
    })
}

async function updateNotifications(id: string, data: Prisma.UserUpdateInput) {
    return prisma.user.update({
        where: { id },
        data,
        select: {
            notifyProductUpdates: true,
            notifySecurityAlerts: true,
            notifyLevel: true,
            notifyPush: true,
            timezone: true,
        },
    })
}

// a field left out (undefined) keeps its value
async function updateSessionDefaults(
    id: string,
    data: {
        defaultPlanFirst?: boolean
    }
) {
    return prisma.user.update({
        where: { id },
        data,
        select: {
            defaultPlanFirst: true,
        },
    })
}

async function findToolDenyRules(id: string) {
    return prisma.user.findUnique({ where: { id }, select: { toolDenyRules: true } })
}

async function updateToolDenyRules(id: string, toolDenyRules: string[]) {
    return prisma.user.update({
        where: { id },
        data: { toolDenyRules },
        select: { toolDenyRules: true },
    })
}

async function findPreferences(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: { preferences: true },
    })
}

async function updatePreferences(id: string, preferences: Prisma.InputJsonValue) {
    return prisma.user.update({
        where: { id },
        data: { preferences },
        select: { preferences: true },
    })
}

async function findPullRequestSettings(userId: string) {
    return prisma.pullRequestSettings.findUnique({ where: { userId } })
}

async function upsertPullRequestSettings(
    userId: string,
    settings: Partial<PullRequestSettingsValues>
) {
    return prisma.pullRequestSettings.upsert({
        where: { userId },
        create: { userId, ...settings },
        update: settings,
    })
}

async function findSandboxSettings(userId: string) {
    return prisma.user.findUnique({
        where: { id: userId },
        select: {
            idleStopMinutes: true,
            archiveAfterDays: true,
        },
    })
}

async function updateSandboxSettings(
    userId: string,
    settings: { idleStopMinutes?: number; archiveAfterDays?: number }
) {
    return prisma.user.update({
        where: { id: userId },
        data: settings,
        select: { id: true },
    })
}

/**
 * Archives the sessions that were not updated for archiveAfterDays of their user, are not
 * pinned and have no sandbox that runs or starts. A session that the user unarchived counts
 * from the unarchive, when that is later than its last update. Returns the archived sessions.
 */
async function archiveInactiveSessions(now: Date) {
    // raw SQL, like the other archive paths: updatedAt stays, so the list order does not
    // change. archivedAt starts the 30 days before the daily sweep deletes the session
    return prisma.$queryRaw<
        Array<{
            id: string
            userId: string
            vmId: string | null
            sandboxStatus: string | null
            vmStatus: string | null
        }>
    >`
        UPDATE "Session" s
        SET "isArchived" = true, "archivedAt" = NOW()
        FROM "User" u
        WHERE s."userId" = u."id"
            AND s."isArchived" = false
            AND s."pinnedAt" IS NULL
            AND (s."sandboxStatus" IS NULL OR s."sandboxStatus" NOT IN ('RUNNING', 'STARTING'))
            AND s."updatedAt" < ${now}::timestamp - (u."archiveAfterDays" * INTERVAL '1 day')
            AND (
                s."unarchivedAt" IS NULL
                OR s."unarchivedAt" < ${now}::timestamp - (u."archiveAfterDays" * INTERVAL '1 day')
            )
        RETURNING s."id", s."userId", s."vmId", s."sandboxStatus"::text AS "sandboxStatus",
            s."vmStatus"::text AS "vmStatus"`
}

async function findOnboardingSource(id: string) {
    return prisma.user.findUnique({
        where: { id },
        select: {
            onboardingCompletedAt: true,
            onboardingStep: true,
            creditBalance: true,
            githubAppInstall: true,
            githubConnected: true,
            githubUsername: true,
            githubInstallations: {
                select: { accountLogin: true },
                orderBy: { createdAt: 'asc' },
                take: 1,
            },
            // the key saved last (save sets verifiedAt), so "Change" shows the new key
            providerCredentials: {
                select: { provider: true, keyHint: true },
                orderBy: { verifiedAt: 'desc' },
                take: 1,
            },
            gitConnections: {
                where: { provider: 'GITLAB' },
                select: { username: true },
                take: 1,
            },
        },
    })
}

async function updateOnboardingStep(id: string, onboardingStep: string) {
    return prisma.user.update({
        where: { id },
        data: { onboardingStep },
        select: { id: true },
    })
}

// sets the date only once: a second call keeps the first date
async function markOnboardingCompleted(id: string) {
    return prisma.user.updateMany({
        where: { id, onboardingCompletedAt: null },
        data: { onboardingCompletedAt: new Date() },
    })
}

async function createFeedback(data: {
    userId: string
    rating: string | null
    feedback: string
    kind: string
    sessionId: string | null
    reason?: string
    error?: Prisma.InputJsonValue
}) {
    return prisma.feedback.create({ data })
}

async function disableProductUpdates(id: string) {
    return prisma.user.updateMany({
        where: { id },
        data: { notifyProductUpdates: false },
    })
}

export const settingRepository = {
    disableProductUpdates,
    findUserByIdForInfo,
    countGithubInstallations,
    findUserByIdForProfile,
    findUserPasswordById,
    updatePasswordAndRevokeOtherSessions,
    findUserByIdForExistCheck,
    updateUserName,

    updateNotifications,
    updateSessionDefaults,
    findToolDenyRules,
    updateToolDenyRules,
    findPreferences,
    updatePreferences,
    findPullRequestSettings,
    upsertPullRequestSettings,
    findSandboxSettings,
    updateSandboxSettings,
    archiveInactiveSessions,

    findOnboardingSource,
    updateOnboardingStep,
    markOnboardingCompleted,
    createFeedback,
}
