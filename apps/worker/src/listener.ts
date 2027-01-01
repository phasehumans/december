import { DurableStepKernel, PrismaDurableStepStorage, StaleEpochError } from '@december/agent'
import { prisma } from '@december/database'
import {
    calculateGenerationCost,
    DEFAULT_WALLET_MODEL,
    crossedLowCreditsAmount,
    isGithubRun,
    isValidBranchName,
    readPushedBranch,
    readSessionRunConfig,
    readUsageTokens,
    shortResultText,
    startOfUtcMonth,
    startOfNextUtcMonth,
} from '@december/shared'
import {
    getGitProvider,
    hasPullRequestLineCounts,
    openPullRequestWithTokens,
    pickPullRequestTokens,
    toPullRequestText,
    toSavedPullRequestFields,
    wantsAppToken,
} from '@december/shared/git'
import Redis from 'ioredis'

import { startDiffRefresh } from './diff-refresh'
import { detectSandboxListeningPorts, pickWebPreviewPort } from './dynamic-port-detector'
import { E2BSandboxService } from './e2b-sandbox.service'
import { FREE_PLAN_USED_CODE } from './free-plan'
import { readBranchDiff } from './git-diff'
import {
    gitAuthEnv,
    loadPullRequestSettings,
    plainRepoUrl,
    resolveAppRepoToken,
    resolveGitToken,
    resolveGitUser,
} from './git-remote'
import { finishGithubRun, noteGithubRunPaused } from './github-run'
import { syncPortIcons } from './port-icons'
import { schedulePortRechecks } from './port-recheck'
import {
    AHEAD_COUNT_COMMAND,
    branchToSave,
    gitCommitCommand,
    gitAccessLost,
    gitIdentityCommand,
    gitStepFailure,
    hasWorkToPublish,
    isAccessFailure,
    needsUserIdentity,
    pickCommitAuthor,
    pickTaskBranch,
} from './pr-opening'
import { mergeSessionConfig } from './pull-request-tool'
import { publishWhenReady, subscribeWhenReady } from './redis-subscriber'
import { startRunClosing } from './run-closing'
import { createRunReplay, createSaveQueue } from './run-replay'
import { moveMessagesToEnd } from './run-steering'
import { closeStoppedTurn, createInterruptHub } from './run-stop'
import { runTiming } from './run-timing'
import { rememberSeenPorts } from './seen-ports'
import { saveSessionPullRequestRow } from './session-pull-request'
import { shellQuote as sh } from './shell-quote'
import { checkRunSpend, prismaSpendLimitStore, spendLimitEvent } from './spend-limits'
import { chargeOnce, usageEventMetadata } from './usage-charge'
import { workedTime } from './worked-time'

import type { BillingSource } from './llm-source'
import type { RunSteering } from './run-steering'
import type { RunStop } from './run-stop'
import type { PullRequestSettingsValues, RunWaiting } from '@december/shared'
import type { GitProviderName } from '@december/shared/git'

export const MUTATING_TOOL_NAMES = new Set([
    'write_file',
    'writefile',
    'write_to_file',
    'edit_file',
    'editfile',
    'edit_diff',
    'create_file',
    'replace_file_content',
    'multi_replace_file_content',
    'patch_file',
])

/** the branch the session started from, the base of its pull request and of its diff */
export const readSessionBaseBranch = async (sessionId: string): Promise<string> => {
    try {
        const session = await prisma.session.findUnique({
            where: { id: sessionId },
            select: { branch: true },
        })
        return session?.branch || 'main'
    } catch {
        // no database here: the default base, like the pull request
        return 'main'
    }
}

type GitDiffResult = { gitStatus: string; gitDiff: string } | null

interface GitDiffQueue {
    running: boolean
    next: { sandbox: any; baseBranch?: string } | null
    waiters: Array<(result: GitDiffResult) => void>
}

// one read of the diff at a time per session: the calls that come while one runs (a burst
// of tool calls) become one more read after it, which they all get
const gitDiffQueues = new Map<string, GitDiffQueue>()

const drainGitDiffQueue = async (sessionId: string, queue: GitDiffQueue) => {
    queue.running = true
    while (queue.next) {
        const { sandbox, baseBranch } = queue.next
        queue.next = null
        const waiters = queue.waiters
        queue.waiters = []
        const result = await readAndPublishGitDiff(sessionId, sandbox, baseBranch)
        for (const resolve of waiters) resolve(result)
    }
    queue.running = false
    gitDiffQueues.delete(sessionId)
}

export function updateSandboxGitDiff(
    sessionId: string,
    sandbox: any,
    baseBranch?: string
): Promise<GitDiffResult> {
    return new Promise((resolve) => {
        let queue = gitDiffQueues.get(sessionId)
        if (!queue) {
            queue = { running: false, next: null, waiters: [] }
            gitDiffQueues.set(sessionId, queue)
        }
        queue.next = { sandbox, baseBranch }
        queue.waiters.push(resolve)
        if (!queue.running) void drainGitDiffQueue(sessionId, queue)
    })
}

async function readAndPublishGitDiff(
    sessionId: string,
    sandbox: any,
    baseBranch?: string
): Promise<GitDiffResult> {
    if (!sandbox?.commands?.run) return null
    try {
        const statusRes = await sandbox.commands.run('git status --porcelain', {
            cwd: '/workspace',
        })
        const gitStatus = statusRes?.stdout || ''

        // against the base branch, so the diff stays after the pull request commit (#654)
        const gitDiff = await readBranchDiff({
            sandbox,
            sessionId,
            baseBranch: baseBranch ?? (await readSessionBaseBranch(sessionId)),
        })

        const payload = JSON.stringify({
            type: 'GitDiffUpdate',
            sessionId,
            gitStatus,
            gitDiff,
            updatedAt: Date.now(),
        })

        if (redisPub && redisPub.status === 'ready') {
            await redisPub.set(`session_git_diff:${sessionId}`, payload).catch(() => {
                // Intentionally swallowed: Redis set fallback in test environment
            })
            await redisPub.publish(`session_events:${sessionId}`, payload).catch(() => {
                // Intentionally swallowed: Redis publish fallback in test environment
            })
        }

        return { gitStatus, gitDiff }
    } catch {
        // Intentionally swallowed: Sandbox git diff query error fallback
        return null
    }
}

export interface AutonomousPrResult {
    /** a 'local' result: no repo, or no token for it (S8) */
    reason?: 'no_repo' | 'no_access'
    prNumber?: number
    url?: string
    title: string
    state: string
    headRef: string
    baseRef: string
    diffSummary: {
        /** left out on GitLab, which does not count lines */
        additions?: number
        deletions?: number
        changedFiles: number
    }
    /** the checks of the pull request when it was opened; left out when not read */
    ciStatus?: 'passing' | 'pending' | 'failed'
    createdAt?: string
    updatedAt?: string
}

/** caches the pull request (or the pushed branch) of a session and tells the open tabs */
const publishPullRequestUpdate = async (sessionId: string, pullRequest: AutonomousPrResult) => {
    const payload = JSON.stringify({
        type: 'PullRequestUpdate',
        sessionId,
        pullRequest,
        updatedAt: Date.now(),
    })
    if (redisPub && redisPub.status === 'ready') {
        await redisPub.set(`session_pull_requests:${sessionId}`, payload).catch(() => {
            // Intentionally swallowed: Redis set fallback in test environment
        })
        await redisPub.publish(`session_events:${sessionId}`, payload).catch(() => {
            // Intentionally swallowed: Redis publish fallback in test environment
        })
    }
}

const countChangedFiles = (statusOutput: string) => statusOutput.split('\n').filter(Boolean).length

/** what the end of a run reads from the session */
const findPublishSession = (sessionId: string) =>
    prisma.session.findUnique({
        where: { id: sessionId },
        select: {
            id: true,
            userId: true,
            title: true,
            description: true,
            gitProvider: true,
            githubRepoOwner: true,
            githubRepoName: true,
            githubRepoUrl: true,
            repoUrl: true,
            branch: true,
            prBranch: true,
            prNumber: true,
            settings: { select: { config: true } },
        },
    })

type PublishSession = NonNullable<Awaited<ReturnType<typeof findPublishSession>>>

/**
 * Opens (or finds) the pull request of a pushed branch, saves it on the session and tells
 * the open tabs. null when the host refused every token: the user gets an error event, and
 * the branch is still shown as pushed, so "Create pull request" can try again.
 */
const openBranchPullRequest = async (data: {
    sessionId: string
    session: PublishSession | null
    gitProvider: GitProviderName
    repoPath: string
    taskBranch: string
    baseBranch: string
    userToken: string
    prSettings: PullRequestSettingsValues
    /** files counted in the sandbox, for a host that does not count them */
    localChangedFiles: number
    getAppToken: (repoPath: string) => Promise<string | null>
    publish: PublishRunEvent
}): Promise<AutonomousPrResult | null> => {
    const {
        sessionId,
        session,
        gitProvider,
        repoPath,
        taskBranch,
        baseBranch,
        userToken,
        prSettings,
        localChangedFiles,
        getAppToken,
        publish,
    } = data
    const provider = getGitProvider(gitProvider)
    const { title: prTitle, body: prBody } = toPullRequestText({
        sessionTitle: session?.title,
        branch: taskBranch,
    })

    // "december": the December GitHub App opens it when the app is on the repository.
    // the user's token is the fallback, and the only choice on GitLab
    const appToken = wantsAppToken({ prAuthor: prSettings.prAuthor, provider: gitProvider })
        ? await getAppToken(repoPath).catch(() => null)
        : null
    const opened = await openPullRequestWithTokens({
        provider,
        tokens: pickPullRequestTokens({
            prAuthor: prSettings.prAuthor,
            provider: gitProvider,
            userToken,
            appToken,
        }),
        repoPath,
        title: prTitle,
        head: taskBranch,
        base: baseBranch,
        body: prBody,
        draft: prSettings.prDraft,
        onRefused: (error) => {
            console.error('[WORKER LISTENER] could not open the pull request', error)
        },
    })
    if (!opened) {
        // not silent: the branch is pushed and saved, but no pull request was opened
        await publish(
            sessionId,
            gitStepFailure({ step: 'pull_request', branch: taskBranch, provider: gitProvider })
        )
        await publishPullRequestUpdate(sessionId, {
            title: session?.title || 'Automated task changes',
            state: 'branch',
            headRef: taskBranch,
            baseRef: baseBranch,
            diffSummary: { additions: 0, deletions: 0, changedFiles: localChangedFiles },
        })
        return null
    }
    const { pullRequest: prData, token: prToken } = opened

    // the checks of the pull request, read only when one was opened: with no pull request
    // there are no checks to report as passing
    const ciStatus = prData.headSha
        ? await provider.getCiStatus({ token: prToken, repoPath, sha: prData.headSha })
        : undefined

    const saved = toSavedPullRequestFields({
        pullRequest: prData,
        provider: gitProvider,
        branch: taskBranch,
        fallbackTitle: prTitle,
    })
    const prResult: AutonomousPrResult = {
        prNumber: prData.number,
        url: prData.url,
        title: saved.prTitle,
        state: saved.prState,
        headRef: taskBranch,
        baseRef: baseBranch,
        diffSummary: {
            // left out on GitLab, which does not count lines
            ...(hasPullRequestLineCounts(gitProvider)
                ? { additions: prData.additions ?? 0, deletions: prData.deletions ?? 0 }
                : {}),
            changedFiles: prData.changedFiles ?? localChangedFiles,
        },
        ...(ciStatus ? { ciStatus } : {}),
        createdAt: prData.createdAt,
        updatedAt: prData.updatedAt,
    }

    // keep the pull request on the session, so the sessions list and the Pull requests
    // page can show it after the Redis entry is gone
    if (prResult.prNumber) {
        await prisma.session
            .update({ where: { id: sessionId }, data: saved })
            .catch((error: unknown) => {
                console.error(
                    '[WORKER LISTENER] could not save the pull request on the session',
                    error
                )
            })
        // one row for each pull request of the session: a later run may open a new one
        await saveSessionPullRequestRow({
            sessionId,
            gitProvider,
            fields: { ...saved, prNumber: prResult.prNumber },
            baseRef: baseBranch,
            changedFiles: prResult.diffSummary.changedFiles,
        })
    }

    await publishPullRequestUpdate(sessionId, prResult)

    return prResult
}

/**
 * A run with nothing new to push: when the user asked for a pull request (the
 * open_pull_request tool) and an earlier run pushed the branch, the pull request opens for
 * that branch now. null when there is nothing to open.
 */
const openAskedPullRequest = async (data: {
    sessionId: string
    getAppToken: (repoPath: string) => Promise<string | null>
    publish: PublishRunEvent
}): Promise<AutonomousPrResult | null> => {
    const { sessionId, getAppToken, publish } = data
    // a database error means nothing is opened, as with no work
    const session = await findPublishSession(sessionId).catch(() => null)
    if (!session || session.prNumber) return null
    const config = session.settings?.config
    if (!readSessionRunConfig(config).openPullRequest) return null
    // only the session branch, and only when a run pushed it
    const taskBranch = session.prBranch
    if (!taskBranch || !isValidBranchName(taskBranch)) return null
    if (readPushedBranch(config) !== taskBranch) return null
    const repoOwner = session.githubRepoOwner
    const repoName = session.githubRepoName
    if (!repoOwner || !repoName) return null

    const gitProvider = session.gitProvider ?? 'GITHUB'
    const userToken = await resolveGitToken({
        userId: session.userId,
        provider: gitProvider,
        repoPath: `${repoOwner}/${repoName}`,
    })
    if (!userToken) return null
    return openBranchPullRequest({
        sessionId,
        session,
        gitProvider,
        repoPath: `${repoOwner}/${repoName}`,
        taskBranch,
        baseBranch: session.branch || 'main',
        userToken,
        prSettings: await loadPullRequestSettings(session.userId),
        localChangedFiles: 0,
        getAppToken,
        publish,
    })
}

/**
 * The work of a session as it is now, committed and pushed to the task branch, with no
 * pull request: after a run that was stopped or failed, and before an admin stops the
 * sandbox. A session the GitHub App started is left alone (its branch and replies are
 * github-run.ts). It never throws: a backup that fails leaves the work in the sandbox.
 */
export async function backUpRunWork(options: {
    sessionId: string
    sandbox: any
    /** tests pass their own */
    push?: typeof handleAutonomousTaskBranchAndPr
    isGithubRunSession?: (sessionId: string) => Promise<boolean>
}): Promise<boolean> {
    const {
        sessionId,
        sandbox,
        push = handleAutonomousTaskBranchAndPr,
        isGithubRunSession = sessionIsGithubRun,
    } = options
    if (!sandbox?.commands?.run) return false
    try {
        if (await isGithubRunSession(sessionId)) return false
        const result = await push({ sessionId, sandbox, backupOnly: true })
        return result?.state === 'branch'
    } catch (error) {
        console.warn(`[WORKER LISTENER] could not back up the work of ${sessionId}:`, error)
        return false
    }
}

/** true for a session the December GitHub App started */
const sessionIsGithubRun = async (sessionId: string): Promise<boolean> => {
    const row = await prisma.session.findUnique({
        where: { id: sessionId },
        select: { githubRun: true },
    })
    return isGithubRun(row?.githubRun)
}

export async function handleAutonomousTaskBranchAndPr(options: {
    sessionId: string
    sandbox: any
    /** a December GitHub App token for the repository, or null. tests pass their own */
    getAppToken?: (repoPath: string) => Promise<string | null>
    /** sends the error event of a failed checkout or push. tests pass their own */
    publish?: PublishRunEvent
    /**
     * a run that was stopped or failed, or a sandbox an admin is about to stop: the work is
     * committed and pushed to the task branch so it is not only in the sandbox. No pull
     * request is opened, and a git step that fails is logged, not shown as an error card
     */
    backupOnly?: boolean
}): Promise<AutonomousPrResult | null> {
    const {
        sessionId,
        sandbox,
        getAppToken = resolveAppRepoToken,
        publish = publishRunEvent,
        backupOnly = false,
    } = options
    if (!sandbox?.commands?.run) return null

    try {
        // 1. Check if git status has any changes or untracked files
        const statusRes = await sandbox.commands
            .run('git status --porcelain', { cwd: '/workspace' })
            .catch(() => null)
        const statusOutput = (statusRes?.stdout || '').trim()
        // a clean tree can still hold commits the agent made itself: they are pushed too
        const aheadRes = statusOutput
            ? null
            : await sandbox.commands
                  .run(AHEAD_COUNT_COMMAND, { cwd: '/workspace' })
                  .catch(() => null)
        if (!hasWorkToPublish({ statusOutput, aheadCount: aheadRes?.stdout })) {
            // a backup never opens a pull request: the run did not end well
            return backupOnly
                ? null
                : await openAskedPullRequest({ sessionId, getAppToken, publish })
        }

        // 2. Fetch session and user details
        const session = await findPublishSession(sessionId)
        // a pull request only when the user asked for one (the open_pull_request tool or
        // "Create pull request"); otherwise the branch is committed and pushed, nothing more
        const { openPullRequest } = readSessionRunConfig(session?.settings?.config)

        // how this user wants branches, commits and pull requests (#637)
        const prSettings = await loadPullRequestSettings(session?.userId)
        const gitProvider = session?.gitProvider ?? 'GITHUB'
        // the github* columns hold the repo on any git host
        const repoOwner = session?.githubRepoOwner
        const repoName = session?.githubRepoName
        const repoPath = repoOwner && repoName ? `${repoOwner}/${repoName}` : null
        // S1: a fresh token for this push (an App token lasts one hour)
        const effectiveToken = await resolveGitToken({
            userId: session?.userId,
            provider: gitProvider,
            repoPath,
        })

        // the branch of this session: the saved one, also after the prefix changes
        const currentBranchRes = session?.prBranch
            ? null
            : await sandbox.commands
                  .run('git rev-parse --abbrev-ref HEAD', { cwd: '/workspace' })
                  .catch(() => null)
        const taskBranch = pickTaskBranch({
            sessionId,
            branchPrefix: prSettings.branchPrefix,
            savedBranch: session?.prBranch,
            currentBranch: currentBranchRes?.stdout,
        })
        const baseBranch = session?.branch || 'main'
        // a backup is work in progress, and its commit says so
        const commitKind = backupOnly ? 'wip' : 'feat'
        const cleanCommitTitle = session?.title
            ? `${commitKind}: ${session.title.toLowerCase().replace(/["'`\\]/g, '')}`
            : backupOnly
              ? 'wip: unfinished task changes'
              : 'feat: automated task changes'

        // "both": the user is the author and December the co-author
        const { author, coAuthor } = pickCommitAuthor({
            commitAuthor: prSettings.commitAuthor,
            user: needsUserIdentity(prSettings.commitAuthor)
                ? await resolveGitUser({
                      userId: session?.userId,
                      provider: gitProvider,
                      token: effectiveToken,
                  })
                : null,
        })

        // a git step failed when the command throws (the e2b sdk) or ends with an exit code
        const gitStepOk = (step: Promise<{ exitCode?: number } | null | undefined>) =>
            step.then(
                (res) => !res?.exitCode,
                (error: unknown) => {
                    console.warn(`[WORKER LISTENER] git step failed for ${taskBranch}:`, error)
                    return false
                }
            )

        // 3. Configure git author identity & switch to task branch (NEVER push to main)
        const onBranch = await gitStepOk(
            sandbox.commands.run(`${gitIdentityCommand(author)} && git checkout -B ${taskBranch}`, {
                cwd: '/workspace',
            })
        )
        if (!onBranch) {
            // not silent (review E2): the chat shows the error, nothing is committed or pushed
            if (backupOnly) {
                console.warn(`[WORKER LISTENER] backup of ${sessionId}: checkout failed`)
            } else {
                await publish(sessionId, gitStepFailure({ step: 'checkout', branch: taskBranch }))
            }
            return null
        }

        // 4. Stage and commit changes cleanly
        await sandbox.commands
            .run(gitCommitCommand({ subject: cleanCommitTitle, coAuthor }), { cwd: '/workspace' })
            .catch(() => {
                // Intentionally swallowed: git commit fallback
            })

        // Also update local git diff state
        await updateSandboxGitDiff(sessionId, sandbox, baseBranch).catch(() => {
            // Intentionally swallowed: diff update fallback
        })

        // 5. no repo, or no token for it: the commit stays on the local task branch
        if (!repoPath || !effectiveToken) {
            // a backup with no git host to push to: the commit stays in the sandbox
            if (backupOnly) return null
            // R6: a repo with no token is said in the chat, never silent
            if (repoPath) {
                await publish(
                    sessionId,
                    gitAccessLost({ repoPath, branch: taskBranch, hadToken: false })
                )
            }
            const localResult: AutonomousPrResult = {
                title: session?.title || 'Automated task changes',
                state: 'local',
                // S8: the web says "Not pushed: this session has no repo." for no_repo
                reason: repoPath ? 'no_access' : 'no_repo',
                headRef: taskBranch,
                baseRef: baseBranch,
                diffSummary: {
                    additions: 0,
                    deletions: 0,
                    changedFiles: countChangedFiles(statusOutput),
                },
            }

            await publishPullRequestUpdate(sessionId, localResult)

            return localResult
        }

        // 6. Push dedicated task branch to origin (NEVER force-pushing to main). R4: origin is
        // the plain url (this also removes a token an older sandbox wrote there); the token
        // goes with the push command only
        const plainUrl = sh(plainRepoUrl({ provider: gitProvider, repoPath }))
        await sandbox.commands
            .run(
                `git remote set-url origin ${plainUrl} 2>/dev/null || git remote add origin ${plainUrl}`,
                { cwd: '/workspace' }
            )
            .catch(() => {
                // Intentionally swallowed: remote set-url fallback
            })

        const pushRun = await sandbox.commands
            .run(`git push origin ${taskBranch}`, {
                cwd: '/workspace',
                envs: gitAuthEnv({ token: effectiveToken, provider: gitProvider }),
            })
            .then(
                (res: { exitCode?: number; stderr?: string }) => ({
                    ok: !res?.exitCode,
                    output: res?.stderr ?? '',
                }),
                (error: any) => {
                    console.warn(`[WORKER LISTENER] git push failed for ${taskBranch}:`, error)
                    return { ok: false, output: `${error?.stderr ?? ''}\n${error?.message ?? ''}` }
                }
            )
        if (!pushRun.ok) {
            // not silent (review E2): no branch is saved and no pull request is opened
            if (backupOnly) {
                console.warn(`[WORKER LISTENER] backup of ${sessionId}: push failed`)
            } else if (isAccessFailure(pushRun.output)) {
                // R6: the card offers Reconnect GitHub and Retry push
                await publish(
                    sessionId,
                    gitAccessLost({ repoPath, branch: taskBranch, hadToken: true })
                )
            } else {
                await publish(sessionId, gitStepFailure({ step: 'push', branch: taskBranch }))
            }
            return null
        }

        // the pushed branch stays the branch of this session, whatever the prefix is later.
        // a saved name git refuses is replaced here
        const branchName = session
            ? branchToSave({ savedBranch: session.prBranch, taskBranch })
            : null
        if (branchName) {
            await prisma.session
                .update({ where: { id: sessionId }, data: { prBranch: branchName } })
                .catch((error: unknown) => {
                    console.error(
                        '[WORKER LISTENER] could not save the branch on the session',
                        error
                    )
                })
        }
        // the branch is on the host now: "Create pull request" can open it later
        if (session) {
            await mergeSessionConfig(sessionId, { pushedBranch: taskBranch }).catch(
                (error: unknown) => {
                    console.error('[WORKER LISTENER] could not save the pushed branch', error)
                }
            )
        }

        if (!openPullRequest || backupOnly) {
            const branchResult: AutonomousPrResult = {
                title: session?.title || 'Automated task changes',
                state: 'branch',
                headRef: taskBranch,
                baseRef: baseBranch,
                diffSummary: {
                    additions: 0,
                    deletions: 0,
                    changedFiles: countChangedFiles(statusOutput),
                },
            }
            await publishPullRequestUpdate(sessionId, branchResult)
            return branchResult
        }

        // 7. Create or fetch the pull request (merge request on GitLab)
        return await openBranchPullRequest({
            sessionId,
            session,
            gitProvider,
            repoPath,
            taskBranch,
            baseBranch,
            userToken: effectiveToken,
            prSettings,
            localChangedFiles: countChangedFiles(statusOutput),
            getAppToken,
            publish,
        })
    } catch (err) {
        console.error(
            `[WORKER LISTENER] Autonomous PR creation error for session ${sessionId}:`,
            err
        )
        return null
    }
}

export async function updateSandboxListeningPort(
    sessionId: string,
    sandbox: any
): Promise<number | null> {
    try {
        const ports = await detectSandboxListeningPorts(sandbox)
        // one Desktop icon per dev server on the screen (HS7-B); never fails the run
        void syncPortIcons({ sessionId, sandbox, ports })
        const pickedPort = pickWebPreviewPort(ports)
        if (pickedPort) {
            // G4: the ⋯ menu shows a port that stops later as not running
            await rememberSeenPorts({ redis: redisPub, sessionId, ports })
            const previewUrl = await E2BSandboxService.getPreviewUrl({
                sessionId,
                port: pickedPort,
            })
            const portPayload = JSON.stringify({
                type: 'PreviewPortDetected',
                sessionId,
                port: pickedPort,
                ports,
                previewUrl,
            })
            if (redisPub && redisPub.status === 'ready') {
                await redisPub
                    .set(
                        `session_preview_port:${sessionId}`,
                        JSON.stringify({ port: pickedPort, ports, previewUrl })
                    )
                    .catch(() => {
                        // Intentionally swallowed: Redis port set fallback in test environment
                    })
                await redisPub.publish(`session_events:${sessionId}`, portPayload).catch(() => {
                    // Intentionally swallowed: Redis publish fallback in test environment
                })
            }
            return pickedPort
        }
        // no app listens now: forget a port saved before (it may be one the detector skips
        // today, like E2B's own 49983), so the preview does not keep showing it
        if (redisPub && redisPub.status === 'ready') {
            const removed = await redisPub.del(`session_preview_port:${sessionId}`).catch(() => 0)
            if (removed > 0) {
                await redisPub
                    .publish(
                        `session_events:${sessionId}`,
                        JSON.stringify({
                            type: 'PreviewPortDetected',
                            sessionId,
                            port: null,
                            ports: [],
                            previewUrl: null,
                        })
                    )
                    .catch(() => {
                        // Intentionally swallowed: Redis publish fallback in test environment
                    })
            }
        }
        return null
    } catch {
        // Intentionally swallowed: Port detection fallback
        return null
    }
}

const redisPub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
})
redisPub.on('error', () => {
    // Intentionally swallowed: Suppress offline Redis error noise in test environment
})
const redisSub = redisPub.duplicate({ enableReadyCheck: false })
redisSub.on('error', () => {
    // Intentionally swallowed: Suppress offline Redis sub error noise in test environment
})

// both connections are lazy and have no offline queue: nothing opens them, and a command
// sent before "ready" is lost. open them here, so the run events reach the server and the
// interrupts reach this worker
for (const client of [redisPub, redisSub]) {
    client.connect().catch(() => {
        // Intentionally swallowed: redis is offline (tests) or the connection is already open
    })
}

// stop of a running agent (#637): the server publishes on session_interrupts:<sessionId>
const interruptHub = createInterruptHub(redisSub)
/** the interrupts this worker gets, for watchRunStop */
export const subscribeToInterrupts = interruptHub.subscribe

// sent on "ready": a psubscribe sent at load, before the connection is open, is refused
subscribeWhenReady({
    client: redisSub,
    subscribe: () => redisSub.psubscribe('session_events:*'),
    label: 'WORKER LISTENER',
})

redisSub.on('pmessage', (pattern, channel, message) => {
    try {
        const parsed = JSON.parse(message)
        if (parsed.type === 'ClientDisconnect' && parsed.sessionId) {
            // AFK background execution: do not pause or terminate containers on client disconnect
            console.log(
                `[WORKER LISTENER] Client disconnect event for session ${parsed.sessionId}. Preserving active background container execution.`
            )
        }
    } catch {
        // Intentionally swallowed: message parse error fallback
    }
})

// a file saved or undone in the Editor: the diff is read again with no run
startDiffRefresh({
    redis: redisSub,
    getSandbox: (sessionId) => E2BSandboxService.getSessionSandbox({ sessionId }),
    readDiff: updateSandboxGitDiff,
})

interface AccumulatedTurn {
    thoughts: string
    content: string
    blocks: any[]
    modifiedFiles: Set<string>
    hasError: boolean
    errorMessage?: string
}

/** the facts of an AgentError the web words its card from: code, provider, key failure */
export const pickErrorFacts = (event: Record<string, unknown>): Record<string, string> => {
    const facts: Record<string, string> = {}
    for (const key of ['code', 'provider', 'providerName', 'keyFailure'] as const) {
        const value = event?.[key]
        if (typeof value === 'string' && value.trim()) facts[key] = value
    }
    return facts
}

export async function processGrpcStream(
    sessionId: string,
    stream: any,
    sandbox?: any,
    options?: {
        kernel?: DurableStepKernel
        billingSource?: BillingSource
        /** the free plan run (G1): its usage is the FreePlan row's, never the wallet's */
        freePlan?: boolean
        /** the stop watch of this run (#637). it ends here, with the run */
        stop?: RunStop
        /** the messages sent while this run works (#637). it ends here, with the run */
        steering?: RunSteering
        /**
         * ST5-B: the worker shuts down and handed this run to another worker. `requested`
         * is true once the agent was stopped for it; `queueContinue` then queues the run
         * that goes on, before the run mark is closed
         */
        handOff?: { requested: () => boolean; queueContinue: () => Promise<void> }
    }
) {
    const billingSource: BillingSource = options?.billingSource ?? 'CREDITS'
    let hasError = false
    let currentTurn: AccumulatedTurn = {
        thoughts: '',
        content: '',
        blocks: [],
        modifiedFiles: new Set(),
        hasError: false,
    }
    // the thought still being written. the next block or the end of the turn closes it, and
    // the time it ran is saved, so the chat says "Thought for 6s" after a reload (#658)
    let openThought: { block: any; startedAt: number } | null = null
    const closeThought = () => {
        if (!openThought) return
        openThought.block.durationMs = Math.max(0, Date.now() - openThought.startedAt)
        openThought = null
    }

    const storage = new PrismaDurableStepStorage(prisma)
    const kernel =
        options?.kernel ||
        new DurableStepKernel({
            storage,
            workerId: `worker-${process.pid}`,
        })

    if (!kernel.getCurrentEpoch(sessionId)) {
        try {
            await kernel.acquireLease(sessionId, 30000)
        } catch {
            // Intentionally swallowed: lease acquire fallback when running outside PostgreSQL
        }
    }

    // the base branch of the changes tab diff, read once per run
    let diffBase: Promise<string> | null = null
    const readDiffBase = () => (diffBase ??= readSessionBaseBranch(sessionId))

    // S2-A: each event of the run gets a number and is kept while the run works
    const replay = createRunReplay({ redis: redisPub, sessionId })
    await replay.clear()
    // S3-A: saves run behind the stream, in order, so an event never waits for the database
    const saves = createSaveQueue({
        sessionId,
        isFence: (error) => error instanceof StaleEpochError,
    })

    // the agent's last words: the summary for a pull request, a reply or a review
    let lastAssistantText = ''
    // F0: the time of the model and of the tools
    const watchTiming = runTiming.watch(sessionId)
    let runFinished = false
    // the run ended with a stop (#637): no pull request, its work is only backed up
    let runStopped = false
    // the run ended before the task was done and waits for the user (ST1-B, ST6-B): no pull
    // request and no "finished", its work is only backed up
    let runWaiting: RunWaiting | null = null
    const handedOff = () => options?.handOff?.requested() === true
    // a stopped run that backs up its work (#670): ends just before the last write of the run
    let endClosing: (() => Promise<void>) | null = null

    // the end of the run, once: the github step for sessions the github app started,
    // otherwise the task branch and pull request
    const finishRun = async (runHasError: boolean) => {
        if (runFinished) return
        runFinished = true
        // a run handed to another worker goes on there, in the same sandbox (ST5-B)
        if (handedOff()) return
        const activeSandbox = sandbox || E2BSandboxService.getActiveSandbox(sessionId)
        // no github step and no pull request for a run that was stopped or that waits for
        // the user. its work is committed and pushed to the task branch, so it is not only
        // in the sandbox
        if (runStopped || runWaiting) {
            // the lists say stopped now, like the chat. the run mark stays until the push ended
            if (runStopped) {
                endClosing = await startRunClosing({
                    sessionId,
                    vmStatus: runHasError ? 'FAILED' : 'STOPPED',
                })
                // the row says stopped: the backup after a stop is not time worked
                await workedTime.end({ sessionId })
                await E2BSandboxService.announceSessionStatus({ sessionId })
            }
            await backUpRunWork({ sessionId, sandbox: activeSandbox })
            await noteGithubRunPaused({
                sessionId,
                reason: runWaiting ?? 'stopped',
            }).catch((err: unknown) => {
                console.error(`[WORKER LISTENER] could not tell GitHub about ${sessionId}:`, err)
            })
            return
        }
        const handled = await finishGithubRun({
            sessionId,
            sandbox: activeSandbox,
            hasError: runHasError,
            summary: lastAssistantText,
        }).catch((err: unknown) => {
            console.error(`[WORKER LISTENER] github step failed for session ${sessionId}:`, err)
            return true
        })
        if (handled || !activeSandbox) return
        if (runHasError) {
            // a run that failed opens no pull request, but its work is kept on the branch
            await backUpRunWork({ sessionId, sandbox: activeSandbox })
            return
        }
        await handleAutonomousTaskBranchAndPr({
            sessionId,
            sandbox: activeSandbox,
        }).catch(() => {
            // Intentionally swallowed: Autonomous PR creation fallback
        })
    }

    // waitForDiff: only the run's last save waits for the git diff. Mid-run the diff is read
    // in the background, so the next turn's text is not held behind `git status` in the sandbox
    // S3-A: the turn is taken at once (the next turn starts empty) and saved behind the stream
    const persistTurnMessage = (waitForDiff = false): Promise<void> => {
        closeThought()
        const turn = currentTurn
        const streamSeq = replay.lastSeq()
        currentTurn = {
            thoughts: '',
            content: '',
            blocks: [],
            modifiedFiles: new Set(),
            hasError: false,
        }
        if (turn.content.trim()) {
            lastAssistantText = turn.content
        }
        if (!turn.content && !turn.thoughts && turn.blocks.length === 0 && !turn.hasError) {
            return saves.drain()
        }
        return saves.enqueue(() => saveTurnMessage({ turn, streamSeq, waitForDiff }))
    }

    const saveTurnMessage = async (data: {
        turn: AccumulatedTurn
        streamSeq: number | null
        waitForDiff: boolean
    }) => {
        const { turn: currentTurn, streamSeq, waitForDiff } = data
        try {
            console.log(
                `[WORKER LISTENER] Persisting turn message for session '${sessionId}' with ${currentTurn.blocks.length} blocks...`
            )

            const lastMessage = await prisma.message.findFirst({
                where: { sessionId },
                orderBy: { sequence: 'desc' },
                select: { sequence: true },
            })
            const nextSequence = (lastMessage?.sequence ?? 0) + 1

            const finalContent =
                currentTurn.content ||
                (currentTurn.hasError
                    ? currentTurn.errorMessage || 'Agent Execution Error'
                    : currentTurn.blocks.length > 0
                      ? ''
                      : 'Completed')

            await prisma.message.create({
                data: {
                    sessionId,
                    role: 'ASSISTANT',
                    content: finalContent,
                    status: currentTurn.hasError ? 'error' : 'done',
                    sequence: nextSequence,
                    blocks: currentTurn.blocks.length > 0 ? (currentTurn.blocks as any) : undefined,
                    ...(streamSeq === null ? {} : { streamSeq }),
                },
            })

            console.log(
                `[WORKER LISTENER] Successfully persisted assistant message (sequence: ${nextSequence}) for session '${sessionId}'`
            )

            // Atomically commit completed MODEL_INFERENCE step to DurableStep in PostgreSQL
            if (kernel.getCurrentEpoch(sessionId)) {
                try {
                    await kernel.commitStep({
                        sessionId,
                        stepType: 'MODEL_INFERENCE',
                        output: {
                            content: finalContent,
                            blocks: currentTurn.blocks,
                        },
                    })
                } catch (stepErr: any) {
                    if (stepErr instanceof StaleEpochError) {
                        console.warn(
                            `[WORKER LISTENER] Fencing detected for session '${sessionId}': StaleEpochError on MODEL_INFERENCE commit`
                        )
                        hasError = true
                    }
                }
            }

            // Real git diff & status streamed from sandbox repository (deprecating per-turn s3 file sync)
            const activeSandbox = sandbox || E2BSandboxService.getActiveSandbox(sessionId)
            if (activeSandbox) {
                const diff = readDiffBase().then((base) =>
                    updateSandboxGitDiff(sessionId, activeSandbox, base)
                )
                if (waitForDiff) await diff
                else
                    void diff.catch((diffErr) =>
                        console.warn(
                            `[WORKER LISTENER] git diff after the turn failed for ${sessionId}:`,
                            diffErr
                        )
                    )
            }
        } catch (err) {
            console.error(
                `[WORKER LISTENER] Failed to persist message for session ${sessionId}:`,
                err
            )
        }
    }

    // the agent works from here until the run ends (#672)
    await workedTime.start({ sessionId })
    try {
        for await (const event of stream) {
            // a save found the run taken by another worker: this one stops here
            if (saves.fenced()) throw saves.fenced()
            const parsedEvent = JSON.parse(event.data)
            watchTiming(parsedEvent)
            console.log(
                `[WORKER LISTENER -> REDIS] Session '${sessionId}' -> Publishing event '${parsedEvent.type || 'unknown'}'`
            )

            const eventType = parsedEvent.type
            // the end of a run that failed says so: the server sends no "finished" for it
            // the end of a run that failed says so: the server sends no "finished" for it.
            // nor for a run that waits for the user or goes on on another worker
            // the agent stopped for the hand-off: the chat shows no "Stopped" (ST5-B)
            if (eventType === 'AgentInterrupt' && handedOff()) continue

            // S2-A: numbered and kept before it is sent, so a tab that joins mid-run gets it
            const published = replay.stamp(
                eventType === 'AgentEnd' && hasError && !parsedEvent.stopped
                    ? { ...parsedEvent, failed: true }
                    : eventType === 'AgentEnd' && handedOff()
                      ? { ...parsedEvent, handedOff: true }
                      : eventType === 'AgentEnd' && runWaiting && !parsedEvent.stopped
                        ? { ...parsedEvent, waiting: runWaiting }
                        : parsedEvent
            )
            replay.keep(published)

            // publish to socket rooms if redis is connected
            if (redisPub.status === 'ready') {
                await redisPub.publish(`session_events:${sessionId}`, published).catch(() => {
                    // Intentionally swallowed: Suppress Redis publish failure during offline/test execution
                })
            }

            // every agent step counts as sandbox activity (throttled), so a busy sandbox is
            // never paused by the idle sweeper
            void E2BSandboxService.keepSandboxAlive({ sessionId }).catch(() => {
                // Intentionally swallowed: keep-alive is best effort
            })

            if (eventType === 'ThinkingChunk') {
                const chunk = parsedEvent.content || parsedEvent.data?.content || ''
                if (chunk) {
                    currentTurn.thoughts += chunk
                    const lastBlock = currentTurn.blocks[currentTurn.blocks.length - 1]
                    if (lastBlock && lastBlock.type === 'thinking') {
                        lastBlock.content += chunk
                    } else {
                        const block = { type: 'thinking', content: chunk }
                        currentTurn.blocks.push(block)
                        openThought = { block, startedAt: Date.now() }
                    }
                }
            } else if (eventType === 'StreamChunk') {
                const chunk = parsedEvent.content || parsedEvent.data?.content || ''
                if (chunk) {
                    closeThought()
                    currentTurn.content += chunk
                    const lastBlock = currentTurn.blocks[currentTurn.blocks.length - 1]
                    if (lastBlock && lastBlock.type === 'text') {
                        lastBlock.content += chunk
                    } else {
                        currentTurn.blocks.push({ type: 'text', content: chunk })
                    }
                }
            } else if (eventType === 'ToolCallStart') {
                const tc = parsedEvent.toolCall || parsedEvent.data?.toolCall || {}
                const toolName = tc.name || 'tool'
                const toolInput = tc.input || tc.args || {}
                const toolCallId = tc.id || `tool-${Date.now()}`

                closeThought()
                currentTurn.blocks.push({
                    type: 'command',
                    toolCallId,
                    toolName,
                    toolInput,
                    status: 'running',
                    output: '',
                })

                // Strictly filter modified files by mutating tools only; never flag read-only tools (read_file, grep, find)
                if (MUTATING_TOOL_NAMES.has(toolName.toLowerCase())) {
                    const filePath = toolInput.filePath || toolInput.path || toolInput.file
                    if (filePath && typeof filePath === 'string') {
                        currentTurn.modifiedFiles.add(filePath)
                    }
                }
            } else if (eventType === 'ToolExecutionUpdate') {
                const toolCallId = parsedEvent.toolCallId || parsedEvent.data?.toolCallId
                const chunk = parsedEvent.chunk || parsedEvent.data?.chunk || ''
                if (toolCallId && chunk) {
                    const block = currentTurn.blocks.find(
                        (b) => b.type === 'command' && b.toolCallId === toolCallId
                    )
                    if (block) {
                        block.output = `${block.output || ''}${chunk}`
                    }
                }
            } else if (eventType === 'ToolCallResult') {
                const result = parsedEvent.result || parsedEvent.data?.result || {}
                const toolCallId =
                    parsedEvent.toolCallId || parsedEvent.data?.toolCallId || result.toolCallId
                const block = currentTurn.blocks.find(
                    (b) => b.type === 'command' && (!toolCallId || b.toolCallId === toolCallId)
                )
                if (block) {
                    block.status = result.error ? 'error' : 'success'
                    block.output =
                        result.output ||
                        result.content ||
                        result.error ||
                        block.output ||
                        shortResultText(result) ||
                        ''
                    // the answer of a question is its result: the card shows it after a reload
                    if (block.toolName === 'ask_question' && typeof result.result === 'string') {
                        block.output = result.result
                    }
                }

                // Query updated git status & diff when mutating tools or shell commands finish
                const isMutatingOrCommand =
                    block &&
                    (MUTATING_TOOL_NAMES.has((block.toolName || '').toLowerCase()) ||
                        ['bash', 'shell', 'command', 'terminal'].includes(
                            (block.toolName || '').toLowerCase()
                        ))
                if (isMutatingOrCommand) {
                    const activeSandbox = sandbox || E2BSandboxService.getActiveSandbox(sessionId)
                    if (activeSandbox) {
                        void readDiffBase().then((base) =>
                            updateSandboxGitDiff(sessionId, activeSandbox, base)
                        )
                        void updateSandboxListeningPort(sessionId, activeSandbox)
                        // PV5: a dev server binds a moment after its command returns: the
                        // ports are read again about 2 s and 6 s later (shell commands only)
                        if (!MUTATING_TOOL_NAMES.has((block?.toolName || '').toLowerCase())) {
                            schedulePortRechecks({
                                sessionId,
                                isCurrent: () =>
                                    (sandbox || E2BSandboxService.getActiveSandbox(sessionId)) ===
                                    activeSandbox,
                                check: () => updateSandboxListeningPort(sessionId, activeSandbox),
                            })
                        }
                    }
                }

                // Atomically commit completed TOOL_EXECUTION step to DurableStep in PostgreSQL,
                // behind the stream (S3-A): a stale lease stops the loop at its next event
                if (kernel.getCurrentEpoch(sessionId)) {
                    const step = {
                        sessionId,
                        stepType: 'TOOL_EXECUTION' as const,
                        opId: toolCallId,
                        durationMs:
                            typeof result.durationMs === 'number' ? result.durationMs : null,
                        input: block?.toolInput,
                        output: {
                            exitCode: result.exitCode ?? (result.error ? 1 : 0),
                            output: result.output || result.content || result.error || '',
                        },
                    }
                    void saves.enqueue(async () => {
                        try {
                            await kernel.commitStep(step)
                        } catch (stepErr: any) {
                            if (stepErr instanceof StaleEpochError) {
                                console.warn(
                                    `[WORKER LISTENER] Fencing detected for session '${sessionId}': StaleEpochError on TOOL_EXECUTION commit`
                                )
                                hasError = true
                                throw stepErr
                            }
                        }
                    })
                }
            } else if (eventType === 'TurnEnd') {
                void persistTurnMessage()
            } else if (eventType === 'SteeringDelivered') {
                // the agent now reads these messages (#637): they go after the turn that
                // ran while they waited, so the saved order is the order the agent saw
                void persistTurnMessage()
                const sequences = (Array.isArray(parsedEvent.messages) ? parsedEvent.messages : [])
                    .map((message: any) => message?.sequence)
                    .filter((sequence: unknown) => Number.isInteger(sequence))
                void saves.enqueue(() =>
                    moveMessagesToEnd({ db: prisma, sessionId, sequences }).catch(
                        (error: unknown) => {
                            console.warn(
                                `[WORKER LISTENER] could not order the steering messages of ${sessionId}:`,
                                error
                            )
                        }
                    )
                )
            } else if (eventType === 'TurnLimitReached') {
                // ST1-B: the chat shows "Step limit reached" with Continue
                runWaiting = 'step_limit'
                closeThought()
                currentTurn.blocks.push({ type: 'step_limit', limit: parsedEvent.limit })
            } else if (eventType === 'QuestionParked') {
                // ST6-B: nobody answered in time. The card stays open, the answer of the user
                // starts the next run
                runWaiting = 'question'
                const block = currentTurn.blocks.find(
                    (b) => b.type === 'command' && b.toolCallId === parsedEvent.questionId
                )
                if (block) block.parked = true
            } else if (eventType === 'AgentEnd') {
                if (parsedEvent.stopped === true) {
                    runStopped = true
                    const closed = closeStoppedTurn(currentTurn)
                    currentTurn.content = closed.content
                    currentTurn.blocks = closed.blocks
                }
                await persistTurnMessage()
                await finishRun(hasError)
            } else if (eventType === 'AgentUsage') {
                await updateCredits(sessionId, parsedEvent, billingSource, options?.freePlan)
            } else if (eventType === 'AgentError') {
                // the card after a free plan (R2-B) is not a failure: the run wrote its plan
                const isFreePlanEnd = parsedEvent.code === FREE_PLAN_USED_CODE
                const errorText = parsedEvent.error || parsedEvent.message
                if (!isFreePlanEnd) {
                    hasError = true
                    currentTurn.hasError = true
                    currentTurn.errorMessage = errorText
                }
                // the code and provider let the web word the card the same after a reload
                currentTurn.blocks.push({
                    type: 'error',
                    error: errorText || 'Agent Execution Error',
                    ...pickErrorFacts(parsedEvent),
                })
                void persistTurnMessage()
                console.error(
                    `[WORKER LISTENER] Session '${sessionId}' AgentError received:`,
                    errorText
                )
            }
        }
    } catch (e: any) {
        hasError = true
        console.error(`[WORKER LISTENER] Stream ended for ${sessionId}: ${e?.message || e}`)
    } finally {
        void runTiming.finish({ sessionId, redis: redisPub })
        await persistTurnMessage(true)
        // S2-A: the run is over and saved: its kept events go
        await replay.clear()
        await finishRun(hasError)
        // the time worked ends here, before a run that follows can start its own
        await workedTime.end({ sessionId })
        // ST5-B: the run that goes on is queued with the messages that nobody took
        if (handedOff()) {
            await options?.handOff?.queueContinue().catch((error: unknown) => {
                console.error(`[WORKER LISTENER] could not hand on the run of ${sessionId}`, error)
            })
        }
        // messages that nobody took start a run right after this one (#637): the session
        // keeps showing as running, not idle in between (R4). written before the run mark
        // is closed, so a prompt that comes after the close always writes after this
        const runFollows = !runStopped && (await options?.steering?.hasWaiting()) === true
        console.log(
            `[WORKER LISTENER] Stream finished for session '${sessionId}'. Setting Prisma session status -> ${runFollows ? 'RUNNING (a run follows)' : hasError ? 'FAILED' : 'PARKED'}`
        )
        await endClosing?.()
        await prisma.session
            .update({
                where: { id: sessionId },
                // the agent run ends here. the sandbox (sandboxStatus) keeps running for the
                // preview, terminal and next prompt until the idle sweeper pauses it
                data: {
                    vmStatus: runFollows ? 'RUNNING' : hasError ? 'FAILED' : 'STOPPED',
                    status: hasError ? 'FAILED' : 'PARKED',
                    leaseOwner: null,
                    leaseExpiresAt: null,
                },
            })
            .catch(() => {
                // Intentionally swallowed: DB fallback during stream cleanup
            })
        // messages that nobody took start a normal run. after a stop only the ones sent after
        // it do (#637, #670): the start of that run then marks the session as starting
        await options?.steering?.end({ discard: runStopped })
        options?.stop?.end()
    }
}

/** sends one event of a run to the server (redis `session_events:<sessionId>`) */
export type PublishRunEvent = (sessionId: string, event: Record<string, unknown>) => Promise<void>

export const publishRunEvent: PublishRunEvent = async (sessionId, event) => {
    // waits while the connection opens: CreditsLow and SpendLimitReached are sent once
    await publishWhenReady({
        client: redisPub,
        channel: `session_events:${sessionId}`,
        message: JSON.stringify(event),
    }).catch((error: unknown) => {
        console.warn(`[WORKER LISTENER] could not publish ${String(event.type)}`, error)
    })
}

// records token usage. CREDITS runs are charged to the wallet; OWN_KEY runs are paid
// by the user's provider, so they are recorded for display only.
async function updateCredits(
    sessionId: string,
    event: any,
    billingSource: BillingSource,
    freePlan?: boolean
) {
    await chargeRunUsage(sessionId, event, billingSource, publishRunEvent, { freePlan })
}

/**
 * One AgentUsage event of a run: the usage is saved, a run on credits is charged, and the
 * charge is checked against the low balance alert and the spend limits (#638). `publish`
 * sends CreditsLow and SpendLimitReached to the server.
 */
export async function chargeRunUsage(
    sessionId: string,
    event: any,
    billingSource: BillingSource,
    publish: PublishRunEvent,
    options?: { freePlan?: boolean }
) {
    const freePlan = options?.freePlan === true
    try {
        const session = await prisma.session.findUnique({
            where: { id: sessionId },
            select: { userId: true },
        })
        if (!session) return

        // cache writes and reads are charged at their own rates, web searches per search
        const {
            inputTokens: plainInputTokens,
            outputTokens: completionTokens,
            cacheWriteTokens,
            cacheWrite1hTokens,
            cacheReadTokens,
            webSearches,
        } = readUsageTokens(event)
        // the saved event counts every input token: plain, cache writes and cache reads
        const inputTokens = plainInputTokens + cacheWriteTokens + cacheReadTokens
        const totalTokens = inputTokens + completionTokens
        const model = event.model || DEFAULT_WALLET_MODEL
        const now = new Date()
        const periodStart = startOfUtcMonth(now)
        const periodEnd = startOfNextUtcMonth(now)

        const calculatedCost = calculateGenerationCost({
            modelName: model,
            inputTokens: plainInputTokens,
            outputTokens: completionTokens,
            cacheWriteTokens,
            cacheWrite1hTokens,
            cacheReadTokens,
            webSearches,
        })
        const metadata = usageEventMetadata({
            event,
            cacheWriteTokens,
            cacheWrite1hTokens,
            cacheReadTokens,
            webSearches,
        })
        // R7: one id per model call, so a retry or a second delivery never charges twice
        const externalRequestId =
            typeof event.usageId === 'string' && event.usageId ? `run:${event.usageId}` : undefined

        console.log(
            `[WORKER LISTENER] Recording UsageEvent for session '${sessionId}': model=${model}, plainInputTokens=${plainInputTokens}, cacheWriteTokens=${cacheWriteTokens}, cacheReadTokens=${cacheReadTokens}, completionTokens=${completionTokens}, costInCents=${calculatedCost}`
        )

        let balanceAfter: number | null = null
        // this charge took the balance under the user's alert amount (#638)
        let creditsLow = false
        const charge = () =>
            prisma.$transaction(async (tx) => {
                // G1: a free run is paid from the FreePlan row; the wallet is not touched
                if (freePlan) {
                    await tx.freePlan.updateMany({
                        where: { sessionId },
                        data: { spentInCents: { increment: calculatedCost } },
                    })
                } else if (session.userId && billingSource === 'CREDITS') {
                    const updated = await tx.user.update({
                        where: { id: session.userId },
                        data: {
                            creditBalance: {
                                decrement: calculatedCost,
                            },
                        },
                        select: { creditBalance: true, lowBalanceAlertCents: true },
                    })
                    balanceAfter = updated.creditBalance
                    // the one rule, shared with the server's own charges (@december/shared)
                    creditsLow = crossedLowCreditsAmount({
                        balanceBefore: updated.creditBalance + calculatedCost,
                        balanceAfter: updated.creditBalance,
                        alertCents: updated.lowBalanceAlertCents,
                    })
                    if (creditsLow) {
                        // a new drop under the amount: the mark of the drop before it (before a
                        // top-up) is cleared, so the server sends one alert for this one
                        await tx.user.updateMany({
                            where: { id: session.userId, lowBalanceAlertedAt: { not: null } },
                            data: { lowBalanceAlertedAt: null },
                        })
                    }
                }

                await tx.usageEvent.create({
                    data: {
                        userId: session.userId,
                        sessionId,
                        model,
                        inputTokens,
                        outputTokens: completionTokens,
                        totalTokens,
                        // the user sees "Free plan $0.00"; December's cost is in the metadata
                        costInCents: freePlan ? 0 : calculatedCost,
                        ...(freePlan
                            ? {
                                  metadata: {
                                      ...(metadata ?? {}),
                                      freePlan: true,
                                      freeCostInCents: calculatedCost,
                                  },
                              }
                            : metadata
                              ? { metadata }
                              : {}),
                        ...(externalRequestId ? { externalRequestId } : {}),
                        billingSource,
                        periodStart,
                        periodEnd,
                    },
                })
            })
        const charged = await chargeOnce(charge)
        if (!charged) return
        // a free run has no wallet alerts and no spend limits: its cap is G4
        if (freePlan) return

        // this charge took the balance under the alert amount: the server tells the user
        // once (#636). it is not sent again until a top-up takes the balance back over
        if (creditsLow && balanceAfter !== null) {
            await publish(sessionId, { type: 'CreditsLow', balanceInCents: balanceAfter })
        }

        // C1: this charge took the balance to $0 or under. the server stops the run with
        // reason `credits`; the call that got there stays charged
        if (balanceAfter !== null && balanceAfter <= 0) {
            await publish(sessionId, { type: 'OutOfCredits', balanceInCents: balanceAfter })
        }

        // spend limits (#638): when the session or the day of the user reached its amount,
        // the server stops this run with reason `limit` and asks the user to continue
        const reached = await checkRunSpend({
            userId: session.userId,
            sessionId,
            billingSource,
            store: prismaSpendLimitStore,
        })
        if (reached) await publish(sessionId, spendLimitEvent(reached))
    } catch (err) {
        console.error(
            `[WORKER LISTENER] Failed to record token usage and update credits for session ${sessionId}:`,
            err
        )
    }
}
