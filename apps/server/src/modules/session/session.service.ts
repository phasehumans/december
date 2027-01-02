import { randomUUID } from 'node:crypto'

import { prisma } from '@december/database'
import {
    e2bEnvTag,
    createRepoInstallationToken,
    DEFAULT_MAX_RUNNING_COMPUTERS,
    DEFAULT_SESSION_RUN_CONFIG,
    deriveTitleFromPrompt,
    diffRefreshChannel,
    isValidBranchName,
    joinRepoFullName,
    readPushedBranch,
    readSessionRunConfig,
    readUsageTokens,
    readRunWaiting,
    readSessionSwitches,
    interruptChannel,
    sessionStatusChannel,
    SPEND_LIMIT_CONTINUE,
    readSavedPreviewPort,
    readSeenPorts,
    SANDBOX_OWN_PORTS,
    seenPortsKey,
    toAppPorts,
    SPEND_LIMIT_STOP,
    WALLET_HELPER_MODEL,
    toIdleStopMinutes,
    toPullRequestSettings,
} from '@december/shared'
import {
    detectGitProvider,
    getGitProvider,
    openPullRequestWithTokens,
    pickPullRequestTokens,
    toPullRequestText,
    toSavedPullRequestFields,
    wantsAppToken,
} from '@december/shared/git'
import { enqueueJob, enqueueSandboxStop, publishEvent } from '@december/shared/queue'
import { Queue } from 'bullmq'
import Redis from 'ioredis'

import { redisClient } from '../../config/redis'
import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { appCache } from '../../shared/cache'
import { claimOnce, setFlag, takeFlag } from '../../shared/claim-once'
import { escapeLike } from '../../shared/escape-like'
import { deletePrefix, getBinaryFile, sessionPrefix } from '../../shared/project-storage'
import {
    claimRun,
    isRunMarked,
    leaveStopRequest,
    pushSteering,
    releaseRun as releaseRunMark,
    runMarksShared,
} from '../../shared/run-mark'
import { billingUrl } from '../../shared/urls'
import { getIO } from '../../socket'
import { artifactService } from '../artifact/artifact.service'
import { attachmentService } from '../attachment/attachment.service'
import { byokService } from '../byok/byok.service'
import { cliDispatcher } from '../cli/cli.dispatcher'
import { freeplanService } from '../freeplan/freeplan.service'
import { machineService } from '../machine/machine.service'
import { notificationService } from '../notification/notification.service'
import { platformService } from '../platform/platform.service'
import {
    executeSandboxCommand,
    killE2bComputer,
    listE2bComputers,
    writeSandboxFile,
} from '../platform/platform.utils'
import { runtimeService } from '../runtime/runtime.service'
import { usageService } from '../usage/usage.service'

import { sessionRepository } from './session.repository'
import {
    buildSmartSearchPrompt,
    isEmptySmartSearchFilters,
    parseSmartSearchFilters,
    decidePromptRoute,
    isLimitQuestionId,
    isWorkingVmStatus,
    MAX_SESSION_MENTIONS,
    MENTION_CHANGED_FILES,
    MENTION_RECENT_REPLIES,
    toChangedFiles,
    readMessageWhileWorking,
    toHeldRunParts,
    toWalletTurnModel,
    toPullRequestState,
    toPullRequestChecks,
    toChecksDetail,
    applyCheckEvent,
    applyHeadCommit,
    toSessionFacets,
    webLinkOrNull,
    PULL_REQUEST_REFRESH_TIMING,
    pickSessionPullRequest,
    toSavedPullRequest,
    mergeSessionPullRequests,
    isPullRequestAsked,
    toTagsCacheKey,
    toLimitQuestionPrompt,
    toListTitle,
    toWorkedTime,
    toGitHostName,
    parseWorkspaceFileLines,
    parseWorkspaceFileRead,
    READ_WORKSPACE_FILE_LINES_SCRIPT,
    READ_WORKSPACE_FILE_SCRIPT,
    WRITE_WORKSPACE_FILE_SCRIPT,
    DELETE_WORKSPACE_FILE_SCRIPT,
    RENAME_WORKSPACE_FILE_SCRIPT,
    MAKE_WORKSPACE_FOLDER_SCRIPT,
    DELETE_WORKSPACE_FOLDER_SCRIPT,
    READ_WORKSPACE_PICTURE_SCRIPT,
    FORMAT_WORKSPACE_FILE_SCRIPT,
    FORMAT_TIMEOUT_SECONDS,
    MAX_PICTURE_BYTES,
    cleanWorkspacePath,
    toFolderPath,
    parseFormatOutput,
    parseWorkspacePictureRead,
    pictureMimeType,
    hasWorkspaceScriptLine,
    isWorkspaceFileSaved,
    MAX_OPEN_FILE_BYTES,
    parseBrowserSteps,
    stepPictureDataUrl,
    toBrowserStep,
    toTerminalStatus,
    NEW_SESSION_TITLE,
    readGithubRepo,
    readGithubBranch,
    toSessionStatusEvent,
    isFreePlanConfig,
} from './session.utils'

import type {
    CheckRepoAccess,
    ClearSessionRepo,
    QueuePushWork,
    DescribeMentionedSessions,
    MentionedSession,
    RecordPreviewActivity,
    TouchPreviewActivity,
    GetUserSessions,
    CreateSession,
    GetSession,
    RenameSession,
    ArchiveSession,
    UnarchiveSession,
    PinSession,
    UnpinSession,
    SaveSessionSwitches,
    ArchiveMergedSessions,
    UnarchiveSessions,
    GetSessionCounts,
    SessionCounts,
    GetSessionFacets,
    SessionFacets,
    UpdateSessionTags,
    GetSessionMessages,
    DeleteSession,
    DeleteAllSessions,
    StopAllSessions,
    PurgeExpiredSessions,
    DeleteSessionComputers,
    DeleteIdleComputers,
    SweepStrayComputers,
    QueueSandboxStops,
    EndSessionRuns,
    DisconnectSession,
    ProxyPreview,
    StreamSearchResponse,
    SmartSearchSessions,
    SmartSearchFilters,
    GetSessionDiff,
    RequestDiffRefresh,
    GetSessionFileContent,
    GetSessionFileLines,
    WorkspaceFileContent,
    WorkspaceFileLines,
    SaveSessionFile,
    SavedWorkspaceFile,
    DeleteSessionFile,
    FindWritableMachine,
    RenameSessionFile,
    RenamedWorkspaceFile,
    SessionFolderRequest,
    GetSessionPicture,
    WorkspacePicture,
    FormatSessionFile,
    FormattedWorkspaceFile,
    GetSessionPullRequests,
    SessionPullRequest,
    SessionPullRequests,
    CreateSessionPullRequest,
    CreatedSessionPullRequest,
    ReadSessionPullRequest,
    ResolvePullRequestUserToken,
    GetSessionPreviewPort,
    SessionPreviewPortResult,
    SubmitQuestionAnswer,
    GetPendingQuestion,
    MarkQuestionAsked,
    HandleRunEvent,
    IsUserWatchingSession,
    NotifySessionOwner,
    ClearPendingQuestion,
    OwnsSession,
    RequestRunStop,
    StopSession,
    StopSessionResult,
    GetRunningSandboxes,
    RunningSandbox,
    StopRunningSandboxes,
    GetSessionDesktopViewport,
    SessionDesktopViewportResult,
    ResumeSession,
    ResumeSessionResult,
    GetTerminalStatus,
    TerminalStatus,
    GetBrowserSteps,
    GetBrowserStepShot,
    BrowserStep,
    ResolveTurnConfig,
    TurnConfig,
    GetUserRunDefaults,
    ResolveOwnKeyModel,
    ResolveOwnKeyTurnModel,
    OwnKeyModel,
    RecordUserPrompt,
    RoutePrompt,
    RoutedPrompt,
    DeliverSteering,
    SteeringDelivery,
    HeldRunParts,
    ReleaseRun,
    ClaimSessionRun,
    GetPullRequests,
    RefreshStalePullRequests,
    ApplyPullRequestEvent,
    ApplyPullRequestChecks,
    AnnounceChecksChange,
    NotifyPullRequestEnded,
    PauseAtLimit,
    AnswerLimitQuestion,
    ContinueAtLimit,
    PromptAtLimit,
    InvalidateRecentSessions,
    MarkRunAccepted,
    RelayedSessionStatus,
    SessionStatusChange,
} from './session.types'
import type { Prisma } from '@december/database'
import type { SessionRunConfig, SpendLimitKind } from '@december/shared'

let sessionRedis: Redis | null = null

const getSessionRedis = (): Redis | null => {
    if (env.NODE_ENV === 'test') return null
    if (!sessionRedis) {
        const redisUrl =
            env.REDIS_URL || (env.NODE_ENV !== 'production' ? 'redis://localhost:6379' : undefined)
        if (redisUrl) {
            sessionRedis = new Redis(redisUrl, {
                lazyConnect: true,
                maxRetriesPerRequest: 1,
                enableOfflineQueue: false,
            })
            sessionRedis.on('error', () => {
                // Intentionally swallowed: Redis error fallback in session service
            })
        }
    }
    return sessionRedis
}

const invalidateUserRecentSessions = async (userId: string) => {
    await appCache.delPattern(appCache.key('sessions', 'recent', userId, '*'))
}

// for other modules: the recent list of a user changed (a session was archived, for one)
const invalidateRecentSessions = async (data: InvalidateRecentSessions) => {
    const { userId } = data
    await invalidateUserRecentSessions(userId)
}

// the list, counts and facets: long enough to save reads, and a write clears them. while a
// session works, its status can change in the worker, which does not clear them, so a
// list that shows a working session is kept only for a few seconds
const LIST_CACHE_SECONDS = 30
const WORKING_LIST_CACHE_SECONDS = 4

/** a sandbox that starts or runs: the worker pauses it on its own, without clearing lists */
const isLiveSandboxStatus = (status: string | null | undefined) =>
    status === 'STARTING' || status === 'RUNNING'

/** list rows carry a one-line preview of the last message, not the whole reply */
const LAST_MESSAGE_PREVIEW_CHARS = 160
const previewOf = (content: string | null | undefined): string | null => {
    const text = content?.replace(/\s+/g, ' ').trim()
    if (!text) return null
    return text.length > LAST_MESSAGE_PREVIEW_CHARS
        ? `${text.slice(0, LAST_MESSAGE_PREVIEW_CHARS - 1)}…`
        : text
}

const getUserSessions = async (data: GetUserSessions) => {
    const { userId, filters } = data

    const fetchSessions = async () => {
        const result = await sessionRepository.findManySessions(userId, filters)
        const sessions = result.sessions.map((session: any) => {
            const prNumber: number | null = session.prNumber ?? null

            return {
                id: session.id,
                title: toListTitle(session.title, result.firstPrompts[session.id]),
                type: session.type,
                isArchived: session.isArchived,
                // the archived row says when the daily sweep deletes it
                archivedAt: session.archivedAt ?? null,
                isPinned: Boolean(session.pinnedAt),
                pinnedAt: session.pinnedAt ?? null,
                needsAnswer: Boolean(session.pendingQuestionAt),
                tags: session.tags,
                createdAt: session.createdAt,
                updatedAt: session.updatedAt,
                lastMessage: previewOf(session.messages?.[0]?.content),
                createdBy: session.user?.githubUsername
                    ? `@${session.user.githubUsername.toLowerCase()}`
                    : session.user?.email
                      ? `@${session.user.email.split('@')[0].toLowerCase()}`
                      : '@user',
                createdByName:
                    session.user?.name ||
                    session.user?.githubUsername ||
                    session.user?.email ||
                    'User',
                vmStatus: session.vmStatus ?? null,
                // the Computer: Stop session also shows while only the sandbox is up
                sandboxStatus: session.sandboxStatus ?? null,
                // the time the agent worked: the sum, and the start of a run that goes on (#672)
                ...toWorkedTime(session),
                branch: session.branch ?? null,
                // only what the worker saved when it opened the pull request; unknown stays null
                prNumber,
                prState: prNumber ? toPullRequestState(session.prState) : null,
                // the checks on its newest commit: pending, passing, failing, or null (#672)
                prChecks: toPullRequestChecks(session),
                prTitle: prNumber ? (session.prTitle ?? null) : null,
                prUrl: prNumber ? (session.prUrl ?? null) : null,
                prBranch: prNumber ? (session.prBranch ?? null) : null,
                // the owner apart from the name: the web joins them to match a repository
                githubRepoOwner: session.githubRepoOwner ?? null,
                githubRepoName: session.githubRepoName ?? null,
                // GitHub or GitLab: the web builds repository links for the right host
                gitProvider: session.gitProvider ?? 'GITHUB',
                repoUrl: session.repoUrl ?? session.githubRepoUrl ?? null,
            }
        })

        return {
            sessions,
            pagination: result.pagination,
        }
    }

    const hasSearchFilters =
        (filters?.search && filters.search.trim().length > 0) ||
        (filters?.titleAny && filters.titleAny.length > 0) ||
        Boolean(filters?.updatedAfter) ||
        Boolean(filters?.repoName)
    if (hasSearchFilters) {
        return fetchSessions()
    }

    // december credits of each row, one query for the page. only on the cached list: a search
    // reads the database on each key press
    const fetchSessionsWithCost = async () => {
        const { sessions, pagination } = await fetchSessions()
        const costs = await sessionRepository.sumCreditCostBySession(
            sessions.map((session) => session.id)
        )
        return {
            sessions: sessions.map((session) => ({
                ...session,
                costInCents: costs.get(session.id) ?? 0,
            })),
            pagination,
        }
    }

    const cacheKey = appCache.key(
        'sessions',
        'recent',
        userId,
        String(filters?.isArchived ?? 'all'),
        filters?.type ?? 'all',
        filters?.vmStatus ?? 'any',
        filters?.hasPr ? 'pr' : 'all-pr',
        filters?.needsAnswer ? 'needs-answer' : 'any-answer',
        filters?.pinnedFirst ? 'pinned-first' : 'plain',
        filters?.sortBy ?? 'updatedAt',
        filters?.sortOrder ?? 'desc',
        String(filters?.limit ?? 50),
        String(filters?.page ?? 1),
        // without the tags a tag list and the full list shared one entry (#641)
        toTagsCacheKey(filters?.tags)
    )

    return appCache.wrap(
        cacheKey,
        (result) =>
            result.sessions.some(
                (session) =>
                    isWorkingVmStatus(session.vmStatus) ||
                    isLiveSandboxStatus(session.sandboxStatus)
            )
                ? WORKING_LIST_CACHE_SECONDS
                : LIST_CACHE_SECONDS,
        fetchSessionsWithCost
    )
}

const getMaxConcurrentSessions = (userId?: string, requestedLimit?: number): number => {
    if (requestedLimit && requestedLimit > 0) {
        return requestedLimit
    }
    const envVal = Number(
        process.env.MAX_CONCURRENT_SESSIONS_PER_USER ??
            (env as any)?.MAX_CONCURRENT_SESSIONS_PER_USER
    )
    if (!isNaN(envVal) && envVal > 0) {
        return envVal
    }
    return DEFAULT_MAX_RUNNING_COMPUTERS
}

const createSession = async (data: CreateSession) => {
    const {
        userId,
        title,
        type,
        prompt,
        projectId,
        repoUrl,
        branch,
        gitRef,
        issueNumber,
        maxConcurrentSessions,
        billingSource,
        provider,
        model,
        planFirst,
        effort,
        openPullRequest,
        disabledPlugins,
        disabledMcps,
        checkRepo,
        allowFreePlan,
        ipAddress,
    } = data

    // the free plan claimed for this session: a new web session at $0 (review
    // SgKC2kAqZKfZZg95nYvCFi). only the server decides it, after the normal check fails
    let freePlanId: string | null = null

    // a cloud session on the user's own key needs that key, not credits. search
    // always runs on december keys, so it always needs credits. on credits a picked model
    // must be a Claude model; a request with no model saves none, and the first turn
    // takes the default wallet model
    let ownKeyModel: OwnKeyModel = {}
    if (billingSource === 'OWN_KEY' && type !== 'SEARCH') {
        ownKeyModel = await resolveOwnKeyModel({ userId, provider, model })
    } else {
        if (model && type !== 'SEARCH') ownKeyModel = toWalletTurnModel({ model })
        const minBalance = type === 'SEARCH' ? 1 : env.MIN_SESSION_START_BALANCE_IN_CENTS
        const hasBalance = await usageService.hasMinimumBalance({
            userId,
            minBalanceInCents: minBalance,
        })

        if (!hasBalance && allowFreePlan && type !== 'SEARCH' && prompt?.trim()) {
            freePlanId = await freeplanService.startFreePlan({ userId, prompt, ipAddress })
        }
        if (!hasBalance && !freePlanId) {
            throw new AppError(
                `Insufficient balance. A minimum balance of $${(minBalance / 100).toFixed(2)} is required to start a session.`,
                402,
                'no_credits'
            )
        }
    }

    if (type !== 'SEARCH') {
        const activeSessions = await sessionRepository.countWorkingSessions(userId)

        const maxConcurrency = getMaxConcurrentSessions(userId, maxConcurrentSessions)
        if (activeSessions >= maxConcurrency) {
            throw new AppError(
                `Maximum concurrent active sessions limit (${maxConcurrency}) reached`,
                409
            )
        }
    }

    // a project of another user, or one that does not exist, reads as missing
    if (projectId && !(await sessionRepository.isProjectOfUser(projectId, userId))) {
        throw new AppError('Project not found', 404)
    }

    // the github* columns hold the repo on any git host until they get neutral names (#627)
    const gitProvider = repoUrl ? (detectGitProvider(repoUrl) ?? 'GITHUB') : 'GITHUB'
    const repoRef = repoUrl ? getGitProvider(gitProvider).parseRepoUrl(repoUrl) : null
    const githubRepoOwner = repoRef?.owner
    const githubRepoName = repoRef?.name
    const githubRepoUrl = repoUrl

    // the web's new session asks GitHub first (S2): a repo December can't see or a branch
    // that is not there stops here, and no branch takes the repo's default branch
    const startBranch =
        checkRepo && gitProvider === 'GITHUB' && repoRef
            ? await checkRepoAccess({ userId, owner: repoRef.owner, name: repoRef.name, branch })
            : branch

    const defaultTitle = githubRepoName
        ? `${githubRepoName}${issueNumber ? ` #${issueNumber}` : ''}`
        : NEW_SESSION_TITLE
    // a title the caller gives (a review, a github run) stays. with none, the first prompt
    // names the session as in the terminal, and the worker writes a short one when the
    // first run starts (PROMPT -> AUTO)
    const promptTitle = !title && prompt ? deriveTitleFromPrompt(prompt) : ''

    const session = await sessionRepository.createSession({
        userId,
        title: title || promptTitle || defaultTitle,
        ...(promptTitle ? { titleSource: 'PROMPT' as const } : {}),
        type: type || 'WEB',
        vmStatus: 'STOPPED',
        projectId,
        repoUrl,
        branch: startBranch,
        gitRef,
        issueNumber,
        gitProvider,
        githubRepoOwner,
        githubRepoName,
        githubRepoUrl,
    })

    if (prompt) {
        await prisma.message.create({
            data: {
                sessionId: session.id,
                role: 'USER',
                content: prompt,
                sequence: 1,
            },
        })
    }

    // the configuration of the session: a field the request leaves out takes the user's
    // default
    const defaults = await getUserRunDefaults({ userId })
    const config: SessionRunConfig = {
        planFirst: planFirst ?? defaults.planFirst,
        effort: effort ?? defaults.effort,
        openPullRequest: openPullRequest ?? defaults.openPullRequest,
    }
    await sessionRepository.saveSessionRunConfig(
        session.id,
        {
            ...config,
            ...ownKeyModel,
            ...(disabledPlugins ? { disabledPlugins } : {}),
            ...(disabledMcps ? { disabledMcps } : {}),
            // the web keeps the plan strip after the free run (R1-A)
            ...(freePlanId ? { freePlan: true } : {}),
        },
        null
    )
    if (freePlanId) {
        await freeplanService.linkFreePlanSession({ planId: freePlanId, sessionId: session.id })
    }

    await invalidateUserRecentSessions(userId)

    return {
        ...session,
        config: { ...config, ...ownKeyModel },
        ...(freePlanId ? { freePlan: true } : {}),
    }
}

/**
 * Asks GitHub, with the user's token (the app installation first, no token for a public
 * repo), whether December can see the repo and the branch. Returns the branch to save: the
 * one asked for, or the repo's default branch when none was. GitHub down, rate limited or
 * unreachable does not block: the branch stays as given
 */
const checkRepoAccess = async (data: CheckRepoAccess): Promise<string | undefined> => {
    const { userId, owner, name, branch } = data
    if (!(env.GITHUB_REPO_CHECK ?? env.NODE_ENV !== 'test')) return branch

    const token = await resolvePullRequestUserToken({
        userId,
        gitProvider: 'GITHUB',
        owner,
        name,
    })
    const repoPath = `${owner}/${name}`
    const repo = await readGithubRepo({ owner, name, token })
    if (repo.state === 'missing') {
        throw new AppError(`December can't see ${repoPath}.`, 409, 'repo_not_visible')
    }
    if (repo.state === 'unknown') return branch
    if (!branch) return repo.defaultBranch ?? undefined

    const found = await readGithubBranch({ owner, name, token, branch })
    if (found.state === 'missing') {
        throw new AppError(
            `Branch "${branch}" does not exist in ${repoPath}.`,
            409,
            'branch_not_found'
        )
    }
    return branch
}

/**
 * The model of a new session on the user's own key: the request must name a provider with
 * a saved key. A request with no model saves none, and the run uses the key's default.
 */
const resolveOwnKeyModel = async (data: ResolveOwnKeyModel): Promise<OwnKeyModel> => {
    const { userId, provider, model } = data

    await byokService.assertOwnKeyUsable({ userId, provider, model })
    return model ? { provider, model } : {}
}

/**
 * The model of one message on the user's own key. A message that names no model runs on
 * the model saved for the session (when its key is still saved), so the saved model is not
 * replaced by the key's default. Only a session with no saved model takes the key's default.
 */
const resolveOwnKeyTurnModel = async (data: ResolveOwnKeyTurnModel): Promise<OwnKeyModel> => {
    const { userId, sessionId, provider, model } = data

    if (!model) {
        const saved = await sessionRepository.findSessionRunConfig(sessionId, userId)
        const config = (saved?.config ?? {}) as { model?: unknown; provider?: unknown }
        const savedModel = typeof config.model === 'string' ? config.model : undefined
        const savedProvider = typeof config.provider === 'string' ? config.provider : undefined
        if (savedModel && savedProvider && (!provider || provider === savedProvider)) {
            const isUsable = await byokService
                .assertOwnKeyUsable({ userId, provider: savedProvider, model: savedModel })
                .then(
                    () => true,
                    (error: unknown) => {
                        // the key is gone: the default of the key the request names
                        if (error instanceof AppError) return false
                        throw error
                    }
                )
            if (isUsable) return { provider: savedProvider, model: savedModel }
        }
    }

    const credential = await byokService.assertOwnKeyUsable({ userId, provider, model })
    // no model picked and none saved: the key's own default, never a december model
    return { provider, model: model || credential.defaultModel || undefined }
}

const getUserRunDefaults = async (data: GetUserRunDefaults): Promise<SessionRunConfig> => {
    const { userId } = data
    const user = await sessionRepository.findUserRunDefaults(userId)
    if (!user) return DEFAULT_SESSION_RUN_CONFIG
    // plan first is saved from the prompt box ("Set as default"). the reasoning level has
    // no saved default, a new session starts on Medium, and a pull request is opened only
    // when the user asks for one
    return {
        planFirst: user.defaultPlanFirst,
        effort: DEFAULT_SESSION_RUN_CONFIG.effort,
        openPullRequest: DEFAULT_SESSION_RUN_CONFIG.openPullRequest,
    }
}

/**
 * The configuration and model of one message in a session. `planFirst` and `effort` sent
 * with the message are saved, so they hold for the next turns too; a message never changes
 * `openPullRequest` (the agent's open_pull_request tool and "Create pull request" do). On
 * December credits the model is a Claude model (the picked one, the saved one, or the
 * default); a model of another provider is refused before anything is saved.
 */
const resolveTurnConfig = async (data: ResolveTurnConfig): Promise<TurnConfig> => {
    const {
        userId,
        sessionId,
        billingSource,
        model,
        provider,
        planFirst,
        effort,
        disabledPlugins,
        disabledMcps,
    } = data

    const saved = userId ? await sessionRepository.findSessionRunConfig(sessionId, userId) : null
    const defaults = userId ? await getUserRunDefaults({ userId }) : DEFAULT_SESSION_RUN_CONFIG
    const current = readSessionRunConfig(saved?.config, defaults)

    const next: SessionRunConfig = {
        planFirst: planFirst ?? current.planFirst,
        effort: effort ?? current.effort,
        openPullRequest: current.openPullRequest,
    }

    const savedModel = (saved?.config ?? {}) as Record<string, unknown>
    const turnModel =
        billingSource === 'CREDITS'
            ? toWalletTurnModel({ model, savedModel: savedModel.model })
            : { model, provider }
    const savedSwitches = readSessionSwitches(saved?.config)
    const switches = {
        disabledPlugins: disabledPlugins ?? savedSwitches.disabledPlugins,
        disabledMcps: disabledMcps ?? savedSwitches.disabledMcps,
    }

    // the model is kept for /context, which reads its context window
    const changed =
        next.planFirst !== current.planFirst ||
        next.effort !== current.effort ||
        saved?.config === null ||
        savedModel.model !== turnModel.model ||
        savedModel.provider !== turnModel.provider ||
        disabledPlugins !== undefined ||
        disabledMcps !== undefined
    if (saved && changed) {
        await sessionRepository.saveSessionRunConfig(
            sessionId,
            {
                ...next,
                ...switches,
                ...(turnModel.model ? { model: turnModel.model } : {}),
                ...(turnModel.provider ? { provider: turnModel.provider } : {}),
            },
            saved.config
        )
    }

    return { ...next, ...switches, ...turnModel }
}

/**
 * The sessions a prompt mentions with @session:, in the order they were picked. Only the
 * user's own sessions are read, never the session the prompt goes to, and at most
 * MAX_SESSION_MENTIONS of them.
 */
const describeMentionedSessions = async (
    data: DescribeMentionedSessions
): Promise<MentionedSession[]> => {
    const { userId, sessionId, mentionIds } = data
    const ids = [...new Set(mentionIds)].slice(0, MAX_SESSION_MENTIONS)
    if (!userId || ids.length === 0) return []
    const rows = await sessionRepository.findMentionedSessions(
        ids,
        userId,
        sessionId,
        MENTION_RECENT_REPLIES
    )
    const byId = new Map(rows.map((row) => [row.id, row]))
    // the files each session changed, from the diff its last run left in redis (S1-A)
    const diffs = await Promise.all(ids.map((id) => readCachedGitDiff(id)))
    return ids.flatMap((id, index) => {
        const row = byId.get(id)
        if (!row) return []
        const repo =
            joinRepoFullName(row.githubRepoOwner, row.githubRepoName) ??
            row.githubRepoName ??
            row.repoUrl
        const files = toChangedFiles(diffs[index] ?? '')
        return [
            {
                title: row.title,
                repo,
                branch: row.branch,
                prUrl: row.prUrl,
                firstPrompt: row.messages[0]?.content ?? null,
                lastReply: row.lastReply,
                summary:
                    row.summary?.replace(/^Summary of the conversation so far:\s*/, '') ?? null,
                recentReplies: row.recentReplies,
                changedFiles: files.slice(0, MENTION_CHANGED_FILES),
                moreChangedFiles: Math.max(0, files.length - MENTION_CHANGED_FILES),
            },
        ]
    })
}

/** the diff the last run of a session left in redis, or '' (no run, or redis is down) */
const readCachedGitDiff = async (sessionId: string): Promise<string> => {
    try {
        const cached = await getSessionRedis()?.get(`session_git_diff:${sessionId}`)
        if (!cached) return ''
        const parsed = JSON.parse(cached) as { gitDiff?: unknown }
        return typeof parsed.gitDiff === 'string' ? parsed.gitDiff : ''
    } catch {
        // Intentionally swallowed: a session with no diff to read is described without files
        return ''
    }
}

/**
 * Saves a prompt sent to a running session as a user message, so the agent's history,
 * /rewind and /compact see every turn. The first prompt of a new session is already
 * saved by createSession: when the last message is that same prompt with no answer
 * yet, its sequence is used. Returns the sequence, or null for a session that is not
 * the user's.
 */
const recordUserPrompt = async (data: RecordUserPrompt): Promise<number | null> => {
    const { userId, sessionId, prompt, review, sentWith } = data
    if (!userId) return null
    const owned = await sessionRepository.findSessionRunConfig(sessionId, userId)
    if (!owned) return null
    const blocks = [review, sentWith].filter((block) => block != null)
    const sequence = await sessionRepository.saveUserPrompt(
        sessionId,
        prompt,
        blocks.length > 0 ? blocks : undefined
    )
    // a session made with no prompt is named by its first one, as createSession does. the
    // worker then writes the short title when the run starts
    const promptTitle = deriveTitleFromPrompt(prompt)
    if (
        promptTitle &&
        (await sessionRepository.setPromptTitle(sessionId, promptTitle, NEW_SESSION_TITLE))
    ) {
        await invalidateUserRecentSessions(userId)
    }
    return sequence
}

/**
 * What a prompt that arrives now does (#637). The run mark in redis is the truth: it is set
 * here when no run is active (the caller then queues the run), and the worker clears it
 * when the run ends. During a run the account preference decides: "send now" gives the
 * message to the running agent, "queue" leaves it with the web.
 */
const routePrompt = async (data: RoutePrompt): Promise<RoutedPrompt> => {
    const { userId, sessionId } = data
    const runId = await claimRun(sessionId)
    if (runId) {
        await markRunAccepted({ sessionId, runId })
        return { route: 'run', runId }
    }
    const preferences = userId ? await sessionRepository.findUserPreferences(userId) : null
    return {
        route: decidePromptRoute({ runActive: true, mode: readMessageWhileWorking(preferences) }),
        runId: null,
    }
}

/**
 * Gives a saved message to the running agent (#637): the worker reads it at the next turn.
 * `run` when the run ended in between: the session is marked again, and the caller queues
 * a normal run, so the message is never lost.
 */
const deliverSteering = async (data: DeliverSteering): Promise<SteeringDelivery> => {
    const { sessionId, message } = data
    // a run can end and another one start between the two steps: try again a few times
    for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await pushSteering(sessionId, message)) return { delivery: 'steered', runId: null }
        const runId = await claimRun(sessionId)
        if (runId) {
            await markRunAccepted({ sessionId, runId })
            return { delivery: 'run', runId }
        }
    }
    throw new AppError('could not send the message. try again', 503)
}

/**
 * Claims the session for a run that the server starts by itself (a github run, "Continue"
 * at a limit). The id of the run, to put in its job, or null when a run is queued or active.
 */
const claimSessionRun = async (data: ClaimSessionRun): Promise<string | null> => {
    const { sessionId } = data
    const runId = await claimRun(sessionId)
    if (runId) await markRunAccepted({ sessionId, runId })
    return runId
}

/**
 * The run that routePrompt, deliverSteering or claimSessionRun marked was not queued: the
 * status goes back while the mark still holds the session, then the mark is removed
 */
const releaseRun = async (data: ReleaseRun) => {
    const { sessionId, runId } = data
    const before = statusBeforeRun.get(runId)
    statusBeforeRun.delete(runId)
    try {
        if (await sessionRepository.undoRunAccepted({ sessionId, vmStatus: before ?? null })) {
            await announceSessionStatus({ sessionId })
        }
    } catch (error) {
        // the worker never gets this run: a stop or the next run ends the status
        console.error('[Session] could not undo the starting status', error)
    }
    await releaseRunMark(sessionId, runId)
}

// R2 and R3: a running session shows as running in every list and tab

// the status before a run the server marked as starting, by run id: a run refused before
// the worker got it puts it back. a queued run no longer needs it after a few minutes
const STATUS_BEFORE_RUN_MS = 10 * 60 * 1000
const statusBeforeRun = new Map<string, string>()

/**
 * The run state of a session changed (R2): every API server reads the row again and sends
 * `session_status` to the owner's tabs (socket.ts relays `session_status:*`). With no redis
 * this server is the only one, and sends it itself.
 */
const announceSessionStatus = async (data: SessionStatusChange) => {
    const { sessionId } = data
    if (redisClient && redisClient.status === 'ready') {
        try {
            await redisClient.publish(sessionStatusChannel(sessionId), '{}')
            return
        } catch (error) {
            console.warn('[Session] could not publish the session status', error)
        }
    }
    await relaySessionStatus({ sessionId })
}

/**
 * Reads the run state of a session, clears its owner's cached lists on this server and
 * sends the user-level `session_status` event to the owner's tabs on this server. Every API
 * server does this for each `session_status:<id>` message and each RunClosed.
 */
const relaySessionStatus = async (
    data: SessionStatusChange
): Promise<RelayedSessionStatus | null> => {
    const { sessionId } = data
    const row = await sessionRepository.findSessionRunStatus(sessionId)
    if (!row) return null
    await invalidateUserRecentSessions(row.userId)
    const relayed = { userId: row.userId, status: toSessionStatusEvent(row) }
    try {
        getIO().local.to(`user:${row.userId}`).emit('session_status', relayed.status)
    } catch {
        // Intentionally swallowed: no socket server (tests, scripts) means no open tab here
    }
    return relayed
}

/**
 * The server took a prompt (R3): the session shows as starting now, not when the worker
 * picks the job. The run still starts when this write fails: the worker writes it too.
 */
const markRunAccepted = async (data: MarkRunAccepted) => {
    const { sessionId, runId } = data
    try {
        const before = await sessionRepository.markRunAccepted(sessionId)
        if (!before) return
        statusBeforeRun.set(runId, before.vmStatus)
        const forget = setTimeout(() => statusBeforeRun.delete(runId), STATUS_BEFORE_RUN_MS)
        ;(forget as { unref?: () => void }).unref?.()
        await invalidateUserRecentSessions(before.userId)
        await announceSessionStatus({ sessionId })
    } catch (error) {
        console.error('[Session] could not mark the run as starting', error)
    }
}

const getSession = async (data: GetSession) => {
    const { userId, sessionId, messageLimit } = data
    const found =
        messageLimit === 0
            ? await sessionRepository.findSessionById(sessionId, userId)
            : await sessionRepository.findSessionWithMessages(sessionId, userId, messageLimit)
    if (!found) throw new AppError('Session not found', 404)
    // the chat goes out once, as chatMessages (it was also sent inside session)
    type SessionWithMessages = NonNullable<
        Awaited<ReturnType<typeof sessionRepository.findSessionWithMessages>>
    >
    const loaded: SessionWithMessages['messages'] =
        'messages' in found ? (found as SessionWithMessages).messages : []
    const session = { ...found } as typeof found & { messages?: unknown }
    delete session.messages
    const hasOlderMessages = messageLimit !== undefined && loaded.length > messageLimit
    const messages = hasOlderMessages ? loaded.slice(1) : loaded

    const generatedFiles = {} // Deprecated: Monolithic full-repo JSON payload deprecated

    const saved = await sessionRepository.findSessionRunConfig(sessionId, userId)
    const config = {
        ...readSessionRunConfig(saved?.config, await getUserRunDefaults({ userId })),
        // the + menu switches of this session: the web shows them in the Plugins and MCPs lists
        ...readSessionSwitches(saved?.config),
    }
    // the files sent with each prompt (#634); the light read has no chat to put them on
    const filesByMessage =
        messageLimit === 0 ? {} : await attachmentService.getSessionAttachments({ sessionId })

    // the run mark (R5): a run that is queued or works, also before the worker saved a status
    const isRunActive = await isRunMarked(sessionId)

    return {
        // pushedBranch: the task branch a run pushed (the Changes tab line links it)
        session: {
            ...session,
            // the checks of the pull request it has now (#672), without what they are made from
            prChecks: toPullRequestChecks(session),
            prChecksDetail: undefined,
            config,
            pushedBranch: readPushedBranch(saved?.config),
            // a free-plan session (R1-A): the web keeps its plan strip after the run
            freePlan: isFreePlanConfig(saved?.config),
            isRunActive,
        },
        hasOlderMessages,
        chatMessages: messages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            status: message.status,
            sequence: message.sequence,
            blocks: (message as any).blocks ?? undefined,
            attachments: filesByMessage[message.id],
            createdAt: message.createdAt,
            updatedAt: message.updatedAt,
        })),
        generatedFiles,
    }
}

const renameSession = async (data: RenameSession) => {
    const { userId, sessionId, title } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    // the same updatedAt, so a rename does not move the session to the top of the list
    // a renamed session is never named again by the worker
    const updated = await sessionRepository.updateSession(sessionId, userId, {
        title,
        titleSource: 'MANUAL',
        updatedAt: existing.updatedAt,
    })
    await invalidateUserRecentSessions(userId)
    return updated
}

const archiveSession = async (data: ArchiveSession) => {
    const { userId, sessionId } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    // an archived session leaves the recent list, so it loses its pin
    const updated = await sessionRepository.updateSession(sessionId, userId, {
        isArchived: true,
        archivedAt: new Date(),
        pinnedAt: null,
        updatedAt: existing.updatedAt,
    })
    // E1-A: its computer goes too, after the work is pushed (not on a merge: a new PR in the
    // same session keeps it)
    await deleteSessionComputers({ sessions: [existing] })
    await invalidateUserRecentSessions(userId)
    return updated
}

const unarchiveSession = async (data: UnarchiveSession) => {
    const { userId, sessionId } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    const updated = await sessionRepository.updateSession(sessionId, userId, {
        isArchived: false,
        archivedAt: null,
        // "archive after" counts from here, so the daily archive does not take it back
        unarchivedAt: new Date(),
        updatedAt: existing.updatedAt,
    })
    await invalidateUserRecentSessions(userId)
    return updated
}

const MAX_PINNED_SESSIONS = 10

const pinSession = async (data: PinSession) => {
    const { userId, sessionId } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    if (existing.isArchived) throw new AppError('Unarchive the session to pin it', 409)
    if (existing.pinnedAt) return existing

    const updated = await sessionRepository.pinSessionWithinLimit(
        sessionId,
        userId,
        MAX_PINNED_SESSIONS
    )
    if (!updated) {
        throw new AppError(`You can pin up to ${MAX_PINNED_SESSIONS} sessions`, 409)
    }
    await invalidateUserRecentSessions(userId)
    return updated
}

/**
 * The + menu switches of an open session, saved as soon as one changes (P2-a): the next run
 * uses them even when no message is sent from that box, and they hold after a reload.
 */
const saveSessionSwitches = async (data: SaveSessionSwitches) => {
    const { userId, sessionId, disabledPlugins, disabledMcps } = data
    const saved = await sessionRepository.findSessionRunConfig(sessionId, userId)
    if (!saved) throw new AppError('Session not found', 404)
    const current = readSessionSwitches(saved.config)
    const switches = {
        disabledPlugins: disabledPlugins ?? current.disabledPlugins,
        disabledMcps: disabledMcps ?? current.disabledMcps,
    }
    await sessionRepository.saveSessionRunConfig(sessionId, switches, saved.config)
    return switches
}

const unpinSession = async (data: UnpinSession) => {
    const { userId, sessionId } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    if (!existing.pinnedAt) return existing

    const updated = await sessionRepository.updateSession(sessionId, userId, {
        pinnedAt: null,
        updatedAt: existing.updatedAt,
    })
    await invalidateUserRecentSessions(userId)
    return updated
}

const archiveMergedSessions = async (data: ArchiveMergedSessions) => {
    const { userId } = data
    const result = await sessionRepository.archiveMergedSessions(userId)
    if (result.sessionIds.length > 0) await invalidateUserRecentSessions(userId)
    return result
}

/** the undo of an archive: only sessions of this user change, and their pins come back */
const unarchiveSessions = async (data: UnarchiveSessions) => {
    const { userId, sessionIds, pins } = data
    // the pin times come from the client: one in the future would sit above every new pin
    const now = Date.now()
    const restorePins = (pins ?? []).map((pin) => ({
        sessionId: pin.sessionId,
        pinnedAt: new Date(Math.min(pin.pinnedAt.getTime(), now)),
    }))
    const changed = await sessionRepository.unarchiveSessions(
        userId,
        sessionIds,
        restorePins,
        MAX_PINNED_SESSIONS
    )
    if (changed.length > 0) await invalidateUserRecentSessions(userId)
    return { sessionIds: changed }
}

// a pull request that is open or draft is read from the host again after an hour, so a
// missed webhook is repaired when the list is read. at most this many per read
const PR_REFRESH_AFTER_MS = 60 * 60 * 1000
const PR_REFRESH_LIMIT = 10
// how long the list waits for the host, and how long one refresh holds its place:
// PULL_REQUEST_REFRESH_TIMING. one refresh per user at a time: requests that come while it runs wait for that one
// instead of asking the host for the same pull requests again
const runningPullRequestRefreshes = new Map<string, Promise<void>>()

const toDateOrNull = (value: string | null | undefined): Date | null =>
    value ? new Date(value) : null

/** the time of a host event in epoch ms; now when the event has none */
const toEventTime = (value: string | null | undefined): number => {
    const time = value ? Date.parse(value) : NaN
    return Number.isFinite(time) ? time : Date.now()
}

/**
 * N2: a pull request a December session opened was merged or closed. One inbox item per
 * user, only when this write changed the state, so the webhook and the list refresh that
 * both see the same merge send one notice. never throws
 */
const notifyPullRequestEnded = async (data: NotifyPullRequestEnded) => {
    const { sessions, state, number, repoOwner, repoName, title } = data
    if (state !== 'merged' && state !== 'closed') return
    const told = new Set<string>()
    for (const session of sessions) {
        if (!session.userId || session.previousState === state || told.has(session.userId)) {
            continue
        }
        told.add(session.userId)
        try {
            await notificationService.sendNotificationToUser({
                userId: session.userId,
                title: `#${number} ${state}`,
                message: `${repoOwner}/${repoName}${title ? `: ${title}` : ''}`,
                type: state === 'merged' ? 'SUCCESS' : 'INFO',
                link: `/sessions/${session.id}`,
            })
        } catch (error) {
            console.error('[Session] pull request notice failed:', error)
        }
    }
}

/** reads the state of stale open pull requests from GitHub or GitLab; never throws */
const refreshStalePullRequests = async (data: RefreshStalePullRequests) => {
    const { userId } = data
    const stale = await sessionRepository.findStalePullRequests(
        userId,
        new Date(Date.now() - PR_REFRESH_AFTER_MS),
        PR_REFRESH_LIMIT
    )
    if (stale.length === 0) return

    // loaded here: the platform module imports the github app module, which imports this one
    const { platformService } = await import('../platform/platform.service')
    const tokens = new Map<string, Promise<string | null>>()
    const tokenFor = (gitProvider: 'GITHUB' | 'GITLAB', owner: string) => {
        const key = `${gitProvider}:${owner}`
        if (!tokens.has(key)) {
            tokens.set(
                key,
                platformService.resolveRepoToken({ userId, gitProvider, owner }).catch(() => null)
            )
        }
        return tokens.get(key) as Promise<string | null>
    }

    let changed = false
    await Promise.all(
        stale.map(async (session) => {
            const owner = session.githubRepoOwner as string
            const repoPath = `${owner}/${session.githubRepoName}`
            const token = await tokenFor(session.gitProvider, owner)
            const pr = token
                ? await getGitProvider(session.gitProvider)
                      .getPullRequest({ token, repoPath, number: session.prNumber as number })
                      .catch(() => null)
                : null
            // checked either way, so a pull request the host refuses is not asked every read
            const written = await sessionRepository.updatePullRequestFields(
                { id: session.id },
                {
                    prCheckedAt: new Date(),
                    ...(pr
                        ? {
                              prState: pr.status,
                              prTitle: pr.title,
                              prUrl: pr.url,
                              ...(session.gitProvider === 'GITHUB'
                                  ? { prAdditions: pr.additions, prDeletions: pr.deletions }
                                  : {}),
                              ...(pr.createdAt ? { prOpenedAt: new Date(pr.createdAt) } : {}),
                              ...(pr.updatedAt ? { prUpdatedAt: new Date(pr.updatedAt) } : {}),
                              prMergedAt: toDateOrNull(pr.mergedAt),
                              prClosedAt: toDateOrNull(pr.closedAt),
                          }
                        : {}),
                }
            )
            if (pr) changed = true
            // the row of this pull request follows the session
            if (written.length > 0) {
                await sessionRepository.saveNewestPullRequestRow(session.id).catch((error) => {
                    console.error('[Session] could not save the pull request row', error)
                })
            }
            // the webhook was missed: the merge is found here, so the archive happens here
            if (pr?.status === 'merged') {
                await sessionRepository.archiveSessionsOnMerge([session.id])
            }
            // the webhook was missed: its merged or closed notice is sent here instead
            if (pr) {
                await notifyPullRequestEnded({
                    sessions: written,
                    state: pr.status,
                    number: session.prNumber as number,
                    repoOwner: owner,
                    repoName: session.githubRepoName as string,
                    title: pr.title,
                })
            }
        })
    )
    if (changed) await invalidateUserRecentSessions(userId)
}

/** resolves when the promise ends or after ms, whichever comes first; never throws */
const settleWithin = async (promise: Promise<unknown>, ms: number): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
        promise.then(
            () => undefined,
            () => undefined
        ),
        new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ms)
        }),
    ])
    clearTimeout(timer)
}

/**
 * starts the refresh of stale pull requests, or joins the one of this user that runs, and
 * waits for it at most PULL_REQUEST_REFRESH_TIMING.waitMs. a refresh that hangs holds its
 * place at most lockMs, so the user's next read starts a new one. never throws
 */
const refreshPullRequestsForRead = async (data: RefreshStalePullRequests) => {
    const { userId } = data
    let running = runningPullRequestRefreshes.get(userId)
    if (!running) {
        const refresh = refreshStalePullRequests({ userId }).catch((error: unknown) => {
            console.error('[Session] could not refresh pull request states', error)
        })
        const held = settleWithin(refresh, PULL_REQUEST_REFRESH_TIMING.lockMs).finally(() => {
            // only this refresh's place: a newer one is not taken out
            if (runningPullRequestRefreshes.get(userId) === held) {
                runningPullRequestRefreshes.delete(userId)
            }
        })
        running = held
        runningPullRequestRefreshes.set(userId, held)
    }
    await settleWithin(running, PULL_REQUEST_REFRESH_TIMING.waitMs)
}

/** the pull requests list: one row per session that opened a pull request (#632) */
const getPullRequests = async (data: GetPullRequests) => {
    const { userId, filters } = data

    // only the first page asks the host: the next pages of the same list do not wait again
    const isFirstPage = !filters.cursor && (filters.page ?? 1) === 1
    if (isFirstPage) await refreshPullRequestsForRead({ userId })

    const [result, openCount] = await Promise.all([
        sessionRepository.findPullRequests(userId, filters),
        // the Open count read with the rows, so the switch never disagrees with them
        isFirstPage ? sessionRepository.countOpenPullRequests(userId) : null,
    ])
    return {
        pullRequests: result.rows.map((row) => ({
            sessionId: row.id,
            title: row.title || 'Untitled session',
            tags: row.tags,
            gitProvider: row.gitProvider,
            repo:
                joinRepoFullName(row.githubRepoOwner, row.githubRepoName) ??
                row.githubRepoName ??
                null,
            prNumber: row.prNumber as number,
            prState: toPullRequestState(row.prState),
            prTitle: row.prTitle ?? null,
            prUrl: webLinkOrNull(row.prUrl),
            // only the branch of the pull request: session.branch is the base branch
            prBranch: row.prBranch ?? null,
            additions: row.prAdditions ?? null,
            deletions: row.prDeletions ?? null,
            prOpenedAt: row.prOpenedAt ?? null,
            prMergedAt: row.prMergedAt ?? null,
            prClosedAt: row.prClosedAt ?? null,
            prUpdatedAt: row.prUpdatedAt ?? null,
            vmStatus: row.vmStatus,
            // the agent waits for an answer: Needs answer wins over Running (R1)
            needsAnswer: Boolean(row.pendingQuestionAt),
            sandboxStatus: row.sandboxStatus ?? null,
            isArchived: row.isArchived,
            archivedAt: row.archivedAt ?? null,
            pinnedAt: row.pinnedAt ?? null,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
        })),
        pagination: result.pagination,
        ...(openCount !== null ? { openCount } : {}),
    }
}

/** the checks state of these sessions changed: their lists read again, open ones at once */
const announceChecksChange = async (data: AnnounceChecksChange) => {
    const { sessions } = data
    const userIds = [...new Set(sessions.map((session) => session.userId))]
    await Promise.all(userIds.map((userId) => invalidateUserRecentSessions(userId)))
    await Promise.all(sessions.map((session) => announceSessionStatus({ sessionId: session.id })))
}

/**
 * A pull request changed on the host (the GitHub App webhook): every session that opened
 * it gets the new state, and the lists of their users are cleared.
 */
const applyPullRequestEvent = async (data: ApplyPullRequestEvent) => {
    const {
        gitProvider,
        repoId,
        repoOwner,
        repoName,
        number,
        state,
        title,
        additions,
        deletions,
        openedAt,
        mergedAt,
        closedAt,
        updatedAt,
        headSha,
    } = data

    // escaped: else "my_repo" also matches the pull request of "myXrepo"
    const byName: Prisma.SessionWhereInput = {
        githubRepoOwner: { equals: escapeLike(repoOwner), mode: 'insensitive' },
        githubRepoName: { equals: escapeLike(repoName), mode: 'insensitive' },
    }
    const sessions = await sessionRepository.updatePullRequestFields(
        {
            gitProvider,
            prNumber: number,
            // a row that saved the repository id matches only by it: a new repository with
            // the old name of a renamed one cannot change it. a row saved before the id was
            // kept matches by owner and name
            ...(repoId
                ? { OR: [{ githubRepoId: repoId }, { githubRepoId: null, ...byName }] }
                : { githubRepoId: null, ...byName }),
        },
        {
            // a renamed repository: the row follows the new owner and name
            ...(repoId ? { githubRepoOwner: repoOwner, githubRepoName: repoName } : {}),
            prState: state,
            prCheckedAt: new Date(),
            ...(title ? { prTitle: title } : {}),
            ...(additions !== undefined ? { prAdditions: additions } : {}),
            ...(deletions !== undefined ? { prDeletions: deletions } : {}),
            ...(openedAt ? { prOpenedAt: new Date(openedAt) } : {}),
            prUpdatedAt: updatedAt ? new Date(updatedAt) : new Date(),
            ...(mergedAt !== undefined ? { prMergedAt: toDateOrNull(mergedAt) } : {}),
            ...(closedAt !== undefined ? { prClosedAt: toDateOrNull(closedAt) } : {}),
        }
    )

    // the rows of the pull request: the newest pull request of a session follows its session,
    // an older one (a later run opened a new one) is matched the same way and written here
    await Promise.all(
        sessions.map((session) =>
            sessionRepository.saveNewestPullRequestRow(session.id).catch((error) => {
                console.error('[Session] could not save the pull request row', error)
            })
        )
    )
    const olderRows = await sessionRepository.updatePullRequestRows(
        {
            gitProvider,
            number,
            sessionId: { notIn: sessions.map((session) => session.id) },
            ...(repoId
                ? { OR: [{ repoId }, { repoId: null, session: byName }] }
                : { repoId: null, session: byName }),
        },
        {
            state,
            ...(title ? { title } : {}),
            ...(additions !== undefined ? { additions } : {}),
            ...(deletions !== undefined ? { deletions } : {}),
            ...(openedAt ? { openedAt: new Date(openedAt) } : {}),
            hostUpdatedAt: updatedAt ? new Date(updatedAt) : new Date(),
            ...(mergedAt !== undefined ? { mergedAt: toDateOrNull(mergedAt) } : {}),
            ...(closedAt !== undefined ? { closedAt: toDateOrNull(closedAt) } : {}),
        }
    )

    // "archive the session when the pull request merges" (#637): only when the state changes
    // to merged, so a later event of the same pull request leaves a session the user took
    // out of the archive. only the newest pull request of a session archives it
    if (state === 'merged') {
        await sessionRepository.archiveSessionsOnMerge(
            sessions
                .filter((session) => session.previousState !== 'merged')
                .map((session) => session.id)
        )
    }

    const userIds = [...new Set(sessions.map((session) => session.userId))]
    await Promise.all(userIds.map((userId) => invalidateUserRecentSessions(userId)))

    // a new head commit: the checks of the commit before say nothing about it (#672)
    if (headSha && sessions.length > 0) {
        const head = { number, sha: headSha, at: toEventTime(updatedAt) }
        const cleared = await sessionRepository.updatePullRequestChecks(
            { id: { in: sessions.map((session) => session.id) }, prNumber: number },
            (row) =>
                // a new pull request of the session since the read: not this one
                row.prNumber === number
                    ? applyHeadCommit(toChecksDetail(row.prChecksDetail, number), head)
                    : null
        )
        await announceChecksChange({ sessions: cleared })
    }

    // an older pull request of a session that merged or closed gets its notice too
    await notifyPullRequestEnded({
        sessions: [...sessions, ...olderRows],
        state,
        number,
        repoOwner,
        repoName,
        title,
    })
    return { updated: sessions.length + olderRows.length }
}

/**
 * A check suite started or finished on the head commit of pull requests (#672): each session
 * whose newest pull request is one of them keeps the state of its checks. A pull request
 * that no session opened changes nothing. An event of a commit that is no longer the head
 * changes nothing (applyCheckEvent).
 */
const applyPullRequestChecks = async (data: ApplyPullRequestChecks) => {
    const { gitProvider, repoId, repoOwner, repoName, numbers, headSha, suiteId, state, at } = data
    const time = toEventTime(at)

    // matched like the pull request state (applyPullRequestEvent): by the repository id
    // when the row saved one, else by owner and name, escaped
    const byName: Prisma.SessionWhereInput = {
        githubRepoOwner: { equals: escapeLike(repoOwner), mode: 'insensitive' },
        githubRepoName: { equals: escapeLike(repoName), mode: 'insensitive' },
    }
    const changed = await Promise.all(
        numbers.map((number) =>
            sessionRepository.updatePullRequestChecks(
                {
                    gitProvider,
                    prNumber: number,
                    ...(repoId
                        ? { OR: [{ githubRepoId: repoId }, { githubRepoId: null, ...byName }] }
                        : { githubRepoId: null, ...byName }),
                },
                (row) =>
                    // a new pull request of the session since the read: not this one
                    row.prNumber === number
                        ? applyCheckEvent(toChecksDetail(row.prChecksDetail, number), {
                              number,
                              headSha,
                              suiteId,
                              state,
                              at: time,
                          })
                        : null
            )
        )
    )
    const sessions = changed.flat()
    await announceChecksChange({ sessions })
    return { updated: sessions.length }
}

// under the recent list key, so every write that clears the list clears the counts too
const getSessionCounts = async (data: GetSessionCounts): Promise<SessionCounts> => {
    const { userId } = data
    const cacheKey = appCache.key('sessions', 'recent', userId, 'counts')
    return appCache.wrap(
        cacheKey,
        (counts) => (counts.running > 0 ? WORKING_LIST_CACHE_SECONDS : LIST_CACHE_SECONDS),
        () => sessionRepository.countSessions(userId)
    )
}

// the repositories and tags for the sort and filter menu (#641). under the recent list
// key too, so a new session, a tag change and a delete clear them with the list
const getSessionFacets = async (data: GetSessionFacets): Promise<SessionFacets> => {
    const { userId, hasPr = false } = data
    const cacheKey = appCache.key('sessions', 'recent', userId, hasPr ? 'facets-pr' : 'facets')
    return appCache.wrap(cacheKey, LIST_CACHE_SECONDS, async () =>
        toSessionFacets(await sessionRepository.findSessionFacets(userId, hasPr))
    )
}

const updateSessionTags = async (data: UpdateSessionTags) => {
    const { userId, sessionId, tags } = data
    const existing = await sessionRepository.findSessionById(sessionId, userId)
    if (!existing) throw new AppError('Session not found', 404)
    const singleTag = tags ? tags.slice(0, 1) : []
    // the same updatedAt, so a tag change does not move the session to the top of the list
    const updated = await sessionRepository.updateSession(sessionId, userId, {
        tags: singleTag,
        updatedAt: existing.updatedAt,
    })
    await invalidateUserRecentSessions(userId)
    return updated
}

// stops the agent runs, closes the sockets and queues the storage wipe of each session
const endSessionRuns = async (data: EndSessionRuns) => {
    const { sessionIds } = data

    for (const sessionId of sessionIds) {
        // the same stop as the stop button: a queued run reads the request when it starts,
        // an active run gets the interrupt
        try {
            await leaveStopRequest(sessionId, 'user')
            await publishEvent(interruptChannel(sessionId), { type: 'INTERRUPT', reason: 'user' })
        } catch (error) {
            console.warn('[Session] could not stop the run of a deleted session', error)
        }

        // the sockets leave only the rooms of this session. a socket is one browser tab,
        // shared with the user's notifications and other sessions, and a socket the
        // server disconnects does not connect again, so a disconnect cut every other tab
        try {
            const io = getIO()
            io.in(`session:${sessionId}`).socketsLeave(`session:${sessionId}`)
            io.in(`session_terminal:${sessionId}`).socketsLeave(`session_terminal:${sessionId}`)
        } catch (error) {
            console.warn('[Session] could not take sockets out of a deleted session', error)
        }
    }

    if (env.NODE_ENV === 'test' || sessionIds.length === 0) return

    const redisUrl =
        env.REDIS_URL || (env.NODE_ENV !== 'production' ? 'redis://localhost:6379' : undefined)
    if (!redisUrl) return

    let redis: Redis | null = null
    let storageWipeQueue: Queue | null = null
    try {
        redis = new Redis(redisUrl)
        storageWipeQueue = new Queue('storage_wipe', { connection: redis as any })
        for (const sessionId of sessionIds) {
            await storageWipeQueue.add(
                'wipe',
                { prefix: sessionPrefix(sessionId) },
                { attempts: 3, backoff: { type: 'exponential', delay: 1000 } }
            )
        }
    } catch (e) {
        console.warn('[Session] Failed to enqueue storage_wipe job:', e)
    } finally {
        if (storageWipeQueue) {
            await storageWipeQueue.close().catch(() => {
                // Intentionally swallowed: queue close error during deletion cleanup
            })
        }
        if (redis) {
            redis.disconnect()
        }
    }
}

const LIVE_SANDBOX_STATUSES = new Set(['STARTING', 'RUNNING', 'PAUSED'])

/**
 * Deletes the computers of these sessions and keeps the sessions (E1-A): the worker pushes
 * the work to the task branch first, and the next prompt starts a new computer with it.
 * A computer whose agent works, or that starts, is left alone. Never throws: a stop that
 * cannot be queued is tried again by the next daily sweep
 */
const deleteSessionComputers = async (data: DeleteSessionComputers) => {
    const { sessions } = data
    let queued = 0
    for (const session of sessions) {
        if (!session.vmId) continue
        if (
            session.sandboxStatus !== null &&
            !['PAUSED', 'RUNNING'].includes(session.sandboxStatus)
        )
            continue
        if (session.vmStatus && WORKING_VM_STATUSES.has(session.vmStatus)) continue
        try {
            await enqueueSandboxStop({
                sessionId: session.id,
                sandboxId: session.vmId,
                backup: true,
            })
            queued++
        } catch (error) {
            console.warn(`[Session] could not queue the computer delete of ${session.id}:`, error)
        }
    }
    return { queued }
}

// a computer this new may not be saved on its session yet
const STRAY_GRACE_MS = 60 * 60 * 1000

/**
 * E3, the daily sweep: deletes computers on E2B with this env's tag that no session holds
 * (the session was deleted, or a newer computer took its place). Computers of another env
 * on the same E2B key, and untagged ones, are never touched here
 */
const sweepStrayComputers = async (data: SweepStrayComputers) => {
    const { now = new Date(), tag = e2bEnvTag() } = data
    const computers = (await listE2bComputers({ tag })).filter(
        (computer) => now.getTime() - computer.startedAt.getTime() > STRAY_GRACE_MS
    )
    const owned = new Set(
        await sessionRepository.findOwnedVmIds(computers.map((computer) => computer.sandboxId))
    )
    let deleted = 0
    for (const computer of computers) {
        if (owned.has(computer.sandboxId)) continue
        try {
            await killE2bComputer(computer.sandboxId)
            deleted++
        } catch (error) {
            console.warn(`[Session] could not delete stray computer ${computer.sandboxId}:`, error)
        }
    }
    return { checked: computers.length, deleted }
}

/**
 * The daily sweep: a paused computer with no activity for IDLE_COMPUTER_DELETE_DAYS is
 * deleted, archived, pinned or merged alike. Its session stays
 */
const deleteIdleComputers = async (data: DeleteIdleComputers) => {
    const { before, limit = 500 } = data
    const sessions = await sessionRepository.findSessionsWithIdleComputer(before, limit)
    return deleteSessionComputers({ sessions })
}

/**
 * Queues a stop for each live sandbox of these sessions, before their rows go (delete, the
 * 30-day sweep, the 90-day account purge). Throws when a stop cannot be queued
 */
const queueSandboxStops = async (data: QueueSandboxStops) => {
    const { sessions } = data
    // a row without a sandbox status is from before that column: stop it to be safe
    let queued = 0
    for (const { id, vmId, sandboxStatus } of sessions) {
        if (!vmId) continue
        if (sandboxStatus !== null && !LIVE_SANDBOX_STATUSES.has(sandboxStatus)) continue
        await enqueueSandboxStop({ sessionId: id, sandboxId: vmId })
        queued += 1
    }
    return queued
}

/**
 * Stops every run and live sandbox of a user and keeps the sessions. Delete account uses
 * it, so nothing runs or costs money after the account is gone.
 */
const stopAllSessions = async (data: StopAllSessions) => {
    const { userId } = data

    const sessions = await sessionRepository.findSessionsForDeleteAll(userId)
    if (sessions.length === 0) {
        return { sandboxesStopped: 0 }
    }

    let sandboxesStopped: number
    try {
        sandboxesStopped = await queueSandboxStops({ sessions })
    } catch (error) {
        console.error('[Session] could not queue sandbox stops:', error)
        throw new AppError('could not stop the sandboxes. try again', 503)
    }

    await endSessionRuns({ sessionIds: sessions.map((session) => session.id) })
    return { sandboxesStopped }
}

/**
 * The daily sweep: sessions archived before the date go (see findSessionsArchivedBefore
 * for the ones that stay), with every file they keep in storage (the workspace, the assets and the files sent with prompts are all under
 * sessions/<id>/). A session whose files cannot be removed stays for the next day.
 */
const purgeExpiredSessions = async (data: PurgeExpiredSessions) => {
    const { before, batchSize = 200 } = data

    let deleted = 0
    // ids that failed this run: the next batch skips them, so the loop ends
    const failed = new Set<string>()
    for (;;) {
        const sessions = (
            await sessionRepository.findSessionsArchivedBefore(before, batchSize + failed.size)
        ).filter((session) => !failed.has(session.id))
        if (sessions.length === 0) break

        const removed: string[] = []
        for (const session of sessions) {
            const sessionId = session.id
            try {
                // E2: the computer goes first, or it stays on E2B with nothing to find it by
                await queueSandboxStops({ sessions: [session] })
                await deletePrefix(sessionPrefix(sessionId))
                removed.push(sessionId)
            } catch (error) {
                failed.add(sessionId)
                console.warn(`[Session] could not remove the files of session ${sessionId}:`, error)
            }
        }
        if (removed.length === 0) break
        const { count } = await sessionRepository.deleteSessionsArchivedBefore({
            sessionIds: removed,
            before,
        })
        deleted += count
    }
    return { deleted, failed: failed.size }
}

const deleteAllSessions = async (data: DeleteAllSessions) => {
    const { userId } = data

    const sessions = await sessionRepository.findSessionsForDeleteAll(userId)
    if (sessions.length === 0) {
        return { deleted: 0, sandboxesStopped: 0 }
    }

    let sandboxesStopped: number
    try {
        sandboxesStopped = await queueSandboxStops({ sessions })
    } catch (error) {
        // nothing is deleted while a sandbox may still run and cost money
        console.error('[Session] could not queue sandbox stops:', error)
        throw new AppError('could not stop the sandboxes, nothing was deleted. try again', 503)
    }

    const sessionIds = sessions.map((session) => session.id)
    await endSessionRuns({ sessionIds })
    // the files sent with prompts (#634) go now; their rows go with the sessions
    await attachmentService.deleteSessionFiles({ sessionIds })
    await artifactService.deleteSessionArtifacts({ sessionIds })
    const { count } = await sessionRepository.deleteSessionsByIds({ userId, sessionIds })
    await invalidateUserRecentSessions(userId)

    return { deleted: count, sandboxesStopped }
}

const deleteSession = async (data: DeleteSession) => {
    const { userId, sessionId } = data

    const owner = await sessionRepository.findSessionOwner(sessionId)
    // another user's session reads as missing, like every other session route, so a
    // delete does not tell which session ids exist
    if (!owner || owner.userId !== userId) {
        throw new AppError('Session not found', 404)
    }

    // like delete all: the sandbox stops first, so it does not run on without its session
    try {
        await queueSandboxStops({ sessions: [owner] })
    } catch (error) {
        console.error('[Session] could not queue the sandbox stop:', error)
        throw new AppError(
            'could not stop the sandbox, the session was not deleted. try again',
            503
        )
    }

    await endSessionRuns({ sessionIds: [sessionId] })
    // the files sent with prompts (#634) go now; their rows go with the session
    await attachmentService.deleteSessionFiles({ sessionIds: [sessionId] })
    await artifactService.deleteSessionArtifacts({ sessionIds: [sessionId] })

    await sessionRepository.deleteSession(sessionId)
    await invalidateUserRecentSessions(userId)

    return { message: 'session deleted successfully' }
}

const disconnectSession = async (data: DisconnectSession) => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    // Client tab disconnects do not pause or terminate running containers.
    // Preserving background execution.
    return { message: 'Disconnect acknowledged. Background execution continues.' }
}

// one activity write per session per 30 seconds is enough for the 10 minute idle window
const PREVIEW_TOUCH_THROTTLE_MS = 30 * 1000
const lastPreviewTouch = new Map<string, number>()

const touchPreviewActivity = async (data: TouchPreviewActivity) => {
    const { sessionId } = data
    const now = Date.now()
    if (now - (lastPreviewTouch.get(sessionId) ?? 0) < PREVIEW_TOUCH_THROTTLE_MS) return
    lastPreviewTouch.set(sessionId, now)
    await sessionRepository.touchSandboxActivity(sessionId)
}

/**
 * The open preview pings this. The preview frame talks to E2B directly, so without it
 * a sandbox someone is looking at would be paused as idle (#624 part 4).
 */
const recordPreviewActivity = async (data: RecordPreviewActivity) => {
    const { userId, sessionId } = data
    const owner = await sessionRepository.findSessionOwner(sessionId)
    if (!owner || owner.userId !== userId) {
        throw new AppError('Session not found', 404)
    }
    await touchPreviewActivity({ sessionId })
    return { sessionId }
}

const proxyPreview = async (data: ProxyPreview) => {
    const { userId, sessionId, port, reqPath } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    // a preview request is sandbox activity: it keeps the sandbox from the idle pause
    await touchPreviewActivity({ sessionId })

    let targetHost = `session-${sessionId}-${port}.preview.trydecember.com`
    if (session.vmId && !session.vmId.startsWith('mock-')) {
        targetHost = `${port}-${session.vmId}.e2b.dev`
    }

    const normalizedPath = reqPath ? (reqPath.startsWith('/') ? reqPath : `/${reqPath}`) : '/'
    const previewUrl = `https://${targetHost}${normalizedPath}`

    return {
        previewUrl,
        port,
        targetHost,
        headers: {
            // the route needs the user's sign-in; it sends no CORS headers of its own
            'X-Forwarded-Host': targetHost,
        },
    }
}

const streamSearchResponse = async (data: StreamSearchResponse) => {
    const { userId, sessionId, prompt, messageHistory, res, signal } = data

    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }
    // a coding session talks to its agent; a search answer there would mix into its chat
    // and be charged as search
    if (session.type !== 'SEARCH') {
        throw new AppError('Search works only in a search session', 400)
    }

    const hasBalance = await usageService.hasMinimumBalance({
        userId,
        minBalanceInCents: 1,
    })
    if (!hasBalance) {
        throw new AppError(
            `Insufficient credits in December Wallet. Please add credits at ${billingUrl()} to continue using Search.`,
            402
        )
    }

    const existingMessages = await prisma.message.findMany({
        where: { sessionId },
        orderBy: { sequence: 'asc' },
    })

    // locked, so prompts sent at once each get their own sequence
    await sessionRepository.appendMessage({ sessionId, role: 'USER', content: prompt })

    if (!session.title || session.title === 'New Session' || session.title === 'Untitled Session') {
        const titleSnippet = prompt.length > 50 ? prompt.slice(0, 47) + '...' : prompt
        await sessionRepository
            .updateSession(sessionId, userId, { title: titleSnippet })
            .catch(() => {
                // Intentionally swallowed: optional title update fallback
            })
    }

    const llmMessages: import('@december/providers').Message[] = []
    if (messageHistory && messageHistory.length > 0) {
        for (const msg of messageHistory) {
            llmMessages.push({
                role:
                    msg.role === 'assistant'
                        ? 'assistant'
                        : msg.role === 'system'
                          ? 'system'
                          : 'user',
                content: msg.content,
            })
        }
    } else {
        for (const msg of existingMessages) {
            llmMessages.push({
                role:
                    msg.role === 'ASSISTANT'
                        ? 'assistant'
                        : msg.role === 'SYSTEM'
                          ? 'system'
                          : 'user',
                content: msg.content,
            })
        }
    }

    if (llmMessages.length === 0 || llmMessages[llmMessages.length - 1]?.content !== prompt) {
        llmMessages.push({
            role: 'user',
            content: prompt,
        })
    }

    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    if (typeof (res as any).flushHeaders === 'function') {
        ;(res as any).flushHeaders()
    }

    // December Search runs on December credits: Claude Haiku 5.5
    const requestedModel = WALLET_HELPER_MODEL
    const systemPrompt =
        'You are December Search, a helpful, precise, and fast AI assistant. First, briefly reason inside <thought>...</thought> tags about what the user is asking and how best to answer. Then, provide concise, clear, and direct answers formatted in GitHub-flavored Markdown without horizontal divider lines (do not use ---). When providing code, use markdown code blocks with the appropriate language identifier.'

    let fullAssistantContent = ''
    let usageInfo: {
        inputTokens: number
        outputTokens: number
        totalTokens: number
        cacheWriteTokens?: number
        cacheReadTokens?: number
    } | null = null

    try {
        const { provider, model } = cliDispatcher.resolveServerProvider(requestedModel)
        const stream = provider.stream(
            llmMessages,
            undefined,
            systemPrompt,
            { model, thinkingLevel: 'low' },
            signal
        )

        for await (const chunk of stream) {
            if (chunk.type === 'text') {
                fullAssistantContent += chunk.text
                res.write(
                    `event: token\ndata: ${JSON.stringify({ token: chunk.text, text: chunk.text })}\n\n`
                )
            } else if (chunk.type === 'thinking_delta') {
                res.write(
                    `event: thought\ndata: ${JSON.stringify({ thought: chunk.text, text: chunk.text })}\n\n`
                )
            } else if (chunk.type === 'usage') {
                const tokens = readUsageTokens(chunk)
                usageInfo = {
                    ...tokens,
                    totalTokens:
                        tokens.inputTokens +
                        tokens.cacheWriteTokens +
                        tokens.cacheReadTokens +
                        tokens.outputTokens,
                }
            }
        }

        if (!usageInfo) {
            const inputChars =
                llmMessages.reduce((acc, m) => acc + (m.content ? m.content.length : 0), 0) +
                systemPrompt.length
            const outputChars = fullAssistantContent.length
            const inputTokens = Math.max(1, Math.ceil(inputChars / 4))
            const outputTokens = Math.max(1, Math.ceil(outputChars / 4))
            usageInfo = {
                inputTokens,
                outputTokens,
                totalTokens: inputTokens + outputTokens,
            }
        }

        // after another prompt of the same session, when two were sent at once
        const assistantMessageSequence = await sessionRepository.appendMessage({
            sessionId,
            role: 'ASSISTANT',
            content: fullAssistantContent,
        })

        const calculatedCost = usageService.calculateGenerationCost({
            modelName: requestedModel,
            inputTokens: usageInfo.inputTokens,
            outputTokens: usageInfo.outputTokens,
            cacheWriteTokens: usageInfo.cacheWriteTokens,
            cacheReadTokens: usageInfo.cacheReadTokens,
        })

        await usageService
            .recordUsageEvent({
                userId,
                sessionId,
                model: requestedModel,
                inputTokens: usageInfo.inputTokens,
                outputTokens: usageInfo.outputTokens,
                totalTokens: usageInfo.totalTokens,
                cacheWriteTokens: usageInfo.cacheWriteTokens,
                cacheReadTokens: usageInfo.cacheReadTokens,
                externalRequestId: `search-${sessionId}-${assistantMessageSequence}`,
                metadata: {
                    type: 'search',
                    sessionId,
                },
            })
            .catch((e) => {
                console.error('[Search Usage Record Error]:', e)
            })

        res.write(
            `event: done\ndata: ${JSON.stringify({
                inputTokens: usageInfo.inputTokens,
                outputTokens: usageInfo.outputTokens,
                totalTokens: usageInfo.totalTokens,
                costInCents: calculatedCost,
            })}\n\n`
        )
    } catch (err: any) {
        console.error('[Search Stream Error]:', err)
        // the log has the details; the client gets a plain line, never database or
        // provider error text
        const message = 'The answer could not be finished. Try again.'
        if (!res.headersSent) {
            throw new AppError(message, 500)
        } else {
            res.write(`event: error\ndata: ${JSON.stringify({ error: message, message })}\n\n`)
        }
    } finally {
        if (!res.writableEnded) {
            res.end()
        }
    }
}

const getSessionMessages = async (data: GetSessionMessages) => {
    const { userId, sessionId, beforeSequence, limit } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    const messages = await sessionRepository.findMessagesBySessionId({
        sessionId,
        beforeSequence,
        limit,
    })
    // the files sent with each prompt (#634)
    const filesByMessage = await attachmentService.getSessionAttachments({ sessionId })
    return messages.map((message) =>
        filesByMessage[message.id]
            ? { ...message, attachments: filesByMessage[message.id] }
            : message
    )
}

const getSessionDiff = async (data: GetSessionDiff) => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    try {
        const redis = getSessionRedis()
        if (redis) {
            const cached = await redis.get(`session_git_diff:${sessionId}`)
            if (cached) {
                const parsed = JSON.parse(cached)
                return {
                    gitStatus: parsed.gitStatus ?? '',
                    gitDiff: parsed.gitDiff ?? '',
                    // when the worker read it; an empty diff with a time has no changes
                    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null,
                }
            }
        }
    } catch {
        // Intentionally swallowed: Redis retrieval fallback for git diff
    }

    return {
        gitStatus: '',
        gitDiff: '',
        updatedAt: null,
    }
}

/** one file of the workspace, read from the session machine (the /open command) */
const getSessionFileContent = async (
    data: GetSessionFileContent
): Promise<WorkspaceFileContent> => {
    const { userId, sessionId, path } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    const cleanPath = path.replace(/^\/+/, '')
    const hasMachine =
        session.vmId && (session.sandboxStatus === 'RUNNING' || session.sandboxStatus === 'PAUSED')
    if (!hasMachine) {
        throw new AppError('This session has no machine. Send a message to start one.', 409)
    }

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: READ_WORKSPACE_FILE_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not read ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not read the file from the session machine.', 502)
    }
    // a file that is gone (or links outside /workspace) is an error, never an empty file:
    // the Editor showed such a file as blank
    const head = stdout.split('\n', 1)[0]?.trim() ?? ''
    if (head === 'missing') {
        throw new AppError(
            'This file is not there. It was deleted, or it links outside the project.',
            404
        )
    }
    if (!/^\d+$/.test(head)) {
        console.warn(`[Session] unexpected read output for ${cleanPath} in session ${sessionId}`)
        throw new AppError('Could not read the file from the session machine.', 502)
    }
    return parseWorkspaceFileRead({ path: cleanPath, stdout })
}

/**
 * one picture of the workspace for the Editor's image view (FL1): the same read rules as
 * getSessionFileContent (a paused machine is woken), the whole file in base64
 */
const getSessionPicture = async (data: GetSessionPicture): Promise<WorkspacePicture> => {
    const { userId, sessionId, path } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    const cleanPath = path.replace(/^\/+/, '')
    const mime = pictureMimeType(cleanPath)
    if (!mime) {
        throw new AppError('This file is not a picture', 400)
    }
    const hasMachine =
        session.vmId && (session.sandboxStatus === 'RUNNING' || session.sandboxStatus === 'PAUSED')
    if (!hasMachine) {
        throw new AppError('This session has no machine. Send a message to start one.', 409)
    }

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: READ_WORKSPACE_PICTURE_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath },
            timeoutMs: Math.max(env.WORKSPACE_FILE_READ_TIMEOUT_MS, 30_000),
        }))
    } catch (error) {
        console.warn(`[Session] could not read ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not read the file from the session machine.', 502)
    }
    const read = parseWorkspacePictureRead(stdout)
    if (read.kind === 'missing') {
        throw new AppError('This file is not there', 404)
    }
    if (read.kind === 'tooBig') {
        throw new AppError(`The picture is over ${MAX_PICTURE_BYTES / 1024 / 1024} MB`, 413)
    }
    return { path: cleanPath, size: read.size, mime, base64: read.base64 }
}

/**
 * the session machine a file write goes to: the owner's session, with a running machine.
 * a paused one is not woken
 */
const findWritableMachine = async (data: FindWritableMachine): Promise<{ vmId: string }> => {
    const { userId, sessionId, pausedMessage = 'The computer is paused. Resume it to save.' } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }
    const hasMachine =
        session.vmId && (session.sandboxStatus === 'RUNNING' || session.sandboxStatus === 'PAUSED')
    if (!hasMachine || !session.vmId) {
        throw new AppError('This session has no machine. Send a message to start one.', 409)
    }
    if (session.sandboxStatus === 'PAUSED') {
        throw new AppError(pausedMessage, 409)
    }
    return { vmId: session.vmId }
}

/**
 * some lines of a workspace file, for the hidden lines of the Changes tab (#659). a paused
 * machine is not woken
 */
const getSessionFileLines = async (data: GetSessionFileLines): Promise<WorkspaceFileLines> => {
    const { userId, sessionId, path, from, to } = data
    const session = await findWritableMachine({
        userId,
        sessionId,
        pausedMessage: 'The computer is paused. Resume it to see more lines.',
    })
    const cleanPath = path.replace(/^\/+/, '')

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: READ_WORKSPACE_FILE_LINES_SCRIPT,
            envs: {
                ROOT: '/workspace',
                FILE_PATH: cleanPath,
                FROM: String(from),
                TO: String(to),
            },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not read ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not read the file from the session machine.', 502)
    }
    const read = parseWorkspaceFileLines({ path: cleanPath, from, to, stdout })
    if (read === 'missing') {
        throw new AppError(
            'This file is not there. It was deleted, or it links outside the project.',
            404
        )
    }
    if (read === 'tooBig') {
        throw new AppError('These lines are too large to show.', 413)
    }
    if (!read) {
        console.warn(`[Session] unexpected read output for ${cleanPath} in session ${sessionId}`)
        throw new AppError('Could not read the file from the session machine.', 502)
    }
    return read
}

/** the workspace changed with no run: the worker reads the session's diff again */
const requestDiffRefresh = async (data: RequestDiffRefresh): Promise<void> => {
    const { sessionId } = data
    try {
        await getSessionRedis()?.publish(diffRefreshChannel(sessionId), '{}')
    } catch (error) {
        // the file is written; the diff is read again in the next run
        console.warn('[Session] could not ask for a new diff', error)
    }
}

/** saves the Editor tab's text over a file of the workspace in the session machine */
const saveSessionFile = async (data: SaveSessionFile): Promise<SavedWorkspaceFile> => {
    const { userId, sessionId, path, content, create, executable } = data
    const session = await findWritableMachine({ userId, sessionId })
    const cleanPath = path.replace(/^\/+/, '')

    const size = Buffer.byteLength(content, 'utf8')
    if (size > MAX_OPEN_FILE_BYTES) {
        throw new AppError('This file is too big to save here.', 413)
    }

    const tmpPath = `/tmp/december-save-${randomUUID()}`
    let stdout: string
    try {
        await writeSandboxFile({ sandboxId: session.vmId, path: tmpPath, content })
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: WRITE_WORKSPACE_FILE_SCRIPT,
            envs: {
                ROOT: '/workspace',
                FILE_PATH: cleanPath,
                TMP: tmpPath,
                ...(create ? { CREATE: '1' } : {}),
                ...(create && executable ? { EXECUTABLE: '1' } : {}),
            },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not save ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not save the file to the session machine.', 502)
    }
    if (hasWorkspaceScriptLine(stdout, 'exists')) {
        throw new AppError('A file with this name is already there.', 409)
    }
    if (!isWorkspaceFileSaved(stdout)) {
        throw new AppError('Could not save this path.', 400)
    }
    await requestDiffRefresh({ sessionId })
    return { path: cleanPath, size }
}

/** deletes one file of the workspace in the session machine (the Editor's Explorer) */
const deleteSessionFile = async (data: DeleteSessionFile): Promise<{ path: string }> => {
    const { userId, sessionId, path } = data
    const session = await findWritableMachine({ userId, sessionId })
    const cleanPath = path.replace(/^\/+/, '')

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: DELETE_WORKSPACE_FILE_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not delete ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not delete the file on the session machine.', 502)
    }
    if (!hasWorkspaceScriptLine(stdout, 'deleted')) {
        throw new AppError('Could not delete this path.', 400)
    }
    await requestDiffRefresh({ sessionId })
    return { path: cleanPath }
}

/** renames or moves one file of the workspace in the session machine (the Explorer) */
const renameSessionFile = async (data: RenameSessionFile): Promise<RenamedWorkspaceFile> => {
    const { userId, sessionId, from, to } = data
    const session = await findWritableMachine({ userId, sessionId })
    const cleanFrom = from.replace(/^\/+/, '')
    const cleanTo = to.replace(/^\/+/, '')

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: RENAME_WORKSPACE_FILE_SCRIPT,
            envs: { ROOT: '/workspace', FROM_PATH: cleanFrom, TO_PATH: cleanTo },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not rename ${cleanFrom} in session ${sessionId}:`, error)
        throw new AppError('Could not rename the file on the session machine.', 502)
    }
    if (hasWorkspaceScriptLine(stdout, 'exists')) {
        throw new AppError('A file with this name is already there.', 409)
    }
    if (!hasWorkspaceScriptLine(stdout, 'renamed')) {
        throw new AppError('Could not rename this path.', 400)
    }
    return { from: cleanFrom, to: cleanTo }
}

/** makes one folder (and the folders above it) of the workspace (the Explorer, FL3) */
const createSessionFolder = async (data: SessionFolderRequest): Promise<{ path: string }> => {
    const { userId, sessionId, path } = data
    const session = await findWritableMachine({ userId, sessionId })
    const cleanPath = toFolderPath(path)

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: MAKE_WORKSPACE_FOLDER_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath },
            timeoutMs: env.WORKSPACE_FILE_READ_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[Session] could not make ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not make the folder on the session machine.', 502)
    }
    if (hasWorkspaceScriptLine(stdout, 'exists')) {
        throw new AppError('That name is taken', 409)
    }
    if (!hasWorkspaceScriptLine(stdout, 'made')) {
        throw new AppError('Could not make a folder at this path.', 400)
    }
    return { path: cleanPath }
}

/** deletes one folder of the workspace and everything in it (the Explorer, FL3) */
const deleteSessionFolder = async (data: SessionFolderRequest): Promise<{ path: string }> => {
    const { userId, sessionId, path } = data
    const session = await findWritableMachine({ userId, sessionId })
    const cleanPath = toFolderPath(path)

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: DELETE_WORKSPACE_FOLDER_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath },
            timeoutMs: Math.max(env.WORKSPACE_FILE_READ_TIMEOUT_MS, 60_000),
        }))
    } catch (error) {
        console.warn(`[Session] could not delete ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not delete the folder on the session machine.', 502)
    }
    if (hasWorkspaceScriptLine(stdout, 'deleted')) {
        return { path: cleanPath }
    }
    if (hasWorkspaceScriptLine(stdout, 'notfolder')) {
        throw new AppError('This is not a folder.', 400)
    }
    if (hasWorkspaceScriptLine(stdout, 'refused')) {
        throw new AppError('This folder can not be changed here.', 400)
    }
    throw new AppError('This folder is not there.', 404)
}

/**
 * formats the text of an Editor tab with the project's formatter (LS4). the file is not
 * written: the web puts the text back in the tab
 */
const formatSessionFile = async (data: FormatSessionFile): Promise<FormattedWorkspaceFile> => {
    const { userId, sessionId, path, content } = data
    const session = await findWritableMachine({
        userId,
        sessionId,
        pausedMessage: 'The computer is paused. Resume it to see this.',
    })
    const cleanPath = cleanWorkspacePath(path)
    if (!cleanPath) {
        throw new AppError('This path is not valid.', 400)
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_OPEN_FILE_BYTES) {
        throw new AppError('This file is too big to format here.', 413)
    }

    const tmpPath = `/tmp/december-format-${randomUUID()}`
    let stdout: string
    try {
        await writeSandboxFile({ sandboxId: session.vmId, path: tmpPath, content })
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: session.vmId,
            sessionId,
            command: FORMAT_WORKSPACE_FILE_SCRIPT,
            envs: { ROOT: '/workspace', FILE_PATH: cleanPath, TMP: tmpPath },
            timeoutMs: (FORMAT_TIMEOUT_SECONDS + 15) * 1000,
        }))
    } catch (error) {
        console.warn(`[Session] could not format ${cleanPath} in session ${sessionId}:`, error)
        throw new AppError('Could not format the file on the session machine.', 502)
    }
    const result = parseFormatOutput(stdout)
    if (result.kind === 'none') {
        throw new AppError('No formatter for this file', 422)
    }
    if (result.kind === 'broken') {
        throw new AppError('Could not format the file on the session machine.', 502)
    }
    if (result.kind === 'failed') {
        throw new AppError(result.message, 422)
    }
    return { path: cleanPath, content: result.content, formatter: result.formatter }
}

const getSessionPullRequests = async (
    data: GetSessionPullRequests
): Promise<SessionPullRequests> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionForPullRequest(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    const [pullRequest, rows] = await Promise.all([
        readSessionPullRequest({ session }),
        sessionRepository.findSessionPullRequestRows(sessionId),
    ])
    // every pull request the session opened, the newest (the one above) first
    const pullRequests = mergeSessionPullRequests({
        rows,
        newest: pullRequest,
        sessionTitle: session.title,
    })
    // a branch a run pushed with no pull request yet: the web shows "Create pull request"
    const pushedBranch = pullRequest ? null : readPushedBranch(session.settings?.config)
    const hasRepository = Boolean(session.githubRepoOwner && session.githubRepoName)
    return {
        pullRequest,
        pullRequests,
        pushedBranch,
        pullRequestAsked: isPullRequestAsked({
            config: session.settings?.config,
            hasRepository,
            vmStatus: session.vmStatus,
            pullRequests,
        }),
        hasRepository,
    }
}

/** the pull request of the session: the worker's cache of the last run, or the saved one */
const readSessionPullRequest = async (
    data: ReadSessionPullRequest
): Promise<SessionPullRequest | null> => {
    const { session } = data
    const saved = toSavedPullRequest(session)

    try {
        const redis = getSessionRedis()
        if (redis) {
            const cached = await redis.get(`session_pull_requests:${session.id}`)
            if (cached) {
                const parsed = JSON.parse(cached)
                const pullRequest: SessionPullRequest | null = parsed.pullRequest ?? parsed
                return pickSessionPullRequest({
                    cached: pullRequest,
                    saved,
                    savedPrTitle: session.prTitle,
                    gitProvider: session.gitProvider,
                })
            }
        }
    } catch (error) {
        // the saved pull request below still answers
        console.warn('[Session] could not read the cached pull request', error)
    }

    // the cache is gone (it is not kept for ever): the pull request saved on the session
    return saved
}

/**
 * "Create pull request" on a session whose branch a run already pushed. It opens the pull
 * request through the git host with the rules the worker uses at the end of a run (the
 * author setting, the GitHub App first, draft), with no run and no sandbox. The session
 * keeps the pull request, and `openPullRequest` is turned on so later runs update it.
 */
const createSessionPullRequest = async (
    data: CreateSessionPullRequest
): Promise<CreatedSessionPullRequest> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionForPullRequest(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    // one pull request for each session: the one it has is the answer
    const existing = toSavedPullRequest(session)
    if (existing) {
        return { pullRequest: existing, created: false }
    }

    const branch = readPushedBranch(session.settings?.config)
    const repoOwner = session.githubRepoOwner
    const repoName = session.githubRepoName
    if (!branch || !isValidBranchName(branch) || !repoOwner || !repoName) {
        throw new AppError('This session has no pushed branch.', 409)
    }

    const gitProvider = session.gitProvider
    const host = toGitHostName(gitProvider)
    const repoPath = `${repoOwner}/${repoName}`
    const prSettings = toPullRequestSettings(
        await sessionRepository.findPullRequestSettingsRow(userId)
    )
    const userToken = await resolvePullRequestUserToken({
        userId,
        gitProvider,
        owner: repoOwner,
        name: repoName,
    })
    const appToken =
        wantsAppToken({ prAuthor: prSettings.prAuthor, provider: gitProvider }) &&
        env.GITHUB_APP_ID &&
        env.GITHUB_APP_PRIVATE_KEY
            ? await createRepoInstallationToken({
                  appId: env.GITHUB_APP_ID,
                  privateKey: env.GITHUB_APP_PRIVATE_KEY,
                  repoPath,
              })
            : null
    const tokens = pickPullRequestTokens({
        prAuthor: prSettings.prAuthor,
        provider: gitProvider,
        userToken,
        appToken,
    })
    if (tokens.length === 0) {
        throw new AppError(`Connect ${host} to open the pull request.`, 400)
    }

    // the base is the session's branch; with none, the repo's default branch (never a guess)
    const repoRead =
        session.branch || gitProvider !== 'GITHUB'
            ? null
            : await readGithubRepo({ owner: repoOwner, name: repoName, token: tokens[0] ?? null })
    const base = session.branch || (repoRead?.state === 'found' ? repoRead.defaultBranch : null)
    if (!base) {
        throw new AppError(`Could not read the base branch of ${repoPath}. Try again.`, 502)
    }

    const { title, body } = toPullRequestText({ sessionTitle: session.title, branch })
    const opened = await openPullRequestWithTokens({
        provider: getGitProvider(gitProvider),
        tokens,
        repoPath,
        title,
        head: branch,
        base,
        body,
        draft: prSettings.prDraft,
        onRefused: (error) => {
            console.error('[Session] the git host refused the pull request', error)
        },
    })
    if (!opened) {
        throw new AppError(`${host} did not open the pull request. Try again.`, 502)
    }

    const saved = await sessionRepository.savePullRequest(
        sessionId,
        toSavedPullRequestFields({
            pullRequest: opened.pullRequest,
            provider: gitProvider,
            branch,
            fallbackTitle: title,
        }),
        session.settings?.config
    )
    // the row of this pull request in the list of the session's pull requests
    await sessionRepository.saveNewestPullRequestRow(sessionId, {
        baseRef: base,
        changedFiles: opened.pullRequest.changedFiles ?? null,
    })
    await invalidateUserRecentSessions(userId)

    const pullRequest = toSavedPullRequest(saved)
    if (!pullRequest) {
        throw new AppError(`${host} did not open the pull request. Try again.`, 502)
    }
    return { pullRequest, created: true }
}

/** Start without repo: the session forgets its repo, so the next run starts with none */
const clearSessionRepo = async (data: ClearSessionRepo): Promise<{ ok: true }> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRepo({ sessionId, userId })
    if (!session) throw new AppError('Session not found', 404)
    if (session.prNumber !== null) {
        throw new AppError('This session has a pull request. Its repository stays.', 409)
    }
    const changed = await sessionRepository.clearSessionRepo(sessionId)
    if (changed === 0) {
        throw new AppError('This session has a pull request. Its repository stays.', 409)
    }
    await invalidateUserRecentSessions(userId)
    return { ok: true }
}

// Retry push: one queued push for each session in this window
const PUSH_WORK_INTERVAL_SECONDS = 30

/** Retry push: the worker pushes the saved work of the session again, at most every 30 s */
const queuePushWork = async (data: QueuePushWork): Promise<{ ok: true }> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRepo({ sessionId, userId })
    if (!session) throw new AppError('Session not found', 404)
    if (!session.githubRepoOwner || !session.githubRepoName) {
        throw new AppError('This session has no repository.', 409)
    }
    if (!(await claimOnce(`push-work:${sessionId}`, PUSH_WORK_INTERVAL_SECONDS))) {
        throw new AppError('A push just started. Try again in a moment.', 429)
    }
    await enqueueJob('push_work', { taskType: 'push_work', sessionId, userId })
    return { ok: true }
}

/** the user's own token on the git host, or null when the host is not connected */
const resolvePullRequestUserToken = async (
    data: ResolvePullRequestUserToken
): Promise<string | null> => {
    const { userId, gitProvider, owner, name } = data
    // the user's own GitHub App installation first, then the legacy token; GitLab's own
    // sign-in. never the install of another account (S2)
    return platformService
        .resolveRepoToken({ userId, gitProvider, owner, name })
        .catch((error: unknown) => {
            // not connected, or the sign-in could not be renewed: no token of the user
            if (error instanceof AppError) return null
            throw error
        })
}

const getSessionPreviewPort = async (
    data: GetSessionPreviewPort
): Promise<SessionPreviewPortResult> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    let port: number | null = null
    let ports: number[] = []
    let previewUrl: string | null = null
    let seen: number[] = []

    const redis = getSessionRedis()
    if (redis) {
        try {
            // a port of the sandbox itself (e.g. E2B's 49983), saved before those were
            // skipped, is not the app: readSavedPreviewPort drops it
            const [savedRaw, seenRaw] = await redis.mget(
                `session_preview_port:${sessionId}`,
                seenPortsKey(sessionId)
            )
            const saved = readSavedPreviewPort(savedRaw)
            port = saved.port
            ports = saved.ports
            previewUrl = saved.previewUrl
            seen = readSeenPorts(seenRaw).filter((value) => !SANDBOX_OWN_PORTS.includes(value))
        } catch {
            // Intentionally swallowed: Redis offline fallback handled
        }
    }

    if (!port) {
        port = runtimeService.getSessionListeningPort({ sessionId })
    }

    if (port && !previewUrl) {
        let targetHost = `session-${sessionId}-${port}.preview.trydecember.com`
        if (session.vmId && !session.vmId.startsWith('mock-')) {
            targetHost = `${port}-${session.vmId}.e2b.dev`
        }
        previewUrl = `https://${targetHost}/`
    }

    return {
        sessionId,
        port,
        ports,
        previewUrl,
        // G4: the ⋯ menu shows a port that stopped greyed, as not running
        apps: toAppPorts({
            running: port && !ports.includes(port) ? [port, ...ports] : ports,
            seen,
        }),
    }
}

const submitQuestionAnswer = async (data: SubmitQuestionAnswer) => {
    const { userId, sessionId, questionId, answer } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    // a session paused at a spend limit: the answer goes to the server, not to the agent
    // an answer to another question card (an older agent question) goes to the agent
    if (session.limitQuestionKind && isLimitQuestionId(questionId)) {
        return answerLimitQuestion({ userId, sessionId, questionId, answer })
    }

    const redis = getSessionRedis()
    if (redis) {
        const payload = JSON.stringify({
            sessionId,
            questionId,
            answer,
            answeredAt: Date.now(),
        })
        await redis.publish(`session_question_answer:${sessionId}`, payload).catch(() => {
            // Intentionally swallowed: Redis answer publish fallback
        })
        await redis.del(`session_pending_question:${sessionId}`).catch(() => {
            // Intentionally swallowed: Redis pending question cleanup fallback
        })
    }
    await clearPendingQuestion({ userId, sessionId })

    return {
        success: true,
        sessionId,
        questionId,
        answer,
    }
}

/** the worker asked a question (AskQuestionPrompt event): mark the session in the list */
const markQuestionAsked = async (data: MarkQuestionAsked) => {
    const { sessionId, question } = data
    // only the first ask changes the row, so every server node tries and one notifies
    const owner = await sessionRepository.setPendingQuestion(sessionId)
    if (!owner) return
    await invalidateUserRecentSessions(owner.userId)
    await announceSessionStatus({ sessionId })
    await notifySessionOwner({ owner, kind: 'SESSION_NEEDS_INPUT', detail: question })
}

/** true while the user has this session open in a tab (any server node) */
const isUserWatchingSession = async (data: IsUserWatchingSession) => {
    const { sessionId, userId } = data
    try {
        const sockets = await getIO().in(`session:${sessionId}`).fetchSockets()
        return sockets.some((socket) => socket.data.userId === userId)
    } catch {
        // Intentionally swallowed: no socket server (tests, scripts) means nobody watches
        return false
    }
}

// email and push wait while the user watches the session; low credits always go out
const notifySessionOwner = async (data: NotifySessionOwner) => {
    const { owner, kind, detail } = data
    const isWatching =
        kind === 'LOW_CREDITS'
            ? false
            : await isUserWatchingSession({ sessionId: owner.id, userId: owner.userId })
    try {
        await notificationService.notifyEvent({
            userId: owner.userId,
            kind,
            sessionId: owner.id,
            sessionTitle: owner.title,
            detail,
            isWatching,
        })
    } catch (error) {
        console.error(`[Session] could not notify ${kind} for ${owner.id}:`, error)
    }
}

/**
 * The worker's run events that tell the user something (#636): AgentError (failed),
 * AgentEnd (finished, unless it failed) and CreditsLow. Every server node gets them, so
 * each side effect is claimed once.
 */
const handleRunEvent = async (data: HandleRunEvent) => {
    const { sessionId, event } = data

    switch (event.type) {
        case 'AgentError': {
            // first, so the AgentEnd right after it sees the mark
            await setFlag(`run:failed:${sessionId}`, 300)
            if (!(await claimOnce(`notify:failed:${sessionId}`, 60))) return
            const owner = await sessionRepository.findSessionOwner(sessionId)
            if (!owner) return
            const detail = typeof event.error === 'string' ? event.error : undefined
            await notifySessionOwner({ owner, kind: 'SESSION_FAILED', detail })
            return
        }
        case 'AgentEnd': {
            // the end of a failed run (its AgentError told the user) or of a stopped run
            // (#637) is not a "finished". it only clears the failed mark and takes no
            // claim, so the end of the next run still notifies
            // a run handed to another worker (ST5-B) goes on there: not a "finished" either
            if (event.failed === true || event.stopped === true || event.handedOff === true) {
                await takeFlag(`run:failed:${sessionId}`)
                return
            }
            if (!(await claimOnce(`notify:end:${sessionId}`, 30))) return
            if (await takeFlag(`run:failed:${sessionId}`)) return
            // a run that ended before the task was done waits for the user (ST1-B, ST6-B).
            // a parked question told the user when it was asked; the step limit tells now
            const waiting = readRunWaiting(event.waiting)
            if (waiting === 'question') return
            const owner = await sessionRepository.findSessionOwner(sessionId)
            if (!owner) return
            if (waiting === 'step_limit') {
                await notifySessionOwner({
                    owner,
                    kind: 'SESSION_NEEDS_INPUT',
                    detail: 'Step limit reached. Continue?',
                })
                return
            }
            await notifySessionOwner({ owner, kind: 'SESSION_FINISHED' })
            return
        }
        case 'RunClosed': {
            // sent after the worker saved the run status (the end, a failed start, a held
            // run): Running and the counts change. every server gets it, and tells its tabs
            await relaySessionStatus({ sessionId })
            return
        }
        case 'SessionTitle': {
            // the worker saved a model-written title
            const owner = await sessionRepository.findSessionOwner(sessionId)
            if (owner) await invalidateUserRecentSessions(owner.userId)
            return
        }
        case 'SpendLimitReached': {
            // a charge or the start of a run reached a spend limit (#638)
            await pauseAtLimit({ sessionId })
            return
        }
        case 'OutOfCredits': {
            // C1: a charge took the balance to $0. every node gets it, and each later charge
            // of the run sends it again: one stop is enough
            if (!(await claimOnce(`stop:credits:${sessionId}`, 60))) return
            const owner = await sessionRepository.findSessionOwner(sessionId)
            if (!owner) return
            // a top-up that came in between keeps the run going
            const balance = await sessionRepository.findUserCreditBalance(owner.userId)
            if (balance !== null && balance > 0) return
            await requestRunStop({ sessionId, userId: owner.userId, reason: 'credits' })
            return
        }
        case 'CreditsLow': {
            const owner = await sessionRepository.findSessionOwner(sessionId)
            if (!owner) return
            // the same call as the server's own charges (usage.service), with one claim for
            // both, so one drop under the amount gives one alert
            try {
                await notificationService.notifyLowCredits({
                    userId: owner.userId,
                    balanceInCents: Number(event.balanceInCents),
                })
            } catch (error) {
                console.error(`[Session] could not notify LOW_CREDITS for ${owner.id}:`, error)
            }
            return
        }
        default:
            return
    }
}

/**
 * the worker ended a wait without the server (timeout, run end) and sent QuestionSettled.
 * clears the mark again, in case the ask event landed after an answer, and the list cache
 */
const markQuestionSettled = async (data: MarkQuestionAsked) => {
    const { sessionId } = data
    const owner = await sessionRepository.findSessionOwner(sessionId)
    if (!owner) return
    const changed = await sessionRepository.clearPendingQuestion(sessionId, owner.userId)
    await invalidateUserRecentSessions(owner.userId)
    if (changed) await announceSessionStatus({ sessionId })
}

/** true when this session is a session of this user. every socket event checks it first */
const ownsSession = async (data: OwnsSession): Promise<boolean> => {
    const { userId, sessionId } = data
    if (!userId || typeof sessionId !== 'string' || !sessionId) return false
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    return Boolean(session)
}

/** an answer or a stop ends the wait; only a session of this user changes */
const clearPendingQuestion = async (data: ClearPendingQuestion) => {
    const { userId, sessionId } = data
    const changed = await sessionRepository.clearPendingQuestion(sessionId, userId)
    if (!changed) return
    await invalidateUserRecentSessions(userId)
    await announceSessionStatus({ sessionId })
}

// spend limits (#638)

/**
 * A session reached a spend limit (the SpendLimitReached event of a charge or of a run
 * start). The run is stopped with reason `limit`, the session waits for an answer, and the
 * question goes to the session, the inbox, email and push. The question never answers
 * itself. Every server node gets the event: the first one to save the question does this.
 */
const pauseAtLimit = async (data: PauseAtLimit) => {
    const { sessionId } = data
    const owner = await sessionRepository.findSessionOwner(sessionId)
    if (!owner) return { paused: false }

    // the server checks again: the event can be late (a "continue" came in between)
    const state = await usageService.getSpendLimitState({ userId: owner.userId, sessionId })
    if (!state.kind || state.limitCents === null) {
        // nothing is asked, so no "Continue" will start a run the worker held: it must not
        // stay and start with the answer to a later question
        await sessionRepository.clearStaleHeldRun(sessionId)
        return { paused: false }
    }

    const asked = await sessionRepository.setLimitQuestion({
        sessionId,
        kind: state.kind,
        limitCents: state.limitCents,
    })
    if (!asked) return { paused: false }

    await requestRunStop({ sessionId, userId: owner.userId, reason: 'limit' })
    await invalidateUserRecentSessions(owner.userId)
    await announceSessionStatus({ sessionId })

    const prompt = toLimitQuestionPrompt({
        sessionId,
        kind: state.kind,
        limitCents: state.limitCents,
    })
    try {
        // the open session shows the question at once
        await publishEvent(`session_events:${sessionId}`, { ...prompt, type: 'SpendLimitQuestion' })
    } catch (error) {
        // the question is saved: the session shows it when it loads
        console.error('[Session] could not publish the spend limit question:', error)
    }
    await notifySessionOwner({
        owner,
        kind: 'SPEND_LIMIT',
        detail: prompt.questions[0]?.question,
    })
    return { paused: true }
}

/**
 * "Continue" at a limit: the session (or the day) gets the same amount again, and the run
 * starts again. A run that was held before it started runs as it was sent. A run that was
 * paused in the middle goes on with a short prompt.
 */
const continueAtLimit = async (data: ContinueAtLimit) => {
    const { userId, sessionId, kind, heldRun } = data
    // one run for a session: a run that still closes holds the session
    const runId = await claimSessionRun({ sessionId })
    if (!runId) {
        throw new AppError('December still works in this session. try again in a moment', 409)
    }

    try {
        await usageService.continuePastLimit({ userId, sessionId, kind })

        // secrets are never saved with a held run, nor put in the job: the worker reads them
        // when the run starts (K1-A)
        if (heldRun) {
            await enqueueJob('run_agent', { ...heldRun, sessionId, userId, runId })
            return
        }

        const turn = await resolveTurnConfig({ userId, sessionId, billingSource: 'CREDITS' })
        const userMessageSequence = await recordUserPrompt({
            userId,
            sessionId,
            prompt: SPEND_LIMIT_CONTINUE,
        })
        await enqueueJob('run_agent', {
            sessionId,
            projectId: sessionId,
            userId,
            runId,
            prompt: SPEND_LIMIT_CONTINUE,
            model: turn.model,
            provider: turn.provider,
            billingSource: 'CREDITS',
            // the plan of the paused run stands: the agent goes on with the work
            planFirst: false,
            effort: turn.effort,
            skills: [],
            disabledMcps: turn.disabledMcps,
            disabledPlugins: turn.disabledPlugins,
            ...(userMessageSequence ? { userMessageSequence } : {}),
        })
    } catch (error) {
        // no run was queued: the session is free again, and its status goes back
        await releaseRun({ sessionId, runId })
        throw error
    }
}

/** the user's answer to the limit question: "Continue", or "Stop here" (anything else) */
const answerLimitQuestion = async (data: AnswerLimitQuestion) => {
    const { userId, sessionId, questionId, answer } = data
    const question = await sessionRepository.findLimitQuestion(sessionId, userId)
    const kind = question?.limitQuestionKind as SpendLimitKind | null | undefined
    const picked = Array.isArray(answer) ? answer[0] : answer
    const result = { success: true, sessionId, questionId: `spend-limit:${kind ?? ''}`, answer }

    // the web sends an answer over the socket and over http: only the first one counts.
    // an answer to another question card (an older agent question) is not for this one
    if (!kind || !isLimitQuestionId(questionId)) {
        return { ...result, handled: false, continued: false }
    }
    if (!(await sessionRepository.takeLimitQuestion(sessionId, userId))) {
        return { ...result, handled: true, continued: false }
    }

    const continued = picked === SPEND_LIMIT_CONTINUE
    if (continued) {
        const heldRun = (question?.limitHeldRun ?? null) as Record<string, unknown> | null
        try {
            await continueAtLimit({ userId, sessionId, kind, heldRun })
        } catch (error) {
            // no run was queued: the question and the held prompt come back, so the user
            // can answer again
            await sessionRepository.restoreLimitQuestion({
                sessionId,
                kind,
                limitCents: question?.limitQuestionCents ?? null,
                heldRun,
            })
            await invalidateUserRecentSessions(userId)
            await announceSessionStatus({ sessionId })
            throw error
        }
    }
    await invalidateUserRecentSessions(userId)
    // the question is gone: Needs answer leaves the lists
    await announceSessionStatus({ sessionId })
    try {
        await publishEvent(`session_events:${sessionId}`, {
            type: 'SpendLimitAnswered',
            sessionId,
            answer: continued ? SPEND_LIMIT_CONTINUE : SPEND_LIMIT_STOP,
        })
    } catch (error) {
        // the answer is saved: an open tab only misses the live update
        console.error('[Session] could not publish the spend limit answer:', error)
    }
    return { ...result, handled: true, continued }
}

/**
 * A new prompt from the user, before its run is queued. It counts as "Continue" for an
 * open limit question, and for a session that is at its session limit: the user asks for
 * more work in this session. The day limit is asked again when the run starts (the worker).
 * A prompt on the user's own key only ends the question: own-key runs have no limit.
 */
const promptAtLimit = async (data: PromptAtLimit) => {
    const { userId, sessionId, billingSource } = data
    if (!userId) return { continued: false, heldRun: null }

    const question = await sessionRepository.findLimitQuestion(sessionId, userId)
    if (!question) return { continued: false, heldRun: null }
    const open = question.limitQuestionKind as SpendLimitKind | null
    // a prompt that was held before it started never ran. its text is saved in the
    // conversation; its files and skills go with the run of the new prompt
    let heldRun: HeldRunParts | null = null
    if (open && (await sessionRepository.takeLimitQuestion(sessionId, userId))) {
        heldRun = toHeldRunParts(question.limitHeldRun)
        await invalidateUserRecentSessions(userId)
        await announceSessionStatus({ sessionId })
    }
    if (billingSource !== 'CREDITS') return { continued: false, heldRun }

    const raised: boolean[] = []
    for (const kind of new Set<SpendLimitKind>(open ? ['session', open] : ['session'])) {
        const result = await usageService.continuePastLimit({ userId, sessionId, kind })
        raised.push(result.raised)
    }
    return { continued: raised.includes(true), heldRun }
}

/**
 * Asks the worker that runs this session to stop the agent (#637). The session, its files
 * and the sandbox stay. The worker ends the run with AgentEnd { stopped: true, reason }.
 * Safe when no run is active: no worker listens for the session then.
 */
const requestRunStop = async (data: RequestRunStop) => {
    const { sessionId, userId, reason } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    // a stopped run no longer waits for an answer. the stop button also answers a spend
    // limit question with "stop here". a limit stop keeps the question it just asked
    if (reason === 'user') {
        await clearPendingQuestion({ userId, sessionId })
        if (await sessionRepository.takeLimitQuestion(sessionId, userId)) {
            await invalidateUserRecentSessions(userId)
            await announceSessionStatus({ sessionId })
        }
    }
    // a publish reaches only a worker that listens. a run that waits in the queue, or
    // still runs its start checks, reads this request when it starts
    const stoppedRunId = await leaveStopRequest(sessionId, reason)
    await publishEvent(interruptChannel(sessionId), { type: 'INTERRUPT', reason })
    return { sessionId, reason, stoppedRunId }
}

// the agent works in the session
const WORKING_VM_STATUSES = new Set(['PROVISIONING', 'RUNNING'])

/**
 * The run part of Stop, for the chat's Stop and the ⋯ menu's: asks the worker to stop the
 * run, and ends a run whose worker is gone. No run holds the session then, but the saved
 * status still shows one, and nothing else ends it: without this the session showed
 * Running for good, and the chat's Stop did nothing.
 */
const stopRun = async (data: StopSession) => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    // always sent, because the saved status can be late: the worker knows if a run is active
    const { stoppedRunId } = await requestRunStop({ sessionId, userId, reason: 'user' })
    if (stoppedRunId === null && WORKING_VM_STATUSES.has(session.vmStatus) && runMarksShared()) {
        if (await sessionRepository.markLeftoverRunStopped(sessionId, userId)) {
            await announceSessionStatus({ sessionId })
            // no worker sends the end of this run: an open chat gets it here, so it stops
            // showing the run
            await publishEvent(`session_events:${sessionId}`, {
                type: 'AgentEnd',
                stopped: true,
                reason: 'user',
            })
        }
    }
    return { session, stoppedRunId }
}

/**
 * Stop (#637): ends the agent run, then pauses the sandbox. The session, its files and the
 * paused sandbox stay, and the next prompt resumes the sandbox.
 */
const stopSession = async (data: StopSession): Promise<StopSessionResult> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    // a sandbox that still starts has nothing to pause yet: the stop cancels the start of
    // the agent, and the idle sweep of the worker pauses the sandbox
    const pausesSandbox = Boolean(session.vmId) && session.sandboxStatus === 'RUNNING'
    try {
        const { stoppedRunId } = await stopRun({ userId, sessionId })
        if (pausesSandbox) {
            // pause, not stop: the worker that owns the sandbox, or any worker through the
            // E2B api, keeps the files and the memory. the worker leaves the sandbox as it
            // is when another run holds the session by then (a prompt sent after the stop)
            await enqueueJob('sandbox_control', {
                taskType: 'sandbox_control',
                action: 'pause',
                sessionId,
                sandboxId: session.vmId,
                afterStop: true,
                stoppedRunId,
            })
        }
    } catch (error) {
        if (error instanceof AppError) throw error
        console.error('[Session] could not stop the session:', error)
        throw new AppError('could not stop the session. try again', 503)
    }
    await invalidateUserRecentSessions(userId)

    return {
        sessionId,
        vmStatus: WORKING_VM_STATUSES.has(session.vmStatus) ? 'STOPPED' : session.vmStatus,
        sandboxStatus: pausesSandbox ? 'PAUSED' : session.sandboxStatus,
    }
}

/** the "running now" list of the sandbox settings (#637): sandboxes that start or run */
const getRunningSandboxes = async (
    data: GetRunningSandboxes
): Promise<{ items: RunningSandbox[] }> => {
    const { userId } = data
    const sessions = await sessionRepository.findRunningSandboxes(userId)
    const costs = await sessionRepository.sumCreditCostBySession(
        sessions.map((session) => session.id)
    )

    return {
        items: sessions.map((session) => ({
            sessionId: session.id,
            title: session.title,
            // the github* columns hold the repository on any git host
            repoFullName: joinRepoFullName(session.githubRepoOwner, session.githubRepoName),
            startedAt: session.sandboxStartedAt ?? session.createdAt,
            costInCents: costs.get(session.id) ?? 0,
            sandboxStatus: session.sandboxStatus === 'STARTING' ? 'STARTING' : 'RUNNING',
            ...runningSandboxStop(session),
        })),
    }
}

/**
 * When the idle sweep of the worker pauses a running sandbox (sandbox-limits.ts): the user's
 * idle time after the last activity. A working agent keeps it up, so it has no time.
 */
const runningSandboxStop = (session: {
    sandboxStatus: string | null
    vmStatus: string
    vmLastActivityAt: Date | null
    updatedAt: Date
    user: { idleStopMinutes: number }
}): { working: boolean; stopsAt: Date | null } => {
    const working = WORKING_VM_STATUSES.has(session.vmStatus)
    if (working || session.sandboxStatus !== 'RUNNING') return { working, stopsAt: null }
    const lastActivityAt = session.vmLastActivityAt ?? session.updatedAt
    const idleMs = toIdleStopMinutes(session.user.idleStopMinutes) * 60 * 1000
    return { working, stopsAt: new Date(lastActivityAt.getTime() + idleMs) }
}

/** Stop all on the sandbox settings: the same stop as each row, for every running sandbox */
const stopRunningSandboxes = async (data: StopRunningSandboxes) => {
    const { userId } = data
    const sessions = await sessionRepository.findRunningSandboxes(userId)
    let stopped = 0
    let failed = 0
    for (const session of sessions) {
        try {
            await stopSession({ userId, sessionId: session.id })
            stopped += 1
        } catch (error) {
            // one stop that fails does not keep the others running; the count tells the page
            console.error(`[Session] stop all: could not stop ${session.id}:`, error)
            failed += 1
        }
    }
    return { stopped, failed }
}

const getPendingQuestion = async (data: GetPendingQuestion) => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    // a spend limit question is saved with the session and never ends on its own (#638)
    if (session.limitQuestionKind && session.limitQuestionCents !== null) {
        return toLimitQuestionPrompt({
            sessionId,
            kind: session.limitQuestionKind as SpendLimitKind,
            limitCents: session.limitQuestionCents,
        })
    }

    const redis = getSessionRedis()
    if (redis) {
        try {
            const cached = await redis.get(`session_pending_question:${sessionId}`)
            if (cached) {
                return JSON.parse(cached)
            }
        } catch {
            // Intentionally swallowed: Redis offline fallback handled
        }
    }

    return null
}

const getSessionDesktopViewport = async (
    data: GetSessionDesktopViewport
): Promise<SessionDesktopViewportResult> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }

    let viewport: SessionDesktopViewportResult['viewport'] = null
    const redis = getSessionRedis()
    if (redis) {
        try {
            const cached = await redis.get(`session_desktop_viewport:${sessionId}`)
            if (cached) {
                viewport = JSON.parse(cached)
            }
        } catch {
            // Intentionally swallowed: Redis offline fallback handled
        }
    }

    return { viewport }
}

/**
 * The Resume button of the Computer and Terminal tabs: wakes a paused computer without a
 * prompt. The worker resumes it the way a run does (slot limit, secrets of today).
 */
const resumeSession = async (data: ResumeSession): Promise<ResumeSessionResult> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    if (!session.vmId) throw new AppError('This session has no machine.', 409)

    if (session.sandboxStatus === 'RUNNING') return { sessionId, sandboxStatus: 'RUNNING' }
    if (session.sandboxStatus === 'STARTING') return { sessionId, sandboxStatus: 'STARTING' }
    if (session.sandboxStatus !== 'PAUSED') {
        throw new AppError('There is nothing to resume. Send a message to start the computer.', 409)
    }

    // AS4-A: no credits, or the running computers are at the limit: the tab says why
    const saved = await sessionRepository.findSessionRunConfig(sessionId, userId)
    await machineService.assertCanRunMachine({ userId, sessionId, config: saved?.config ?? null })

    // one resume at a time: a second click while the first one runs does nothing
    if (!(await claimOnce(`session_resume:${sessionId}`, 20))) {
        return { sessionId, sandboxStatus: 'STARTING' }
    }

    // STARTING at once, then the worker wakes it with the secrets of today
    await machineService.queueResume({ userId, sessionId, sandboxId: session.vmId })
    return { sessionId, sandboxStatus: 'STARTING' }
}

/** what the terminal can do now; the socket sends it when a terminal opens */
const getTerminalStatus = async (data: GetTerminalStatus): Promise<TerminalStatus> => {
    const { userId, sessionId } = data
    const session = await sessionRepository.findSessionRunState(sessionId, userId)
    if (!session) return 'none'
    return toTerminalStatus(session)
}

/**
 * The browser and computer steps of the agent, newest last, without their pictures. They
 * are kept for the life of the session (DT14), so the strip shows after the sandbox is
 * gone. A session with none kept reads the last ten from Redis (steps from before).
 */
const getBrowserSteps = async (data: GetBrowserSteps): Promise<{ steps: BrowserStep[] }> => {
    const { userId, sessionId, limit = 50 } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    const rows = await sessionRepository.findComputerSteps({ sessionId, limit })
    if (rows.length > 0) return { steps: rows.reverse().map(toBrowserStep) }

    const redis = getSessionRedis()
    if (!redis) return { steps: [] }
    try {
        const rows = await redis.lrange(`session_browser_steps:${sessionId}`, 0, -1)
        return { steps: parseBrowserSteps(rows) }
    } catch {
        // Intentionally swallowed: Redis offline, the strip is empty
        return { steps: [] }
    }
}

/** the picture of one browser step */
const getBrowserStepShot = async (data: GetBrowserStepShot): Promise<{ screenshot: string }> => {
    const { userId, sessionId, stepId } = data
    const session = await sessionRepository.findSessionById(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    const step = await sessionRepository.findComputerStep({ sessionId, stepId })
    if (step?.imageKey) {
        const file = await getBinaryFile(step.imageKey)
        if (file) {
            return {
                screenshot: stepPictureDataUrl({ bytes: file.body, contentType: file.contentType }),
            }
        }
    }

    const redis = getSessionRedis()
    let screenshot: string | null = null
    if (redis) {
        try {
            screenshot = await redis.get(`session_browser_step_shot:${sessionId}:${stepId}`)
        } catch {
            // Intentionally swallowed: Redis offline, answered as not found
        }
    }
    if (!screenshot) throw new AppError('That picture is gone.', 404)
    return { screenshot }
}

// a small call on December credits: Claude Haiku 5.5
const SMART_SEARCH_MODEL = WALLET_HELPER_MODEL
const SMART_SEARCH_CACHE_SECONDS = 10 * 60
const SMART_SEARCH_RESULT_LIMIT = 6

/** asks the model for filters and charges the call; null when the reply is unusable */
const parseSmartSearchQuery = async (data: SmartSearchSessions) => {
    const { userId, query, signal } = data
    const repoNames = await sessionRepository.findUserRepoNames(userId)
    const systemPrompt = buildSmartSearchPrompt({ today: new Date(), repoNames })
    const { provider, model } = cliDispatcher.resolveServerProvider(SMART_SEARCH_MODEL)

    let text = ''
    let inputTokens = 0
    let outputTokens = 0
    let cacheWriteTokens = 0
    let cacheReadTokens = 0
    const stream = provider.stream(
        [{ role: 'user', content: query }],
        undefined,
        systemPrompt,
        { model, thinkingLevel: 'low' },
        signal
    )
    for await (const chunk of stream) {
        if (chunk.type === 'text') text += chunk.text
        else if (chunk.type === 'usage') {
            ;({ inputTokens, outputTokens, cacheWriteTokens, cacheReadTokens } =
                readUsageTokens(chunk))
        }
    }
    if (!inputTokens && !outputTokens) {
        inputTokens = Math.ceil((systemPrompt.length + query.length) / 4)
        outputTokens = Math.ceil(text.length / 4)
    }

    await usageService
        .recordDailyUsage({
            userId,
            model: SMART_SEARCH_MODEL,
            inputTokens,
            outputTokens,
            cacheWriteTokens,
            cacheReadTokens,
            kind: 'search-filters',
        })
        .catch((err) => console.error('[Smart Search Usage Record Error]:', err))

    return parseSmartSearchFilters(text, repoNames)
}

/**
 * Search sessions by description ("stripe from last week"). A model turns the text
 * into filters, then the normal session query runs. Returns applied: false when the
 * user has no credits or the model gives nothing usable, so the client keeps plain results.
 */
const smartSearchSessions = async (data: SmartSearchSessions) => {
    const { userId, query, signal } = data
    const notApplied = { applied: false, sessions: [] as unknown[] }

    const hasBalance = await usageService.hasMinimumBalance({ userId, minBalanceInCents: 0.01 })
    if (!hasBalance) return notApplied

    const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ')
    let filters: SmartSearchFilters | null
    try {
        // the same text within 10 minutes reuses the filters and is not charged again
        filters = await appCache.wrap(
            appCache.key('sessions', 'smart-search', userId, normalized),
            SMART_SEARCH_CACHE_SECONDS,
            () => parseSmartSearchQuery({ userId, query: normalized, signal })
        )
    } catch (err) {
        console.error('[Smart Search Error]:', err)
        return notApplied
    }
    if (!filters || isEmptySmartSearchFilters(filters)) return notApplied

    const result = await getUserSessions({
        userId,
        filters: {
            titleAny: filters.topic.length > 0 ? filters.topic : undefined,
            updatedAfter: filters.updatedWithinDays
                ? new Date(Date.now() - filters.updatedWithinDays * 24 * 60 * 60 * 1000)
                : undefined,
            repoName: filters.repo ?? undefined,
            vmStatus: filters.running ? 'running' : undefined,
            isArchived: filters.archived,
            sortBy: 'updatedAt',
            sortOrder: filters.sort === 'oldest' ? 'asc' : 'desc',
            limit: SMART_SEARCH_RESULT_LIMIT,
        },
    })

    return { applied: true, sessions: result.sessions }
}

export const sessionService = {
    clearSessionRepo,
    queuePushWork,
    stopRunningSandboxes,
    invalidateRecentSessions,
    recordPreviewActivity,
    getUserSessions,
    createSession,
    getSession,
    getSessionMessages,
    renameSession,
    archiveSession,
    unarchiveSession,
    pinSession,
    unpinSession,
    saveSessionSwitches,
    archiveMergedSessions,
    unarchiveSessions,
    getSessionCounts,
    getSessionFacets,
    resolveTurnConfig,
    recordUserPrompt,
    describeMentionedSessions,
    routePrompt,
    deliverSteering,
    queueSandboxStops,
    releaseRun,
    claimSessionRun,
    relaySessionStatus,
    announceSessionStatus,
    resolveOwnKeyTurnModel,
    getPullRequests,
    applyPullRequestEvent,
    applyPullRequestChecks,
    updateSessionTags,
    deleteSession,
    deleteAllSessions,
    stopAllSessions,
    purgeExpiredSessions,
    deleteSessionComputers,
    deleteIdleComputers,
    sweepStrayComputers,
    disconnectSession,
    proxyPreview,
    streamSearchResponse,
    smartSearchSessions,
    getSessionDiff,
    getSessionFileContent,
    getSessionFileLines,
    saveSessionFile,
    deleteSessionFile,
    renameSessionFile,
    getSessionPicture,
    createSessionFolder,
    deleteSessionFolder,
    formatSessionFile,
    getSessionPullRequests,
    createSessionPullRequest,
    getSessionPreviewPort,
    submitQuestionAnswer,
    getPendingQuestion,
    handleRunEvent,
    markQuestionAsked,
    markQuestionSettled,
    clearPendingQuestion,
    ownsSession,
    requestRunStop,
    pauseAtLimit,
    answerLimitQuestion,
    promptAtLimit,
    stopSession,
    stopRun,
    getRunningSandboxes,
    getSessionDesktopViewport,
    resumeSession,
    getTerminalStatus,
    getBrowserSteps,
    getBrowserStepShot,
}
