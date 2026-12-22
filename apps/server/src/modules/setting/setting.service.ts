import { toPullRequestSettings } from '@december/shared'
import bcrypt from 'bcrypt'

import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { appCache } from '../../shared/cache'
import { getAdminPath, isAdminEmail, isValidUnsubscribeToken } from '../admin/admin.utils'
import { loginAttempts, sessionCache } from '../auth/auth.cache'
import { notificationService } from '../notification/notification.service'
import { sessionService } from '../session/session.service'

import { settingRepository } from './setting.repository'
import {
    FEEDBACK_REASON_LABELS,
    toFeedbackError,
    toOnboardingStep,
    toPreferences,
    toSandboxSettings,
} from './setting.utils'

const settingSelect = {
    id: true,
    name: true,
    email: true,
    createdAt: true,
    updatedAt: true,
    emailVerified: true,
    githubConnected: true,
    githubAppInstall: true,
    githubUsername: true,
    notifyProductUpdates: true,
    notifySecurityAlerts: true,
    notifyLevel: true,
    notifyPush: true,
    timezone: true,

    creditBalance: true,
    onboardingCompletedAt: true,
    defaultPlanFirst: true,
    preferences: true,
    // only to tell if one is set: the hash never leaves the server
    password: true,
}

import type {
    Unsubscribe,
    GetMe,
    GetProfile,
    UpdateName,
    ChangePassword,
    UpdateNotifications,
    GetOnboarding,
    UpdateOnboarding,
    CompleteOnboarding,
    OnboardingState,
    UpdateSessionDefaults,
    GetToolDenyRules,
    UpdateToolDenyRules,
    SubmitFeedback,
    GetPullRequestSettings,
    UpdatePullRequestSettings,
    UpdatePreferences,
    GetSandboxSettings,
    UpdateSandboxSettings,
    ArchiveInactiveSessions,
} from './setting.types'

const invalidateUserSettingCache = async (userId: string) => {
    await Promise.all([
        appCache.del(appCache.key('setting', 'me', userId)),
        appCache.del(appCache.key('setting', 'profile', userId)),
    ])
}

const getMe = async (data: GetMe) => {
    const { userId } = data
    return appCache.wrap(appCache.key('setting', 'me', userId), 300, async () => {
        const profile = await settingRepository.findUserByIdForInfo(userId)

        if (!profile) {
            throw new AppError('user not found', 404)
        }

        const fullName = profile.name || 'Profile'
        // any linked install counts, the same rule as onboarding
        const isGithubConnected =
            profile.githubConnected ||
            profile.githubAppInstall ||
            profile._count.githubInstallations > 0

        return { fullName, isGithubConnected }
    })
}

const getProfile = async (data: GetProfile) => {
    const { userId } = data
    return appCache.wrap(appCache.key('setting', 'profile', userId), 300, async () => {
        const [profile, installations] = await Promise.all([
            settingRepository.findUserByIdForProfile(userId, settingSelect),
            settingRepository.countGithubInstallations(userId),
        ])

        if (!profile) {
            throw new AppError('user not found', 404)
        }

        // for the web app only; every admin api route checks ADMIN_EMAILS again on the server.
        // only the admin is told where the panel is
        const isAdmin = profile.emailVerified && isAdminEmail(profile.email)
        const { password, ...rest } = profile
        return {
            ...rest,
            hasPassword: password !== null,
            // any linked install counts as installed, the same rule as onboarding
            githubAppInstall: Boolean(profile.githubAppInstall) || installations > 0,
            preferences: toPreferences(profile.preferences),
            isAdmin,
            ...(isAdmin ? { adminPath: getAdminPath() } : {}),
        }
    })
}

const checkUnsubscribe = async (data: Unsubscribe) => {
    const { userId, token } = data
    if (!isValidUnsubscribeToken(userId, token)) {
        throw new AppError('this unsubscribe link is not valid', 400)
    }
    return { valid: true }
}

const unsubscribe = async (data: Unsubscribe) => {
    const { userId, token } = data
    if (!isValidUnsubscribeToken(userId, token)) {
        throw new AppError('this unsubscribe link is not valid', 400)
    }
    const updated = await settingRepository.disableProductUpdates(userId)
    if (updated.count === 0) {
        throw new AppError('this unsubscribe link is not valid', 400)
    }
    await invalidateUserSettingCache(userId)
    return { unsubscribed: true }
}

const updateName = async (data: UpdateName) => {
    const { name, userId } = data

    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)

    if (!existingUser) {
        throw new AppError('user not found', 404)
    }

    const updatedUser = await settingRepository.updateUserName(userId, name)
    await invalidateUserSettingCache(userId)

    return updatedUser
}

/**
 * Sets or changes the password of the signed-in user. An account made with GitHub or Google
 * sets its first one without a current password. Every other sign-in ends.
 */
const changePassword = async (data: ChangePassword) => {
    const { userId, sessionId, currentPassword, newPassword } = data

    const user = await settingRepository.findUserPasswordById(userId)

    if (!user) {
        throw new AppError('user not found', 404)
    }

    if (user.password) {
        if (!currentPassword) {
            throw new AppError('Enter your current password.', 400)
        }
        if (!(await bcrypt.compare(currentPassword, user.password))) {
            throw new AppError('Current password is wrong.', 401)
        }
        if (await bcrypt.compare(newPassword, user.password)) {
            throw new AppError('New password must be different from the current one.', 400)
        }
    }

    const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_SALT_ROUNDS)
    await settingRepository.updatePasswordAndRevokeOtherSessions({
        userId,
        passwordHash,
        keepSessionId: sessionId,
    })
    await sessionCache.invalidateUser(userId)
    await loginAttempts.clear(user.email)
    await invalidateUserSettingCache(userId)

    return { hasPassword: true }
}

const updateSessionDefaults = async (data: UpdateSessionDefaults) => {
    const { userId, defaultPlanFirst } = data

    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)
    if (!existingUser) {
        throw new AppError('user not found', 404)
    }

    // a field left out is undefined here, and keeps its value
    const updated = await settingRepository.updateSessionDefaults(userId, {
        defaultPlanFirst,
    })
    await invalidateUserSettingCache(userId)

    return updated
}

// merges the sent values into the saved ones, so each device can save one value at a time
const updatePreferences = async (data: UpdatePreferences) => {
    const { userId, preferences } = data

    const existing = await settingRepository.findPreferences(userId)
    if (!existing) {
        throw new AppError('user not found', 404)
    }

    const merged = { ...toPreferences(existing.preferences), ...preferences }
    const updated = await settingRepository.updatePreferences(userId, merged)
    await invalidateUserSettingCache(userId)

    return { preferences: toPreferences(updated.preferences) }
}

const getToolDenyRules = async (data: GetToolDenyRules) => {
    const { userId } = data
    const user = await settingRepository.findToolDenyRules(userId)
    if (!user) throw new AppError('user not found', 404)
    return { rules: user.toolDenyRules }
}

/** the whole list is saved at once; duplicates are dropped, the order is kept */
const updateToolDenyRules = async (data: UpdateToolDenyRules) => {
    const { userId, rules } = data
    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)
    if (!existingUser) throw new AppError('user not found', 404)
    const updated = await settingRepository.updateToolDenyRules(userId, [...new Set(rules)])
    return { rules: updated.toolDenyRules }
}

const updateNotifications = async (data: UpdateNotifications) => {
    const { userId, settings } = data

    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)

    if (!existingUser) {
        throw new AppError('user not found', 404)
    }

    // only the fields that were sent change
    const updateData = Object.fromEntries(
        Object.entries(settings).filter(([, value]) => value !== undefined)
    )
    if (Object.keys(updateData).length === 0) {
        throw new AppError('at least one notification setting must be provided', 400)
    }

    const updatedUser = await settingRepository.updateNotifications(userId, updateData)
    await invalidateUserSettingCache(userId)

    return updatedUser
}

// not cached: a payment, a saved key or a GitHub install must show right away
const getOnboarding = async (data: GetOnboarding): Promise<OnboardingState> => {
    const { userId } = data
    const source = await settingRepository.findOnboardingSource(userId)

    if (!source) {
        throw new AppError('user not found', 404)
    }

    const installation = source.githubInstallations[0] ?? null
    const ownKey = source.providerCredentials[0] ?? null
    const gitlab = source.gitConnections[0] ?? null

    return {
        completedAt: source.onboardingCompletedAt,
        step: toOnboardingStep(source.onboardingStep),
        steps: {
            models: ownKey !== null || source.creditBalance > 0,
            // the github app install, a github oauth connection or gitlab: all give repo access
            github:
                installation !== null ||
                Boolean(source.githubAppInstall) ||
                Boolean(source.githubConnected) ||
                gitlab !== null,
        },
        github: installation
            ? { accountLogin: installation.accountLogin }
            : source.githubConnected
              ? { accountLogin: source.githubUsername }
              : null,
        githubApp: installation !== null,
        gitlab: gitlab ? { username: gitlab.username } : null,
        wallet: { balanceInCents: source.creditBalance },
        ownKey: ownKey ? { provider: ownKey.provider, keyHint: ownKey.keyHint } : null,
    }
}

const updateOnboarding = async (data: UpdateOnboarding) => {
    const { userId, step } = data
    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)

    if (!existingUser) {
        throw new AppError('user not found', 404)
    }

    await settingRepository.updateOnboardingStep(userId, step)

    return getOnboarding({ userId })
}

const completeOnboarding = async (data: CompleteOnboarding) => {
    const { userId } = data
    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)

    if (!existingUser) {
        throw new AppError('user not found', 404)
    }

    await settingRepository.markOnboardingCompleted(userId)
    await invalidateUserSettingCache(userId)

    return getOnboarding({ userId })
}

const submitFeedback = async (data: SubmitFeedback) => {
    const { userId, rating, feedback, kind, sessionId, reason, error } = data
    const existingUser = await settingRepository.findUserByIdForExistCheck(userId)

    if (!existingUser) {
        throw new AppError('user not found', 404)
    }
    // only a session of this user is named on the row
    if (sessionId && !(await sessionService.ownsSession({ userId, sessionId }))) {
        throw new AppError('Session not found', 404)
    }

    const created = await settingRepository.createFeedback({
        userId,
        rating,
        feedback,
        kind,
        sessionId: sessionId ?? null,
        // a reason and an error come only with a report (the schema refuses them otherwise)
        ...(kind === 'report' && reason ? { reason } : {}),
        ...(kind === 'report' && error ? { error: toFeedbackError(error) } : {}),
    })

    // A2: the admins see it in their December inbox (no email)
    try {
        const note = feedback.replace(/\s+/g, ' ').trim()
        const title = kind === 'report' ? 'Session report' : 'Feedback'
        const session = sessionId ? ` (session ${sessionId})` : ''
        // "Error · Rate limit reached (RATE_LIMITED) · it stops every time"
        const text = [
            kind === 'report' && reason ? FEEDBACK_REASON_LABELS[reason] : null,
            kind === 'report' && error
                ? `${error.title}${error.code ? ` (${error.code})` : ''}`
                : null,
            note || null,
        ]
            .filter(Boolean)
            .join(' · ')
        await notificationService.sendNotificationToAdmins({
            title: rating ? `${title} (${rating})` : title,
            message: `${existingUser.email}${session}: ${text.length > 200 ? `${text.slice(0, 199)}…` : text}`,
            type: 'INFO',
            link: `${getAdminPath()}#users`,
        })
    } catch (error) {
        // the feedback is saved; the admin still sees it on the Users tab
        console.error('[Setting] could not tell the admins about new feedback:', error)
    }

    return { id: created.id }
}

// a user with no saved row gets every default. whether a session opens a pull request is
// not here: it opens one only when the user asks for one
const getPullRequestSettings = async (data: GetPullRequestSettings) => {
    const { userId } = data
    const row = await settingRepository.findPullRequestSettings(userId)
    return toPullRequestSettings(row)
}

const updatePullRequestSettings = async (data: UpdatePullRequestSettings) => {
    const { userId, settings } = data
    if (Object.keys(settings).length > 0) {
        await settingRepository.upsertPullRequestSettings(userId, settings)
    }
    return getPullRequestSettings({ userId })
}

const getSandboxSettings = async (data: GetSandboxSettings) => {
    const { userId } = data
    const row = await settingRepository.findSandboxSettings(userId)
    if (!row) {
        throw new AppError('user not found', 404)
    }
    return toSandboxSettings(row)
}

const updateSandboxSettings = async (data: UpdateSandboxSettings) => {
    const { userId, settings } = data
    await settingRepository.updateSandboxSettings(userId, settings)
    return getSandboxSettings({ userId })
}

/**
 * The daily archive job (#637): archives the sessions not updated for archiveAfterDays of
 * their user (1, 7 or 15 days). Pinned sessions and sessions with a running sandbox stay,
 * and a session that the user unarchived counts its days from the unarchive.
 * The computer of an archived session is deleted after its work is pushed (E1-A); the
 * session and its chat stay.
 */
const archiveInactiveSessions = async (data: ArchiveInactiveSessions) => {
    const { now = new Date() } = data
    const sessions = await settingRepository.archiveInactiveSessions(now)
    const userIds = Array.from(new Set(sessions.map((session) => session.userId)))
    // an archived session leaves the recent list
    await Promise.all(userIds.map((userId) => sessionService.invalidateRecentSessions({ userId })))
    const { queued } = await sessionService.deleteSessionComputers({ sessions })
    return { users: userIds.length, sessions: sessions.length, computers: queued }
}

export const settingService = {
    checkUnsubscribe,
    unsubscribe,
    getMe,
    getProfile,
    changePassword,
    updateName,
    updateNotifications,
    updateSessionDefaults,
    getToolDenyRules,
    updateToolDenyRules,
    updatePreferences,
    getOnboarding,
    updateOnboarding,
    completeOnboarding,
    submitFeedback,
    getPullRequestSettings,
    updatePullRequestSettings,
    getSandboxSettings,
    updateSandboxSettings,
    archiveInactiveSessions,
}
