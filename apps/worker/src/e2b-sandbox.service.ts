import { runAgentLoop, AgentHarness, CREDITS_COMPACT_RATIO } from '@december/agent'
import { prisma } from '@december/database'
import { modelReadsImages } from '@december/providers'
import { e2bEnvTag, isGithubRun, sessionStatusChannel } from '@december/shared'
import { toSessionRepoFullName } from '@december/shared/secret-scope'
import {
    AskQuestionTool,
    CORE_TOOLS,
    DEFERRED_TOOLS,
    FindFilesTool,
    GrepSearchTool,
    LsTool,
    ReadFileTool,
    UpdatePlanTool,
} from '@december/tools'
import { NotFoundError, Sandbox } from 'e2b'
import Redis from 'ioredis'

import {
    createMemoryTool,
    loadAccountContext,
    readSessionTitle,
    withAccountContext,
} from './account-context'
import { artifactSharedEvent } from './artifacts'
import { readJobAttachments, writeTurnAttachments } from './attachments'
import { restoreBrowserProfile } from './browser-profile'
import { createPlaceInLine, isAnyoneWaiting, readPlacesAhead } from './computer-line'
import { moveToNewComputer } from './computer-move'
import {
    COMPUTER_PROMPT_LINE,
    SANDBOX_APPS_PROMPT_LINE,
    TEST_LOGIN_PROMPT_LINE,
    computerToolFor,
} from './computer-tool'
import {
    connectAgentMcpServers,
    disconnectAgentMcpServers,
    loadPluginFiles,
    loadUserConnections,
    pickTurnSkills,
} from './connections'
import { CONTEXT_PICTURES_LIVE_1H_MS } from './context-pictures'
import { envInt } from './env-number'
import {
    finishFreeRun,
    FREE_PLAN_MAX_MS,
    FREE_PLAN_MAX_TURNS,
    FREE_PLAN_TOOLS,
    freePlanUsedEvent,
    withFreePlan,
} from './free-plan'
import {
    gitAuthEnv,
    resolveGitToken,
    resolveSessionGit,
    toRepoPath,
    withGitToken,
} from './git-remote'
import { getGithubRunToken, prepareGithubWorkspace } from './github-run'
import { runModelConfig, usesLongPromptCache } from './llm-source'
import { waitForMachineStart } from './machine-start'
import { createModelAlivePulse } from './model-alive'
import { clearPendingQuestion } from './pending-question'
import {
    activePlugins,
    connectPluginMcpServers,
    installPluginsInSandbox,
    pluginMcpServers,
    pluginSkillRows,
} from './plugins'
import { gitIdentityCommand } from './pr-opening'
import { projectRules } from './project-rules'
import { loadOpenPullRequestTool } from './pull-request-tool'
import { finishRecording } from './recording-finish'
import { publishWhenReady, waitUntilReady } from './redis-subscriber'
import { RemotePlatformAdapter } from './remote-operations'
import {
    cloneRepo,
    completeHistory,
    emptyWorkspace,
    RepoCloneError,
    updateRepo,
} from './repo-clone'
import {
    installCommandsFor,
    loadRepoSetup,
    projectCommandsOf,
    runSetupCommands,
    setupFailedNote,
} from './repo-setup'
import {
    accountHasRoom,
    forgetSnapshot,
    markSnapshotUsed,
    refreshSnapshot,
    usableSnapshot,
} from './repo-snapshot'
import { buildRunSkills, loadSandboxRepoSkills } from './run-skills'
import { failedRunEvents, runKillableCommand, stoppableRun, untilStopped } from './run-stop'
import { createCloudBeforeStop } from './run-stop-checks'
import { runTiming } from './run-timing'
import {
    busyWordsOf,
    isE2bFull,
    isSandboxBusy,
    retryTooFast,
    SandboxBusyError,
    TOO_FAST_WAITS_MS,
    toSandboxBusy,
} from './sandbox-busy'
import { CONNECT_RETRY_WAITS_MS, retryUnlessGone } from './sandbox-connect'
import { exitCodeOfCommandError, SandboxNotConnectedError } from './sandbox-connection'
import { ENVIRONMENT_PROBE_TIMEOUT_MS, probeSandboxEnvironment } from './sandbox-environment'
import {
    BUSY_RETRY_MS,
    BUSY_WAIT_MS,
    E2B_SANDBOX_TIMEOUT_MS,
    LINE_LOOK_MS,
    releaseSandboxSlot,
    reserveSandboxSlot,
    takeIdleComputers,
    touchSandboxActivity,
} from './sandbox-limits'
import { applySecretsToSandbox, secretEnvsOf, toSecretEnvs } from './sandbox-secrets'
import { ensureNewWorkspace, ensureWorkspaceDir } from './sandbox-workspace'
import {
    loadSavedConversation,
    loadSavedEnvironment,
    prismaSavedConversationStore,
    savedConversationRepository,
} from './saved-conversation'
import { ScreenService } from './screen.service'
import { buildDenyRulesHook, buildTurnPrompt, createTurnCheckpoint } from './session-commands'
import { sessionUsageToolFor } from './session-usage-tool'
import { createShareFileTool, SHARE_FILE_PROMPT_LINE } from './share-file-tool'
import { shellQuote } from './shell-quote'
import { END_WAIT_MS, reportedBeforeEnd } from './step-queue'
import { loadSuggestSetupTool, SUGGEST_SETUP_PROMPT_LINE } from './suggest-setup-tool'
import { settleTaskBranch, withSandboxNote } from './task-branch'
import { TerminalBridgeService } from './terminal-bridge.service'
import { SILENT_END_MESSAGE, TURN_END_PROMPT_LINE } from './turn-end-reply'
import { viewImageToolFor } from './view-image-tool'
import { startWarmComputer, takeWarmComputer, WARM_FRESH_MS } from './warm-computer'
import { workedTime } from './worked-time'

import type { ComputerMoveDeps } from './computer-move'
import type {
    ProvisionSandboxInput,
    ProvisionSandboxResult,
    ExecuteSandboxCommandInput,
    ExecuteSandboxCommandResult,
    RunAgentSessionInput,
    DestroySandboxInput,
    EmitSessionEventInput,
    EmitRunFailureInput,
    OpenSandboxForBackupInput,
    PauseSandboxInput,
    ResumeSandboxInput,
    SandboxStillThereInput,
    AcquireSessionSandboxInput,
    ExtendSandboxTimeoutInput,
    KeepSandboxAliveInput,
    HandleDisconnectInput,
    EphemeralTaskInput,
    EphemeralTaskResult,
    WakeSandboxInput,
    WakeSandboxResult,
} from './e2b-sandbox.types'
import type { RepoRef } from './repo-setup'
import type { SteeringItem } from './run-steering'
import type { WarmRequest } from './warm-computer'
import type { AgentMessage } from '@december/shared'

let redisPub: Redis | null = null

const getRedisPub = (): Redis => {
    if (!redisPub) {
        const isProd = process.env.NODE_ENV === 'production'
        if (isProd && !process.env.REDIS_URL) {
            throw new Error('REDIS_URL must be configured in production for Worker.')
        }
        const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'
        redisPub = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisPub.on('error', () => {
            // Intentionally swallowed: Suppress unhandled redis connection error noise in test environment
        })
        // lazy with no offline queue: nothing opens it by itself, and an event sent before
        // "ready" is lost. open it now
        redisPub.connect().catch(() => {
            // Intentionally swallowed: redis is offline (tests); the client tries again
        })
    }
    return redisPub
}

// E2B lifetime without activity; keepSandboxAlive pushes it forward while the sandbox is busy
const SANDBOX_TIMEOUT_MS = E2B_SANDBOX_TIMEOUT_MS
// the E2B template a new sandbox starts from (E2B_TEMPLATE)
const E2B_TEMPLATE = process.env.E2B_TEMPLATE?.trim() || 'base'
const KEEP_ALIVE_THROTTLE_MS = 60 * 1000
const lastKeepAliveAt = new Map<string, number>()

// Active sandboxes cache in worker memory
const activeSandboxes = new Map<string, any>()

// handles to sandboxes another worker started, for the terminal and the screen (B3)
const remoteSandboxes = new Map<string, { vmId: string; sandbox: any }>()

// Active platform adapters tracking for graceful detach
const activeAdapters = new Set<RemotePlatformAdapter>()

// Mock client override for testing
let mockClientOverride: any = null

const setMockClient = (mock: any) => {
    mockClientOverride = mock
}

const resetMockClient = () => {
    mockClientOverride = null
    activeSandboxes.clear()
    remoteSandboxes.clear()
    activeAdapters.clear()
    TerminalBridgeService.resetForTesting()
}

const emitSessionEvent = async (data: EmitSessionEventInput): Promise<void> => {
    const { sessionId, event } = data
    const payload = JSON.stringify(event)
    try {
        // waits while the connection opens, so the first event is not lost
        await publishWhenReady({
            client: getRedisPub(),
            channel: `session_events:${sessionId}`,
            message: payload,
        })
    } catch {
        // Intentionally swallowed: Redis pub connection fallback in test environment
    }
    // the lists show "Computer on" and the Running filter counts it: they hear it here, at
    // every start, wake, pause and stop of a computer
    if (event.type === 'SandboxStatus') await announceSessionStatus({ sessionId })
}

/**
 * The run state of the session changed in the database (R2): the server reads the row
 * again and tells the owner's open tabs, and clears the cached lists.
 */
const announceSessionStatus = async (data: { sessionId: string }): Promise<void> => {
    const { sessionId } = data
    try {
        await publishWhenReady({
            client: getRedisPub(),
            channel: sessionStatusChannel(sessionId),
            message: '{}',
        })
    } catch {
        // Intentionally swallowed: the lists still read the status on their next refresh
    }
}

/**
 * A run that fails before the agent starts (no key, no credits, no sandbox): the error,
 * then the end of the run, so the server does not keep the run marked as failed (#637).
 */
const emitRunFailure = async (data: EmitRunFailureInput): Promise<void> => {
    const { sessionId, error } = data
    for (const event of failedRunEvents(error)) {
        await emitSessionEvent({ sessionId, event })
    }
}

/**
 * The computer of a new sandbox, the fastest one there is: the warm one that started while
 * the user wrote (F9), one from the kept image of the repository (F8), or a new one from the
 * template. An image E2B no longer has is forgotten, and the template takes its place.
 */
const startComputer = async (data: {
    sessionId: string
    userId?: string
    apiKey: string
    template: string
    timeoutMs: number
    envs: Record<string, string>
    snapshot: { snapshotId: string } | null
    repoRef: RepoRef | null
    warm: WarmRequest | null
    isStopped?: () => boolean
}): Promise<{
    sandbox: Sandbox
    source: 'warm' | 'snapshot' | 'new'
    hasRepo: boolean
    hasInstall: boolean
    lockfilesChanged: boolean
    /** the branch the repository is on, when it was read moments ago */
    freshBranch?: string
}> => {
    const { sessionId, userId, apiKey, template, timeoutMs, envs, snapshot, repoRef, warm } = data
    const { isStopped } = data
    const taken = warm ? await takeWarmComputer({ request: warm, redis: getRedisPub() }) : null
    if (taken) {
        try {
            const sandbox = await Sandbox.connect(taken.sandboxId, { apiKey, timeoutMs })
            const { hasInstall, lockfilesChanged } = taken
            const isFresh =
                taken.branch !== null &&
                taken.branch === warm?.branch &&
                Date.now() - taken.readAt < WARM_FRESH_MS
            return {
                sandbox,
                source: 'warm',
                hasRepo: true,
                hasInstall,
                lockfilesChanged,
                ...(isFresh ? { freshBranch: taken.branch! } : {}),
            }
        } catch (error) {
            console.warn(`[E2BSandboxService] the warm computer of ${sessionId} is gone:`, error)
        }
    }

    const create = (from: string) =>
        retryTooFast({
            isStopped,
            run: () =>
                Sandbox.create({
                    apiKey,
                    template: from,
                    timeoutMs,
                    // a backstop for the idle sweeper: at the timeout E2B pauses, never deletes
                    lifecycle: { onTimeout: 'pause' },
                    // E3: the stray sweep of the server finds computers by these
                    metadata: { env: e2bEnvTag(), sessionId, ...(userId ? { userId } : {}) },
                    envs: Object.keys(envs).length > 0 ? envs : undefined,
                }),
        })
    if (snapshot && repoRef) {
        try {
            const sandbox = await create(snapshot.snapshotId)
            return {
                sandbox,
                source: 'snapshot',
                hasRepo: true,
                hasInstall: true,
                lockfilesChanged: false,
            }
        } catch (error) {
            if (isSandboxBusy(error)) throw error
            console.warn(`[E2BSandboxService] the image for ${sessionId} did not start:`, error)
            await forgetSnapshot({ ref: repoRef, snapshotId: snapshot.snapshotId })
        }
    }
    return {
        sandbox: await create(template),
        source: 'new',
        hasRepo: false,
        hasInstall: false,
        lockfilesChanged: false,
    }
}

/** room for a computer that no run asked for: a run that waits for one goes first */
const hasSpareComputer = async (): Promise<boolean> =>
    !(await isAnyoneWaiting(getRedisPub())) && (await accountHasRoom())

/** the `warm` job (F9): a computer for a prompt the user still writes */
const warmComputer = async (request: WarmRequest) =>
    process.env.E2B_API_KEY && !mockClientOverride
        ? startWarmComputer({
              request,
              template: E2B_TEMPLATE,
              redis: getRedisPub(),
              hasRoom: hasSpareComputer,
          })
        : ('SKIPPED' as const)

const provisionSandbox = async (data: ProvisionSandboxInput): Promise<ProvisionSandboxResult> => {
    const {
        sessionId,
        userId,
        apiKey,
        template,
        timeoutMs,
        backoffDelays,
        secrets,
        envs,
        gitToken,
        withoutRun = false,
        keepsWork = false,
        isStopped = () => false,
        stopSignal,
        onComputer,
    } = data
    const delays = backoffDelays || [1000, 3000, 7000]
    let lastError: any = null

    // the sandbox this session had before, read before the new id is saved (null: this is
    // its first). a sandbox that replaces another gets the pushed task branch back
    const previousSandboxId = await prisma.session
        .findUnique({ where: { id: sessionId }, select: { vmId: true } })
        .then(
            (row) => row?.vmId ?? null,
            () => null
        )
    // the replacement the chat is told about: a move brings the old files back, no row
    const replacedSandboxId = keepsWork ? null : previousSandboxId
    // a start of the Computer tab has no agent, so it leaves the agent status as it is: a
    // prompt that comes while it starts writes its own. a move (keepsWork) is part of a run
    const agentRuns = withoutRun && !keepsWork ? {} : { vmStatus: 'RUNNING' as const }

    // Construct unified environment variable map
    const envsMap: Record<string, string> = {}
    if (envs) {
        Object.assign(envsMap, envs)
    }
    // the same names as the secrets file: no name a shell cannot export, no system name
    Object.assign(envsMap, toSecretEnvs(secrets))

    // S3: the start of a run as step rows in the chat (computer, clone, branch). a start of
    // the Computer tab has no run and no chat rows
    const setupStep = async (
        step: 'computer' | 'clone' | 'branch' | 'install',
        state: 'running' | 'done' | 'failed',
        label: string,
        ms?: number
    ) => {
        if (withoutRun) return
        await emitSessionEvent({
            sessionId,
            event: { type: 'SetupStep', step, state, label, ...(ms === undefined ? {} : { ms }) },
        }).catch((error: unknown) => {
            console.warn(
                `[E2BSandboxService] could not send the setup step of ${sessionId}:`,
                error
            )
        })
    }
    const computerStarted = Date.now()
    if (!mockClientOverride) await setupStep('computer', 'running', 'Starting computer')

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            console.log(
                `[E2BSandboxService] Provisioning sandbox for session ${sessionId} (attempt ${attempt}/3)...`
            )

            if (mockClientOverride) {
                const mockClient = mockClientOverride
                const mockSandbox = await retryTooFast<any>({
                    run: () =>
                        mockClient.create({
                            sessionId,
                            template,
                            timeoutMs,
                            envs: Object.keys(envsMap).length > 0 ? envsMap : undefined,
                        }),
                    waitsMs: TOO_FAST_WAITS_MS.map(() => 0),
                })
                onComputer?.()
                const sId = mockSandbox.sandboxId || `mock-sandbox-${sessionId}`
                activeSandboxes.set(sessionId, mockSandbox)
                activeSandboxes.set(sId, mockSandbox)
                void TerminalBridgeService.onSandboxReady({ sessionId, sandbox: mockSandbox })

                await prisma.session
                    .update({
                        where: { id: sessionId },
                        data: {
                            vmId: sId,
                            ...agentRuns,
                            sandboxStatus: 'RUNNING',
                            // the start of this sandbox: a new one, or a resume
                            sandboxStartedAt: new Date(),
                            vmLastActivityAt: new Date(),
                        },
                    })
                    .catch(() => {
                        // Intentionally swallowed: DB fallback in test environment
                    })

                const sessionRecord = await prisma.session
                    .findUnique({
                        where: { id: sessionId },
                        select: {
                            repoUrl: true,
                            githubRepoUrl: true,
                            gitProvider: true,
                            branch: true,
                            gitRef: true,
                            userId: true,
                        },
                    })
                    .catch(() => null)

                const targetRepo = sessionRecord?.repoUrl || sessionRecord?.githubRepoUrl
                const targetBranch = sessionRecord?.branch || sessionRecord?.gitRef
                const effectiveUserId = userId || sessionRecord?.userId

                // the job's and the env's tokens are github tokens: never use them for another host
                const gitProvider = sessionRecord?.gitProvider ?? 'GITHUB'
                const effectiveToken =
                    (gitProvider === 'GITHUB' ? gitToken || envsMap['GITHUB_TOKEN'] : undefined) ||
                    (await resolveGitToken({
                        userId: effectiveUserId,
                        provider: gitProvider,
                        repoPath: toRepoPath({ repoUrl: targetRepo, provider: gitProvider }),
                    }))

                // the branch and the commit author from the user's settings (#637)
                const { taskBranch, author } = await resolveSessionGit({
                    sessionId,
                    userId: effectiveUserId,
                    provider: gitProvider,
                })

                let sandboxNote: string | null = null
                if (mockSandbox?.commands?.run) {
                    await mockSandbox.commands
                        .run(gitIdentityCommand(author, true), { cwd: '/workspace' })
                        .catch(() => {
                            // Intentionally swallowed: Git config mock fallback
                        })

                    if (targetRepo) {
                        const cloneUrl = withGitToken({
                            repoUrl: targetRepo,
                            token: effectiveToken,
                            provider: gitProvider,
                        })
                        // quoted: a branch name may hold ; $ | and other shell characters
                        const branchFlag = targetBranch ? ` -b ${shellQuote(targetBranch)}` : ''
                        await mockSandbox.commands
                            .run(`git clone${branchFlag} -- ${shellQuote(cloneUrl)} /workspace`, {
                                cwd: '/workspace',
                            })
                            .catch(() => {
                                // Intentionally swallowed: Git clone mock fallback
                            })

                        // the pushed task branch of the session, when the git host has it
                        sandboxNote = await settleTaskBranch({
                            sandbox: mockSandbox,
                            sessionId,
                            sandboxId: sId,
                            previousSandboxId: replacedSandboxId,
                            hasRepo: true,
                            branch: taskBranch,
                            baseBranch: targetBranch || 'main',
                            runFollows: !withoutRun,
                            publish: (event) => emitSessionEvent({ sessionId, event }),
                        })

                        await mockSandbox.commands
                            .run(
                                `${gitIdentityCommand(author)} && git checkout -B ${shellQuote(taskBranch)}`,
                                {
                                    cwd: '/workspace',
                                }
                            )
                            .catch(() => {
                                // Intentionally swallowed: Git task branch checkout mock fallback
                            })
                    } else {
                        await mockSandbox.commands
                            .run(
                                `git init && ${gitIdentityCommand(author)} && git checkout -B ${shellQuote(taskBranch)}`,
                                { cwd: '/workspace' }
                            )
                            .catch(() => {
                                // Intentionally swallowed: Git greenfield checkout mock fallback
                            })
                        sandboxNote = await settleTaskBranch({
                            sandbox: mockSandbox,
                            sessionId,
                            sandboxId: sId,
                            previousSandboxId: replacedSandboxId,
                            hasRepo: false,
                            branch: taskBranch,
                            baseBranch: 'main',
                            runFollows: !withoutRun,
                            publish: (event) => emitSessionEvent({ sessionId, event }),
                        })
                    }
                }

                await emitSessionEvent({
                    sessionId,
                    event: {
                        type: 'AgentStatus',
                        message: `E2B Sandbox provisioned successfully (mock)`,
                    },
                })

                return {
                    sandboxId: sId,
                    isMock: true,
                    ...(sandboxNote ? { sandboxNote } : {}),
                }
            }

            const sessionRecord = await prisma.session
                .findUnique({
                    where: { id: sessionId },
                    select: {
                        repoUrl: true,
                        githubRepoUrl: true,
                        gitProvider: true,
                        branch: true,
                        gitRef: true,
                        userId: true,
                        githubRun: true,
                    },
                })
                .catch(() => null)

            const effectiveApiKey = apiKey || process.env.E2B_API_KEY
            if (!effectiveApiKey) {
                // Dev mode fallback when no key available
                const mockId = `mock-sandbox-${sessionId}`
                activeSandboxes.set(sessionId, { sandboxId: mockId, isMock: true })
                activeSandboxes.set(mockId, { sandboxId: mockId, isMock: true })

                await prisma.session
                    .update({
                        where: { id: sessionId },
                        data: { vmId: mockId, ...agentRuns },
                    })
                    .catch(() => {})

                await emitSessionEvent({
                    sessionId,
                    event: { type: 'AgentStatus', message: 'E2B Sandbox provisioned in dev mode' },
                })

                return { sandboxId: mockId, isMock: true }
            }

            const targetRepo = sessionRecord?.repoUrl || sessionRecord?.githubRepoUrl
            // R8: gitRef is where the work starts (a fork: the parent's pushed branch);
            // branch stays the base of the diff and the pull request
            const targetBranch = sessionRecord?.gitRef || sessionRecord?.branch
            const effectiveUserId = userId || sessionRecord?.userId
            const gitProvider = sessionRecord?.gitProvider ?? 'GITHUB'
            const repoPath = toRepoPath({ repoUrl: targetRepo, provider: gitProvider })
            // a session the github app started clones with the installation's token
            const githubRun = isGithubRun(sessionRecord?.githubRun) ? sessionRecord.githubRun : null
            const baseTemplate = template || E2B_TEMPLATE
            // F7, F8: the user's setup of this repository and its kept image. a GitHub App run
            // makes its own workspace (github-run.ts)
            const repoRef: RepoRef | null =
                effectiveUserId && repoPath && !githubRun
                    ? { userId: effectiveUserId, gitProvider, repoPath }
                    : null

            // F2: the git sign-in and the branch are read while the computer starts
            const gitReady = runTiming.step(sessionId, 'git sign-in', async () => {
                const [token, git] = await Promise.all([
                    // the job's and the env's tokens are github tokens: never use them for
                    // another host. S1: on GitHub a token of the user's own App install first
                    (async () =>
                        (githubRun ? await getGithubRunToken(githubRun) : undefined) ||
                        (gitProvider === 'GITHUB'
                            ? gitToken || envsMap['GITHUB_TOKEN']
                            : undefined) ||
                        (await resolveGitToken({
                            userId: effectiveUserId,
                            provider: gitProvider,
                            repoPath,
                        })))(),
                    // the branch and the commit author from the user's settings (#637)
                    resolveSessionGit({
                        sessionId,
                        userId: effectiveUserId,
                        provider: gitProvider,
                        isGithubRun: Boolean(githubRun),
                    }),
                ])
                return { effectiveToken: token, ...git }
            })
            // it is awaited below, where its error is handled: no unhandled rejection before
            gitReady.catch(() => undefined)

            const repoSetup = repoRef ? await loadRepoSetup(repoRef) : null
            const {
                sandbox,
                source,
                hasRepo,
                hasInstall,
                lockfilesChanged: warmChanged,
                freshBranch,
            } = await runTiming.step(sessionId, 'computer', () =>
                startComputer({
                    sessionId,
                    userId,
                    apiKey: effectiveApiKey,
                    template: baseTemplate,
                    timeoutMs: timeoutMs || SANDBOX_TIMEOUT_MS,
                    envs: envsMap,
                    snapshot: usableSnapshot({ setup: repoSetup, template: baseTemplate }),
                    repoRef,
                    // F9: only the first computer of a session: the one a replacement gets
                    // must not depend on what the user types elsewhere
                    warm:
                        repoRef && targetRepo && !previousSandboxId && !keepsWork
                            ? {
                                  userId: repoRef.userId,
                                  repoUrl: targetRepo,
                                  gitProvider,
                                  branch: targetBranch,
                              }
                            : null,
                    isStopped,
                })
            )
            onComputer?.()
            runTiming.setSource(sessionId, source)

            // Ensure /workspace exists and is writable by `user` in E2B microVM
            await runTiming.step(sessionId, 'workspace', () => ensureNewWorkspace(sandbox))

            // the secrets go into a file that the shell loads; no value is in a command.
            // written while the repository is cloned, and there before a setup command runs
            const secretsReady =
                Object.keys(envsMap).length > 0
                    ? applySecretsToSandbox({ sandbox, secrets, envs }).catch(
                          (initErr: unknown) => {
                              console.warn(
                                  `[E2BSandboxService] Warning applying secrets for session ${sessionId}:`,
                                  initErr
                              )
                          }
                      )
                    : Promise.resolve()
            // "Keep logins" (DV2-B): the kept Chromium profile, before any browser opens
            const profileReady = restoreBrowserProfile({ sandbox, sessionId })

            const sandboxId = sandbox.sandboxId
            activeSandboxes.set(sessionId, sandbox)
            activeSandboxes.set(sandboxId, sandbox)
            void TerminalBridgeService.onSandboxReady({ sessionId, sandbox })
            // Initialize sandbox workspace strictly via repository clone and task branch
            await setupStep('computer', 'done', 'Started computer', Date.now() - computerStarted)
            let sandboxNote: string | null = null
            // a setup command that failed: the agent of this run is told
            let setupNote: string | null = null
            try {
                let baseBranch = sessionRecord?.branch || sessionRecord?.gitRef
                const { effectiveToken, taskBranch, author, branchIsNew } = await gitReady
                // R4: the token goes with each git command, never into .git/config
                const authEnvs = gitAuthEnv({ token: effectiveToken, provider: gitProvider })

                if (sandbox?.commands && typeof sandbox.commands.run === 'function') {
                    // the clone does not read it: awaited before the branch step
                    const identityReady = sandbox.commands
                        .run(gitIdentityCommand(author, true), { cwd: '/home/user' })
                        .catch(() => {
                            // Intentionally swallowed: Global git config fallback
                        })

                    if (targetRepo) {
                        // a GitHub App run keeps its token in the url: github-run.ts sets
                        // origin back to the plain url after its own fetches
                        const cloneUrl = githubRun
                            ? withGitToken({
                                  repoUrl: targetRepo,
                                  token: effectiveToken,
                                  provider: gitProvider,
                              })
                            : targetRepo
                        const repoLabel = repoPath ?? targetRepo
                        console.log(
                            `[E2BSandboxService] Initializing sandbox workspace from repository: ${targetRepo}`
                        )
                        const cloneStarted = Date.now()
                        await setupStep(
                            'clone',
                            'running',
                            `Cloning ${repoLabel}${targetBranch ? ` on ${targetBranch}` : ''}`
                        )
                        // S3: a failed clone stops the run with a card (RepoCloneError)
                        const readRepository = async () => {
                            if (freshBranch) {
                                const fresh = { branch: freshBranch, lockfilesChanged: false }
                                return { cloned: fresh, kept: fresh }
                            }
                            // F8, F9: the repository came with the computer: only its
                            // newest commits are read
                            const updated = hasRepo
                                ? await updateRepo({
                                      sandbox,
                                      cloneUrl,
                                      branch: targetBranch,
                                      envs: authEnvs,
                                      token: effectiveToken,
                                  })
                                : null
                            if (updated) return { cloned: updated, kept: updated }
                            if (hasRepo) await emptyWorkspace(sandbox)
                            const fresh = await cloneRepo({
                                sandbox,
                                cloneUrl,
                                repoLabel,
                                branch: targetBranch,
                                envs: githubRun ? gitAuthEnv({ provider: gitProvider }) : authEnvs,
                                token: effectiveToken,
                                shallow: !githubRun,
                            })
                            return { cloned: fresh, kept: null }
                        }
                        // a stop does not wait for the clone (#670): the computer goes below,
                        // so no later run gets a half-made workspace
                        const repository = await untilStopped({
                            signal: stopSignal,
                            run: () => runTiming.step(sessionId, 'repository', readRepository),
                        })
                        if (!repository) {
                            await setupStep('clone', 'failed', `Stopped cloning ${repoLabel}`)
                            throw new SandboxWaitStoppedError()
                        }
                        const { cloned, kept } = repository.value
                        await runTiming.step(sessionId, 'git identity', () => identityReady)
                        await setupStep(
                            'clone',
                            'done',
                            `Cloned ${repoLabel}${cloned.branch ? ` on ${cloned.branch}` : ''}`,
                            Date.now() - cloneStarted
                        )
                        // R7: a session with no base yet gets the repo's default branch
                        if (!sessionRecord?.branch && !sessionRecord?.gitRef && cloned.branch) {
                            baseBranch = cloned.branch
                            await prisma.session
                                .update({
                                    where: { id: sessionId },
                                    data: { branch: cloned.branch },
                                })
                                .catch((error: unknown) => {
                                    console.warn(
                                        `[E2BSandboxService] could not save the base branch of ${sessionId}:`,
                                        error
                                    )
                                })
                        }

                        // the pushed task branch of the session, when the git host has it:
                        // the checkout below then changes nothing
                        const settleBranch = (branch: string) =>
                            settleTaskBranch({
                                sandbox,
                                sessionId,
                                sandboxId,
                                previousSandboxId: replacedSandboxId,
                                hasRepo: true,
                                branchStepDone: Boolean(githubRun),
                                branchIsNew: branchIsNew && !previousSandboxId,
                                branch,
                                baseBranch: baseBranch || 'main',
                                runFollows: !withoutRun,
                                publish: (event) => emitSessionEvent({ sessionId, event }),
                                envs: authEnvs,
                            })
                        if (githubRun) {
                            const workBranch = await prepareGithubWorkspace({
                                sandbox,
                                sessionId,
                                run: githubRun,
                            })
                            sandboxNote = await settleBranch(workBranch)
                        } else {
                            await setupStep('branch', 'running', `Making branch ${taskBranch}`)
                            sandboxNote = await runTiming.step(sessionId, 'branch', () =>
                                settleBranch(taskBranch)
                            )
                            const onBranch = await sandbox.commands
                                .run(
                                    `${gitIdentityCommand(author)} && git checkout -B ${shellQuote(taskBranch)}`,
                                    { cwd: '/workspace' }
                                )
                                .then(
                                    (res: { exitCode?: number }) => !res?.exitCode,
                                    (e: any) => {
                                        console.warn(
                                            `[E2BSandboxService] Task branch checkout warning for session ${sessionId}:`,
                                            e
                                        )
                                        return false
                                    }
                                )
                            await setupStep(
                                'branch',
                                onBranch ? 'done' : 'failed',
                                onBranch
                                    ? `On branch ${taskBranch}`
                                    : `Could not make branch ${taskBranch}`
                            )
                            // F3: the rest of the history arrives while the agent works
                            void completeHistory({
                                sandbox,
                                envs: authEnvs,
                                token: effectiveToken,
                            })
                        }

                        // F7: the setup commands of the repository, before the agent starts. an
                        // image that has the packages needs them again only for a new lockfile
                        const packagesReady = hasInstall && kept !== null
                        const packagesOld =
                            packagesReady && (warmChanged || Boolean(kept?.lockfilesChanged))
                        const saved = repoSetup?.commands ?? []
                        // no repoRef: a GitHub App run, which has no setup (its code may come
                        // from a fork)
                        const setupCommands =
                            repoRef && (!packagesReady || packagesOld)
                                ? await installCommandsFor({ sandbox, saved })
                                : []
                        if (setupCommands.length > 0 && !isStopped()) {
                            await secretsReady
                            const setupStarted = Date.now()
                            await setupStep('install', 'running', 'Running setup')
                            const stopSetup = new AbortController()
                            const stopWatch = setInterval(() => {
                                if (isStopped()) stopSetup.abort()
                            }, 500)
                            const done = await runTiming
                                .step(sessionId, 'setup', () =>
                                    runSetupCommands({
                                        sandbox,
                                        commands: setupCommands,
                                        envs: secretEnvsOf(sandbox),
                                        signal: stopSetup.signal,
                                    })
                                )
                                .finally(() => clearInterval(stopWatch))
                            await setupStep(
                                'install',
                                done.ok ? 'done' : 'failed',
                                done.ok ? 'Ran setup' : 'Setup failed',
                                Date.now() - setupStarted
                            )
                            if (done.failed) setupNote = setupFailedNote(done.failed)
                        }
                    } else {
                        await identityReady
                        // Greenfield workspace: initialize local repo and checkout task branch
                        await sandbox.commands
                            .run(
                                `git init && ${gitIdentityCommand(author)} && git checkout -B ${shellQuote(taskBranch)}`,
                                { cwd: '/workspace' }
                            )
                            .catch(() => {
                                // Intentionally swallowed: Greenfield git init fallback
                            })
                        sandboxNote = await settleTaskBranch({
                            sandbox,
                            sessionId,
                            sandboxId,
                            previousSandboxId: replacedSandboxId,
                            hasRepo: false,
                            branch: taskBranch,
                            baseBranch: 'main',
                            runFollows: !withoutRun,
                            publish: (event) => emitSessionEvent({ sessionId, event }),
                        })
                    }
                }
            } catch (repoError) {
                // a failed clone ends the run with its own card; the rest stays optional. a stop
                // during the clone ends it too: the new computer was never saved on the session,
                // so the next run starts a fresh one
                const isStop = repoError instanceof SandboxWaitStoppedError
                if (isStop || repoError instanceof RepoCloneError) {
                    await sandbox.kill().catch((killError: unknown) => {
                        console.warn(
                            `[E2BSandboxService] could not stop the sandbox of a clone that did not end (${sessionId}):`,
                            killError
                        )
                    })
                    activeSandboxes.delete(sessionId)
                    activeSandboxes.delete(sandboxId)
                    if (isStop) {
                        void TerminalBridgeService.destroyPtySession({ sessionId, status: 'none' })
                    }
                    throw repoError
                }
                // Intentionally swallowed: optional repo initialization fallback
            }

            await runTiming.step(sessionId, 'secrets and logins', () =>
                Promise.all([secretsReady, profileReady])
            )

            // AS1-B, IN2-A/B: the first sandbox of a new session (not a resume, a follow-up
            // or a wake) starts its screen and browser in the background. F4: after the clone
            // and the setup, so the desktop does not take their CPU and memory. GitHub app
            // runs have nobody to watch them
            if (!withoutRun && !previousSandboxId && !githubRun) {
                void startFirstScreen({ sessionId, sandbox })
            }

            // F8: the image for the next session of this repository, in the background
            if (repoRef && targetRepo) {
                if (source === 'snapshot') void markSnapshotUsed(repoRef)
                void refreshSnapshot({
                    ref: repoRef,
                    repoUrl: targetRepo,
                    template: baseTemplate,
                    redis: getRedisPub(),
                    hasRoom: hasSpareComputer,
                })
            }

            await prisma.session
                .update({
                    where: { id: sessionId },
                    data: {
                        vmId: sandboxId,
                        ...agentRuns,
                        sandboxStatus: 'RUNNING',
                        // the start of this sandbox: a new one, or a resume
                        sandboxStartedAt: new Date(),
                        vmLastActivityAt: new Date(),
                    },
                })
                .catch(() => {})

            await emitSessionEvent({
                sessionId,
                event: { type: 'AgentStatus', message: `E2B Sandbox provisioned (${sandboxId})` },
            })

            const notes = [sandboxNote, withoutRun ? null : setupNote].filter(Boolean).join('\n\n')
            return { sandboxId, isMock: false, ...(notes ? { sandboxNote: notes } : {}) }
        } catch (err: any) {
            // L1: the E2B account is full. no retry here: the caller makes room or waits
            if (isSandboxBusy(err)) throw toSandboxBusy(err)
            // the user stopped the run during the clone: no retry and no card
            if (err instanceof SandboxWaitStoppedError) throw err
            // S3: a clone that failed is not a sandbox that failed: no retry, its own card
            if (err instanceof RepoCloneError) {
                await setupStep('clone', 'failed', err.message.split('. ')[0])
                if (!withoutRun) {
                    await emitRunFailure({
                        sessionId,
                        error: {
                            type: 'AgentError',
                            code: err.code,
                            error: err.message,
                            message: err.message,
                        },
                    })
                }
                throw err
            }
            lastError = err
            console.error(
                `[E2BSandboxService] Attempt ${attempt}/3 failed for session ${sessionId}: ${err?.message || err}`
            )

            if (attempt < 3) {
                const delay = delays[attempt - 1] ?? 1000
                await new Promise((resolve) => setTimeout(resolve, delay))
            }
        }
    }

    const errorMessage = lastError?.message || 'Sandbox provisioning failed after 3 attempts'
    // a start of the Computer tab has no run to fail: its caller says it on the tab
    if (!withoutRun) {
        // Failure: status to FAILED and emit error event with code SANDBOX_PROVISION_FAILED
        await prisma.session
            .update({
                where: { id: sessionId },
                data: { vmStatus: 'FAILED' },
            })
            .catch(() => {})

        await emitRunFailure({
            sessionId,
            error: {
                type: 'AgentError',
                code: 'SANDBOX_PROVISION_FAILED',
                error: errorMessage,
                message: `Sandbox provisioning failed with code SANDBOX_PROVISION_FAILED: ${errorMessage}`,
            },
        })
    }

    const provisionError: any = new Error(`SANDBOX_PROVISION_FAILED: ${errorMessage}`)
    provisionError.code = 'SANDBOX_PROVISION_FAILED'
    throw provisionError
}

const pauseSandbox = async (data: PauseSandboxInput): Promise<boolean> => {
    const { sessionId, sandboxId } = data
    console.log(`[E2BSandboxService] Pausing sandbox for session ${sessionId}`)
    // E #1: no screen start runs into the pause (the database says RUNNING until the end)
    await ScreenService.markPausing({ sessionId })

    try {
        const sandbox =
            activeSandboxes.get(sessionId) ||
            (sandboxId ? activeSandboxes.get(sandboxId) : undefined)

        // a recording the agent left running is kept before the screen stops. never throws
        await finishRecording({
            sessionId,
            sandbox: sandbox || remoteSandboxes.get(sessionId)?.sandbox,
            publish: (event) => emitSessionEvent({ sessionId, event }),
        })
        // the screen stops with the pause (CU2-B); its sockets close. never throws. Its off
        // event says pause, so the tab shows Paused at once, not Start screen (E #3)
        await ScreenService.stopScreen({
            sessionId,
            sandbox: sandbox || remoteSandboxes.get(sessionId)?.sandbox,
            reason: 'pause',
        })

        if (sandbox) {
            if (typeof sandbox.pause === 'function') {
                await sandbox.pause()
            }
        } else if (sandboxId && !sandboxId.startsWith('mock-')) {
            // started by another worker: pause it in E2B by its id
            if (mockClientOverride && typeof mockClientOverride.pauseById === 'function') {
                await mockClientOverride.pauseById(sandboxId)
            } else if (process.env.E2B_API_KEY) {
                await Sandbox.pause(sandboxId, { apiKey: process.env.E2B_API_KEY })
            }
        }

        activeSandboxes.delete(sessionId)
        if (sandboxId) activeSandboxes.delete(sandboxId)
        if (sandbox?.sandboxId) activeSandboxes.delete(sandbox.sandboxId)
        void TerminalBridgeService.destroyPtySession({ sessionId, status: 'paused' })

        await prisma.session
            .update({
                where: { id: sessionId },
                data: { vmStatus: 'STOPPED', sandboxStatus: 'PAUSED' },
            })
            .catch(() => {
                // Intentionally swallowed: the session may be gone
            })

        await emitSessionEvent({
            sessionId,
            event: {
                type: 'AgentStatus',
                message: 'Sandbox paused. It resumes on the next prompt.',
            },
        })
        // the Computer and Terminal tabs show Paused with a Resume button
        await emitSessionEvent({
            sessionId,
            event: { type: 'SandboxStatus', sandboxStatus: 'PAUSED' },
        })

        return true
    } catch (e: any) {
        console.error(`[E2BSandboxService] Error pausing sandbox for session ${sessionId}:`, e)
        // the tab said Paused on the screen's off event: the computer runs, the screen is off
        await emitSessionEvent({
            sessionId,
            event: { type: 'ScreenStatus', sessionId, status: 'off' },
        })
        return false
    } finally {
        await ScreenService.clearPausing({ sessionId })
    }
}

/** the words of a wake that failed while the sandbox is still on E2B */
/** a short fingerprint of the written files (path, length and a hash of each), '' when none */
export const filesSignature = (files: Record<string, string>): string => {
    const paths = Object.keys(files).sort()
    if (paths.length === 0) return ''
    return paths
        .map((path) => {
            const content = files[path] ?? ''
            let hash = 0
            for (let index = 0; index < content.length; index++) {
                hash = (Math.imul(hash, 31) + content.charCodeAt(index)) | 0
            }
            return `${path}:${content.length}:${hash}`
        })
        .join('\n')
}

export const WAKE_FAILED_WORDS = 'Could not wake the computer. Try again.'

/**
 * true only when E2B says the sandbox is not there (killed, or past its paused
 * retention). A timeout, a network error or a busy E2B is not that: the sandbox and the
 * session's files are still there, and a new empty sandbox in its place would hide them
 */
const isSandboxGone = (error: unknown): boolean => {
    if (error instanceof NotFoundError) return true
    const name = (error as { name?: string } | null)?.name ?? ''
    return name === 'SandboxNotFoundError' || name === 'NotFoundError'
}

/**
 * whether a sandbox of a stopped session is still on E2B (paused or running). A session
 * marked stopped by a wake that failed for a passing reason gets its own sandbox back,
 * not a new empty one. When E2B cannot say, the sandbox counts as there
 */
const sandboxStillThere = async (data: SandboxStillThereInput): Promise<boolean> => {
    const { sandboxId } = data
    if (!sandboxId || sandboxId.startsWith('mock-')) return false
    if (mockClientOverride) {
        return typeof mockClientOverride.stillThere === 'function'
            ? Boolean(await mockClientOverride.stillThere({ sandboxId }))
            : false
    }
    if (!process.env.E2B_API_KEY) return false
    try {
        await Sandbox.getInfo(sandboxId, { apiKey: process.env.E2B_API_KEY })
        return true
    } catch (error) {
        if (isSandboxGone(error)) return false
        console.warn(`[E2BSandboxService] could not check sandbox ${sandboxId}:`, error)
        return true
    }
}

/**
 * The screen of a new session's first sandbox (AS1-B): started in the background with the
 * account's time zone (the tab no longer starts it, so no tab gives one). Never fails.
 */
const startFirstScreen = async (data: { sessionId: string; sandbox: any }): Promise<void> => {
    const { sessionId, sandbox } = data
    const owner = await prisma.session
        .findUnique({ where: { id: sessionId }, select: { user: { select: { timezone: true } } } })
        .catch((error: unknown) => {
            console.warn(`[E2BSandboxService] could not read the time zone of ${sessionId}:`, error)
            return null
        })
    await ScreenService.startFirstScreen({ sessionId, sandbox, tz: owner?.user?.timezone })
}

/**
 * The sandbox calls of a move to a new computer (computer-move.ts). The new computer is a
 * provisionSandbox of its own, with no run rows and no run failure: a failed start keeps
 * the old computer, and the run goes on there.
 */
const computerMoveDeps = (data: {
    sessionId: string
    userId?: string
    secrets?: ResumeSandboxInput['secrets']
}): ComputerMoveDeps => {
    const { sessionId, userId, secrets } = data
    return {
        startNew: async () => {
            const started = await provisionSandbox({
                sessionId,
                userId,
                secrets,
                withoutRun: true,
                keepsWork: true,
            })
            const sandbox = activeSandboxes.get(started.sandboxId)
            if (!started.isMock && sandbox) return { sandboxId: started.sandboxId, sandbox }
            // a dev start with no E2B key is not a computer to move to; the resume saves
            // the old computer on the session again
            throw new Error(`no handle for the new computer ${started.sandboxId}`)
        },
        pointSessionAt: (sandboxId) =>
            prisma.session.update({ where: { id: sessionId }, data: { vmId: sandboxId } }).then(
                () => true,
                (error: unknown) => {
                    console.warn(
                        `[E2BSandboxService] could not save the computer of ${sessionId}:`,
                        error
                    )
                    return false
                }
            ),
        stop: async ({ sandboxId, sandbox }) => {
            for (const [key, value] of activeSandboxes.entries()) {
                if (value === sandbox) activeSandboxes.delete(key)
            }
            const handle = sandbox as { kill?: () => Promise<unknown> }
            try {
                if (typeof handle.kill === 'function') await handle.kill()
                else await Sandbox.kill(sandboxId, { apiKey: process.env.E2B_API_KEY })
            } catch (error) {
                console.warn(`[E2BSandboxService] could not stop computer ${sandboxId}:`, error)
            }
        },
        publish: (event) => emitSessionEvent({ sessionId, event }),
    }
}

const resumeSandbox = async (data: ResumeSandboxInput): Promise<ProvisionSandboxResult> => {
    const { sessionId, snapshotId, userId, secrets, isStopped, stopSignal, onComputer } = data
    // a new computer, when there is none to resume
    const startNew = () =>
        provisionSandbox({ sessionId, userId, secrets, isStopped, stopSignal, onComputer })
    console.log(`[E2BSandboxService] Resuming sandbox for session ${sessionId}`)

    try {
        if (mockClientOverride && typeof mockClientOverride.resume === 'function') {
            const mockClient = mockClientOverride
            // a passing error is tried again, like the real connect below (no wait in tests)
            const mockSandbox = await retryUnlessGone<any>({
                run: () =>
                    retryTooFast({
                        run: () => mockClient.resume({ sessionId, snapshotId }),
                        waitsMs: TOO_FAST_WAITS_MS.map(() => 0),
                    }),
                isGone: isSandboxGone,
                isRefused: isSandboxBusy,
                waitsMs: CONNECT_RETRY_WAITS_MS.map(() => 0),
            })
            onComputer?.()
            const sId = mockSandbox.sandboxId || snapshotId || `mock-sandbox-${sessionId}`
            activeSandboxes.set(sessionId, mockSandbox)
            activeSandboxes.set(sId, mockSandbox)
            // E #2: a screen start that ran into the pause does not stop the next start
            await ScreenService.clearStartError({ sessionId })
            void TerminalBridgeService.onSandboxReady({ sessionId, sandbox: mockSandbox })

            await prisma.session
                .update({
                    where: { id: sessionId },
                    data: {
                        vmId: sId,
                        vmStatus: 'RUNNING',
                        sandboxStatus: 'RUNNING',
                        // the start of this sandbox: a new one, or a resume
                        sandboxStartedAt: new Date(),
                        vmLastActivityAt: new Date(),
                    },
                })
                .catch(() => {})

            return { sandboxId: sId, isMock: true }
        }

        if (snapshotId && process.env.E2B_API_KEY) {
            // connect resumes a paused sandbox with its files and memory. a timeout or a
            // network error is tried again: the sandbox is still there
            const sandbox = await retryUnlessGone({
                run: () =>
                    retryTooFast({
                        isStopped,
                        run: () =>
                            Sandbox.connect(snapshotId, {
                                apiKey: process.env.E2B_API_KEY,
                                timeoutMs: SANDBOX_TIMEOUT_MS,
                            }),
                    }),
                // a refusal is no passing error: the caller waits for a free computer
                isGone: isSandboxGone,
                isRefused: isSandboxBusy,
                onRetry: (error, attempt) =>
                    console.warn(
                        `[E2BSandboxService] resume of ${sessionId} failed (try ${attempt}), trying again:`,
                        (error as Error)?.message || error
                    ),
            })
            onComputer?.()
            // DB1-B: a computer from before the Ubuntu template moves to a new one with its
            // files. any failure keeps this computer, and the resume goes on below
            const moved = await moveToNewComputer({
                sessionId,
                oldSandbox: sandbox,
                oldSandboxId: sandbox.sandboxId,
                deps: computerMoveDeps({ sessionId, userId, secrets }),
            }).catch((error: unknown) => {
                console.warn(`[E2BSandboxService] the computer move of ${sessionId} failed:`, error)
                return null
            })
            if (moved) {
                remoteSandboxes.delete(sessionId)
                await ScreenService.clearStartError({ sessionId })
                return { sandboxId: moved.sandboxId, isMock: false }
            }
            activeSandboxes.set(sessionId, sandbox)
            activeSandboxes.set(sandbox.sandboxId, sandbox)
            // E #2: a screen start that ran into the pause does not stop the next start
            await ScreenService.clearStartError({ sessionId })
            await ensureWorkspaceDir(sandbox).catch((error: unknown) => {
                console.warn(
                    `[E2BSandboxService] Warning verifying /workspace on resume for ${sessionId}:`,
                    error
                )
            })
            // the sandbox kept the secrets of the day it was made: write the ones of this run
            await applySecretsToSandbox({ sandbox, secrets })
            void TerminalBridgeService.onSandboxReady({ sessionId, sandbox })

            await prisma.session
                .update({
                    where: { id: sessionId },
                    data: {
                        vmId: sandbox.sandboxId,
                        vmStatus: 'RUNNING',
                        sandboxStatus: 'RUNNING',
                        // the start of this sandbox: a new one, or a resume
                        sandboxStartedAt: new Date(),
                        vmLastActivityAt: new Date(),
                    },
                })
                .catch(() => {})

            return { sandboxId: sandbox.sandboxId, isMock: false }
        }

        return startNew()
    } catch (e: any) {
        // L1: the E2B account is full. the sandbox stays paused; the caller makes room or waits
        if (isSandboxBusy(e)) throw toSandboxBusy(e)
        console.error(`[E2BSandboxService] Error resuming sandbox ${sessionId}:`, e)
        // the sandbox is gone (killed, or past E2B's paused retention): start a new one.
        // any other failure keeps it: a new empty sandbox would hide the session's files
        if (isSandboxGone(e)) return startNew()
        // the run ends here with the error in the chat, like a sandbox that did not start.
        // the sandbox stays paused with its files, and the next prompt resumes it: a session
        // left as starting would get a new empty sandbox then
        await releaseSandboxSlot({ sessionId, sandboxStatus: 'PAUSED' })
        await emitSessionEvent({
            sessionId,
            event: { type: 'SandboxStatus', sandboxStatus: 'PAUSED' },
        })
        await emitRunFailure({
            sessionId,
            error: {
                type: 'AgentError',
                code: 'SANDBOX_RESUME_FAILED',
                error: WAKE_FAILED_WORDS,
                message: WAKE_FAILED_WORDS,
            },
        })
        throw new Error(WAKE_FAILED_WORDS, { cause: e })
    }
}

/**
 * The sandbox for one prompt: claims a running slot (pausing the user's least recently
 * used idle sandboxes past the limit, on any worker, or waiting while all of them work), then reuses this session's sandbox,
 * resumes it when paused, or provisions a new one.
 */
const acquireSessionSandbox = async (
    data: AcquireSessionSandboxInput
): Promise<ProvisionSandboxResult> => {
    const { sessionId, userId, isStopped = () => false, isHandedOn = () => false } = data
    const { now = Date.now, sleep = defaultSleep, onWaiting } = data

    // the Computer tab is starting this session's computer (AS2-B): wait and take it
    await waitForMachineStart({ redis: getRedisPub(), sessionId })

    const previous = await prisma.session.findUnique({
        where: { id: sessionId },
        select: { vmId: true, sandboxStatus: true },
    })

    // L1-B: when the E2B account is full, or an agent works in every computer the user may
    // run (#668), the run waits in line for a free computer, up to
    // BUSY_WAIT_MS, then ends with SANDBOX_BUSY. L1-C made room first where it could
    const since = data.waitingSince ?? now()
    const deadline = since + BUSY_WAIT_MS
    await waitUntilReady(getRedisPub())
    const line = createPlaceInLine({
        redis: getRedisPub(),
        userId: userId ?? 'none',
        sessionId,
        since,
    })
    let waitsFor: SandboxBusyError['scope'] | null = null
    let madeRoom = false
    try {
        for (;;) {
            let refusal: SandboxBusyError
            try {
                return await startSessionSandbox({
                    ...data,
                    previous,
                    since,
                    // the next in line may try now, not after the clone of this one
                    onComputer: () => void line.leave(),
                })
            } catch (error) {
                // a stop during the clone: the computer is gone, and its place is free again
                const isStop = error instanceof SandboxWaitStoppedError
                if (!isStop && !isSandboxBusy(error)) throw error
                await releaseSandboxSlot({
                    sessionId,
                    sandboxStatus: previous?.sandboxStatus ?? null,
                })
                if (isStop) {
                    await emitSessionEvent({
                        sessionId,
                        event: {
                            type: 'SandboxStatus',
                            sandboxStatus: previous?.sandboxStatus ?? 'STOPPED',
                        },
                    })
                    throw error
                }
                refusal = toSandboxBusy(error)
            }
            const isUserLimit = refusal.scope === 'user'
            // "too fast" is not "full": nothing is paused and no admin is told
            const isFull = isE2bFull(refusal) && !isUserLimit
            // E2B said no while our count had room (no E2B_MAX_RUNNING, or other envs on
            // the key): pause one idle computer of any user once, then try again at once
            if (isFull && !refusal.fromCount && !madeRoom) {
                madeRoom = true
                const freed = await takeIdleComputers({ count: 1, excludeSessionId: sessionId })
                for (const victim of freed) {
                    await pauseSandbox({
                        sessionId: victim.sessionId,
                        sandboxId: victim.vmId ?? undefined,
                    })
                }
                if (freed.length > 0) continue
            }
            await line.stand(refusal.scope)
            if (waitsFor === null) onWaiting?.(since)
            if (waitsFor !== refusal.scope) {
                waitsFor = refusal.scope
                console.warn(
                    `[E2BSandboxService] ${sessionId} waits for a computer (${refusal.scope}): ${refusal.message}`
                )
                await emitSessionEvent({
                    sessionId,
                    event: {
                        type: 'SetupStep',
                        step: 'computer',
                        state: 'running',
                        label: isUserLimit
                            ? 'Waiting for one of your computers'
                            : 'Waiting for a free computer',
                    },
                }).catch(() => {
                    // Intentionally swallowed: the step row is only a hint
                })
            }
            if (isFull) await reportAccountFull({ sessionId })

            // the first in line tries again every BUSY_RETRY_MS. the others look at the line,
            // and try once they are the first
            let isFirst = await line.isFirst()
            do {
                if (isStopped()) throw new SandboxWaitStoppedError()
                if (now() >= deadline) {
                    await emitWaitFailure({ sessionId, isUserLimit })
                    throw refusal
                }
                if (isHandedOn()) throw new SandboxWaitHandedOnError(since)
                await sleep(
                    isFirst ? BUSY_RETRY_MS : LINE_LOOK_MS,
                    () => isStopped() || isHandedOn()
                )
                if (isStopped()) throw new SandboxWaitStoppedError()
                if (isHandedOn()) throw new SandboxWaitHandedOnError(since)
                isFirst = await line.isFirst()
            } while (!isFirst)
            madeRoom = false
        }
    } finally {
        await line.leave()
    }
}

/** no computer came free in time: the step row and the card in the chat */
const emitWaitFailure = async (data: { sessionId: string; isUserLimit: boolean }) => {
    const { sessionId, isUserLimit } = data
    await emitSessionEvent({
        sessionId,
        event: { type: 'SetupStep', step: 'computer', state: 'failed', label: 'No free computer' },
    }).catch(() => {
        // Intentionally swallowed: the card below says it
    })
    await emitRunFailure({
        sessionId,
        error: isUserLimit
            ? {
                  type: 'AgentError',
                  code: 'COMPUTER_LIMIT',
                  error: 'every computer of the user is in use',
                  message: 'Your computers are busy. Your prompt is saved.',
              }
            : {
                  type: 'AgentError',
                  code: 'SANDBOX_BUSY',
                  error: 'every computer on the E2B account is in use',
                  message: 'All computers are busy. Your prompt is saved.',
              },
    })
}

/** a stop came while the run waited for a free computer or cloned: the run ends as stopped */
export class SandboxWaitStoppedError extends Error {
    constructor() {
        super('stopped before the computer was ready')
        this.name = 'SandboxWaitStoppedError'
    }
}

/** this worker shuts down while the run waits: the wait goes on on another worker */
export class SandboxWaitHandedOnError extends Error {
    constructor(readonly since: number) {
        super('the wait for a free computer goes on on another worker')
        this.name = 'SandboxWaitHandedOnError'
    }
}

/** waits `ms`, or less when a stop comes (checked every second) */
const defaultSleep = async (ms: number, isStopped: () => boolean) => {
    const end = Date.now() + ms
    while (Date.now() < end && !isStopped()) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000, end - Date.now())))
    }
}

/**
 * L2: the first time in an hour the account is full, every admin (ADMIN_EMAILS) gets an
 * inbox note. Never throws
 */
const reportAccountFull = async (data: { sessionId: string }) => {
    const { sessionId } = data
    try {
        const first = await getRedisPub().set('e2b:account-full', sessionId, 'EX', 3600, 'NX')
        if (first !== 'OK') return
        const emails = (process.env.ADMIN_EMAILS ?? '')
            .split(',')
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean)
        if (emails.length === 0) return
        const admins = await prisma.user.findMany({
            where: { email: { in: emails, mode: 'insensitive' }, isDeleted: false },
            select: { id: true },
        })
        if (admins.length === 0) return
        await prisma.notification.createMany({
            data: admins.map((admin) => ({
                userId: admin.id,
                type: 'WARNING' as const,
                title: 'E2B account is full',
                message:
                    'A run is waiting for a free computer. Raise the E2B plan, or E2B_MAX_RUNNING if it is set.',
                link: '/admin',
            })),
        })
    } catch (error) {
        console.warn('[E2BSandboxService] could not report the full E2B account:', error)
    }
}

/** one try at the sandbox of a prompt: reuse, resume or start one, after claiming a slot */
const startSessionSandbox = async (
    data: AcquireSessionSandboxInput & {
        previous: { vmId: string | null; sandboxStatus: string | null } | null
        /** when the run came: a run that waited longer goes first */
        since: number
        onComputer: () => void
    }
): Promise<ProvisionSandboxResult> => {
    const { sessionId, userId, secrets, previous, since, isStopped, stopSignal, onComputer } = data

    if (userId) {
        const places = await readPlacesAhead({ redis: getRedisPub(), userId, sessionId, since })
        const { toPause } = await reserveSandboxSlot({ userId, sessionId, ...places })
        for (const victim of toPause) {
            await pauseSandbox({
                sessionId: victim.sessionId,
                sandboxId: victim.vmId ?? undefined,
            })
        }
    }

    // a handle this worker holds is only good while the database says the sandbox still
    // runs: another worker may have paused (sweeper, limit) or stopped (admin) it by id
    const local = activeSandboxes.get(sessionId)
    const localIsLive =
        local &&
        previous?.sandboxStatus === 'RUNNING' &&
        (!previous.vmId || !local.sandboxId || local.sandboxId === previous.vmId)
    if (local && !localIsLive) {
        activeSandboxes.delete(sessionId)
        if (local.sandboxId) activeSandboxes.delete(local.sandboxId)
    }
    if (local && localIsLive) {
        const sandboxId = local.sandboxId || previous?.vmId || `mock-sandbox-${sessionId}`
        runTiming.setSource(sessionId, 'running')
        // a secret that was added or changed after the last prompt reaches the sandbox here
        await applySecretsToSandbox({ sandbox: local, secrets })
        await prisma.session
            .update({
                where: { id: sessionId },
                data: {
                    vmStatus: 'RUNNING',
                    sandboxStatus: 'RUNNING',
                    vmLastActivityAt: new Date(),
                },
            })
            .catch(() => {
                // Intentionally swallowed: the session may be gone
            })
        return { sandboxId, isMock: Boolean(local.isMock) }
    }

    const vmId = previous?.vmId
    const canResume =
        vmId &&
        !vmId.startsWith('mock-') &&
        (previous?.sandboxStatus === 'PAUSED' ||
            previous?.sandboxStatus === 'RUNNING' ||
            // marked stopped, but its sandbox is still on E2B: it has the session's files
            (previous?.sandboxStatus === 'STOPPED' &&
                (await sandboxStillThere({ sandboxId: vmId }))))
    if (canResume) runTiming.setSource(sessionId, 'resumed')

    // the Computer tab and the chat of a session that was paused or stopped read its state
    // again: it starts now, and it runs once this returns
    await emitSessionEvent({
        sessionId,
        event: { type: 'SandboxStatus', sandboxStatus: 'STARTING' },
    })
    const started = canResume
        ? await runTiming.step(sessionId, 'resume', () =>
              resumeSandbox({
                  sessionId,
                  snapshotId: vmId,
                  userId,
                  secrets,
                  isStopped,
                  stopSignal,
                  onComputer,
              })
          )
        : await provisionSandbox({
              sessionId,
              userId,
              secrets,
              isStopped,
              stopSignal,
              onComputer,
          })
    await emitSessionEvent({
        sessionId,
        event: { type: 'SandboxStatus', sandboxStatus: 'RUNNING' },
    })
    return started
}

/** a wake that failed: the session is paused again, not left on STARTING, and the tab says why */
const keepPaused = async (data: { sessionId: string; error: unknown }): Promise<void> => {
    const { sessionId, error } = data
    await prisma.session
        .update({ where: { id: sessionId }, data: { sandboxStatus: 'PAUSED' } })
        .catch(() => {
            // Intentionally swallowed: the session may be gone
        })
    await emitSessionEvent({
        sessionId,
        event: {
            type: 'SandboxStatus',
            sandboxStatus: 'PAUSED',
            error: busyWordsOf(error) ?? WAKE_FAILED_WORDS,
        },
    })
}

/**
 * The Resume button of the Computer and Terminal tabs: wakes the paused sandbox of a
 * session, under the same slot limit and with the same secrets as a run. A sandbox that
 * is gone is not replaced here (a new one needs the clone of a run): the session is
 * marked stopped, and the next prompt starts a new sandbox.
 */
const wakeSandbox = async (data: WakeSandboxInput): Promise<WakeSandboxResult> => {
    const { sessionId, userId, secrets } = data
    const state = await readSandboxState(sessionId)
    const vmId = state?.vmId
    if (!vmId || state?.sandboxStatus === 'STOPPED' || !state?.sandboxStatus) {
        return { status: 'SKIPPED' }
    }
    if (state.sandboxStatus === 'RUNNING' && getActiveSandbox(sessionId)) {
        return { status: 'RUNNING', sandboxId: vmId }
    }

    if (userId) {
        try {
            const places = await readPlacesAhead({ redis: getRedisPub(), userId, sessionId })
            const { toPause } = await reserveSandboxSlot({
                userId,
                sessionId,
                ...places,
                withoutRun: true,
            })
            for (const victim of toPause) {
                await pauseSandbox({
                    sessionId: victim.sessionId,
                    sandboxId: victim.vmId ?? undefined,
                })
            }
        } catch (error) {
            // L1: no computer is free. this one stays paused, Resume can try again
            if (!isSandboxBusy(error)) throw error
            await keepPaused({ sessionId, error })
            return { status: 'FAILED' }
        }
    }

    try {
        let sandbox: any = null
        if (mockClientOverride && typeof mockClientOverride.resume === 'function') {
            const mockClient = mockClientOverride
            sandbox = await retryTooFast<any>({
                run: () => mockClient.resume({ sessionId, snapshotId: vmId }),
                waitsMs: TOO_FAST_WAITS_MS.map(() => 0),
            })
        } else if (process.env.E2B_API_KEY && !vmId.startsWith('mock-')) {
            // connect resumes a paused sandbox with its files and memory
            sandbox = await retryTooFast({
                run: () =>
                    Sandbox.connect(vmId, {
                        apiKey: process.env.E2B_API_KEY,
                        timeoutMs: SANDBOX_TIMEOUT_MS,
                    }),
            })
        }
        if (!sandbox) return { status: 'SKIPPED' }

        const sandboxId = sandbox.sandboxId || vmId
        activeSandboxes.set(sessionId, sandbox)
        activeSandboxes.set(sandboxId, sandbox)
        remoteSandboxes.delete(sessionId)
        // E #2: a screen start that ran into the pause does not stop the start after the wake
        await ScreenService.clearStartError({ sessionId })
        await ensureWorkspaceDir(sandbox).catch((error: unknown) => {
            console.warn(
                `[E2BSandboxService] Warning verifying /workspace on wake for ${sessionId}:`,
                error
            )
        })
        await applySecretsToSandbox({ sandbox, secrets })
        await prisma.session
            .update({
                where: { id: sessionId },
                data: {
                    vmId: sandboxId,
                    sandboxStatus: 'RUNNING',
                    sandboxStartedAt: new Date(),
                    vmLastActivityAt: new Date(),
                },
            })
            .catch(() => {
                // Intentionally swallowed: the session may be gone
            })
        void TerminalBridgeService.onSandboxReady({ sessionId, sandbox })
        await emitSessionEvent({
            sessionId,
            event: { type: 'SandboxStatus', sandboxStatus: 'RUNNING' },
        })
        return { status: 'RUNNING', sandboxId }
    } catch (error) {
        console.error(`[E2BSandboxService] could not wake the sandbox of ${sessionId}:`, error)
        if (!isSandboxGone(error)) {
            // still on E2B (a full account, a timeout, a network error): it stays paused,
            // with its files, and the next wake tries again
            await keepPaused({ sessionId, error })
            return { status: 'FAILED' }
        }
        // killed, or past E2B's paused retention: the next prompt starts a new sandbox
        await prisma.session
            .update({ where: { id: sessionId }, data: { sandboxStatus: 'STOPPED' } })
            .catch(() => {
                // Intentionally swallowed: the session may be gone
            })
        await TerminalBridgeService.publishStatus(sessionId, 'none')
        await emitSessionEvent({
            sessionId,
            event: { type: 'SandboxStatus', sandboxStatus: 'STOPPED' },
        })
        return { status: 'GONE' }
    }
}

/**
 * Record activity on a session's sandbox (agent step, terminal input) and keep the E2B
 * timeout ahead of it, so a busy sandbox is never paused.
 */
const keepSandboxAlive = async (data: KeepSandboxAliveInput): Promise<void> => {
    const { sessionId } = data
    const now = Date.now()
    if (now - (lastKeepAliveAt.get(sessionId) ?? 0) < KEEP_ALIVE_THROTTLE_MS) return
    lastKeepAliveAt.set(sessionId, now)

    await touchSandboxActivity({ sessionId, force: true })
    const sandbox = activeSandboxes.get(sessionId)
    if (sandbox && typeof sandbox.setTimeout === 'function') {
        await sandbox.setTimeout(SANDBOX_TIMEOUT_MS).catch((err: any) => {
            console.warn(
                `[E2BSandboxService] could not extend the timeout for session ${sessionId}:`,
                err?.message || err
            )
        })
    }
}

/** Push a sandbox's E2B timeout forward while it is in use (the sweeper calls it). */
const extendSandboxTimeout = async (data: ExtendSandboxTimeoutInput): Promise<void> => {
    const { sessionId, sandboxId } = data
    const local = activeSandboxes.get(sessionId)
    if (local && typeof local.setTimeout === 'function') {
        await local.setTimeout(SANDBOX_TIMEOUT_MS)
        return
    }
    if (!sandboxId || sandboxId.startsWith('mock-')) return
    if (mockClientOverride && typeof mockClientOverride.extendById === 'function') {
        await mockClientOverride.extendById(sandboxId)
    } else if (process.env.E2B_API_KEY) {
        await Sandbox.setTimeout(sandboxId, SANDBOX_TIMEOUT_MS, {
            apiKey: process.env.E2B_API_KEY,
        })
    }
}

const handleDisconnect = async (data: HandleDisconnectInput): Promise<void> => {
    const { sessionId } = data
    console.log(
        `[E2BSandboxService] Client tab disconnect detected for session ${sessionId}. Preserving active background container execution.`
    )
    // Containers are intentionally not paused or terminated when browser tabs close
    // to enable autonomous background task execution, tests, and git operations.
}

const destroySandbox = async (data: DestroySandboxInput): Promise<boolean> => {
    const { sandboxId } = data
    console.log(`[E2BSandboxService] Destroying sandbox ${sandboxId}`)

    try {
        const sandbox = activeSandboxes.get(sandboxId)
        if (sandbox) {
            if (typeof sandbox.kill === 'function') {
                await sandbox.kill()
            }
            activeSandboxes.delete(sandboxId)
            void TerminalBridgeService.destroyPtySession({ sessionId: sandboxId })
        } else if (!sandboxId.startsWith('mock-')) {
            // started by another worker (admin stop): kill it in E2B by its id
            if (mockClientOverride && typeof mockClientOverride.killById === 'function') {
                await mockClientOverride.killById(sandboxId)
            } else if (process.env.E2B_API_KEY) {
                await Sandbox.kill(sandboxId, { apiKey: process.env.E2B_API_KEY })
            }
        }
        for (const [key, value] of activeSandboxes.entries()) {
            if (value?.sandboxId === sandboxId) activeSandboxes.delete(key)
        }
        return true
    } catch (e: any) {
        console.error(`[E2BSandboxService] Error destroying sandbox ${sandboxId}:`, e)
        return false
    }
}

const executeCommand = async (
    data: ExecuteSandboxCommandInput
): Promise<ExecuteSandboxCommandResult> => {
    const { sandboxId, sessionId, command, cwd, timeoutMs, onData, signal, envs, label } = data
    console.log(
        `[E2BSandboxService] Executing command on sandbox ${sandboxId}: ${label ?? command}`
    )

    // K4: no sandbox is an error, never a made-up success
    const sandbox = await connectedSandbox({ sandboxId, sessionId })

    let output = ''
    // the secrets of this run, so a reused or resumed sandbox uses today's values
    const secretEnvs = secretEnvsOf(sandbox) ?? envs
    const runOptions = {
        ...(secretEnvs ? { envs: secretEnvs } : {}),
        cwd: cwd || '/workspace',
        timeoutMs: timeoutMs || 600000, // 10 minute safety cap per command execution
        onStdout: (chunk: any) => {
            const text = typeof chunk === 'string' ? chunk : chunk?.line || String(chunk)
            output += text
            if (onData) onData(text)
        },
        onStderr: (chunk: any) => {
            const text = typeof chunk === 'string' ? chunk : chunk?.line || String(chunk)
            output += text
            if (onData) onData(text)
        },
    }
    try {
        // a run that can be stopped (#637): the command runs as a handle, so the stop kills it
        const result = signal
            ? await runKillableCommand({
                  start: () => sandbox.commands.run(command, { ...runOptions, background: true }),
                  signal,
                  // the time limit kills the process: the wait alone would leave it running
                  timeoutMs: runOptions.timeoutMs,
              })
            : await sandbox.commands.run(command, runOptions)
        return { exitCode: result?.exitCode ?? 0, output }
    } catch (error) {
        // the e2b sdk throws for every exit code other than 0: that is a result of the
        // command, with its output, not a failure of the sandbox
        const exitCode = exitCodeOfCommandError(error)
        if (exitCode === undefined) throw error
        return { exitCode, output }
    }
}

/**
 * The sandbox a command or a file step of a run works in (K4). A handle this worker lost
 * is connected again by its id when the sandbox still runs. A paused sandbox is not woken
 * and a new one is never made here: the files of the run are in this one. With no sandbox
 * the step fails with the true reason.
 */
const connectedSandbox = async (data: { sandboxId: string; sessionId?: string }): Promise<any> => {
    const { sandboxId, sessionId } = data
    let sandbox = activeSandboxes.get(sandboxId)
    if (!sandbox && sessionId) {
        const found = await getSessionSandbox({ sessionId })
        // the session may have a newer sandbox by now: that is not the one of this run
        if (found && (!found.sandboxId || found.sandboxId === sandboxId)) sandbox = found
    }
    if (!sandbox) throw new SandboxNotConnectedError(sandboxId)
    if (!sandbox.commands || typeof sandbox.commands.run !== 'function') {
        throw new SandboxNotConnectedError(sandboxId, 'it cannot run commands')
    }
    return sandbox
}

const runAgentSession = async (data: RunAgentSessionInput) => {
    const {
        sessionId,
        userId,
        userRules,
        sandboxId,
        prompt,
        workspaceDir,
        secrets,
        model,
        llm: runLlm,
        billingSource,
        effort,
        planFirst,
        userMessageSequence,
        skills: pickedSkillNames,
        disabledMcps,
        disabledPlugins,
        attachments: jobAttachments,
        freePlan,
    } = data
    console.log(`[E2BSandboxService] Starting in-sandbox agent runner session for ${sessionId}`)

    const effectiveUserRules = userRules

    // the canned answer is only for tests and mock sandboxes. a real run with no model
    // client fails below: it never shows a fake answer
    const isMock =
        !!mockClientOverride ||
        sandboxId?.startsWith('mock-') ||
        sessionId?.startsWith('mock-') ||
        process.env.NODE_ENV === 'test'

    if (!isMock && !runLlm) {
        return (async function* () {
            yield {
                data: JSON.stringify({
                    type: 'AgentError',
                    code: 'NO_MODEL',
                    error: 'This run has no model to run on. Pick a model and send the message again.',
                }),
            }
            yield { data: JSON.stringify({ type: 'AgentEnd' }) }
        })()
    }

    if (isMock) {
        const streamGenerator = (async function* () {
            yield { data: JSON.stringify({ type: 'AgentStart' }) }
            yield { data: JSON.stringify({ type: 'TurnStart' }) }
            yield {
                data: JSON.stringify({
                    type: 'AgentStatus',
                    message: `Executing prompt in E2B sandbox: ${prompt}`,
                }),
            }
            yield {
                data: JSON.stringify({
                    type: 'StreamChunk',
                    content: `[In-Sandbox Runner] Processing prompt: ${prompt}`,
                }),
            }
            yield { data: JSON.stringify({ type: 'TurnEnd' }) }
            yield { data: JSON.stringify({ type: 'AgentEnd' }) }
        })()
        return streamGenerator
    }

    const effectiveSandboxId = sandboxId || sessionId
    // the screen starts before the first computer or browser step (CU2-B)
    const ensureRunScreen = async () => {
        const sandbox = activeSandboxes.get(effectiveSandboxId)
        if (!sandbox) throw new Error('the computer is not running')
        return ScreenService.ensureScreen(sessionId, sandbox)
    }
    // the secret values of this run: a typed value shows as $NAME in the steps and results
    const runSecretEnvs = toSecretEnvs(secrets)
    const adapter = new RemotePlatformAdapter(effectiveSandboxId, {
        sessionId,
        redisClient: getRedisPub(),
        secretEnvs: runSecretEnvs,
        ensureScreen: ensureRunScreen,
        currentSandboxId: () => activeSandboxes.get(effectiveSandboxId)?.sandboxId,
        // the inbox item, the toast and the push come from the server's AskQuestionPrompt
        // handler (markQuestionAsked), which checks the user's level and an open tab
        // the wait for an answer is not time worked (#672). a question that parks ends the run
        onQuestion: () => workedTime.pause({ sessionId }),
        onQuestionSettled: async () => {
            await workedTime.resume({ sessionId })
            await clearPendingQuestion(sessionId, getRedisPub())
        },
        // a stop (#637) kills the sandbox command in flight and ends a wait for an answer
        signal: data.stop?.signal,
    })
    activeAdapters.add(adapter)
    // the client the job chose: the user's own key, or December's Anthropic key on
    // credits. neither falls back to the other
    const llm = runLlm!

    // the same tools as the terminal agent (read, write, edit, bash, plan, tool search;
    // browser, web search, tasks and diff edits load when needed), plus the questions the
    // web answers. find, grep and ls run through bash, as in the cli
    // a free plan run only reads and writes the plan (G5)
    const tools = freePlan
        ? [ReadFileTool, LsTool, FindFilesTool, GrepSearchTool, UpdatePlanTool]
        : [...CORE_TOOLS, AskQuestionTool]

    const secretKeys = Array.isArray(secrets) ? secrets.map((s) => s.key).filter(Boolean) : []

    // the user's saved skills and mcp servers (#632): the agent loads a skill when a task
    // matches it, the mcp servers connect when the run starts
    // F2: these reads do not need each other, so they run together
    const runWorkspaceDir = workspaceDir || '/workspace'
    // #670: a stop during the setup does not wait for the slow steps in the computer. what is
    // left here are short reads, then the stream below ends the run as every stopped run ends
    const stopSignal = data.stop?.signal
    const [
        connections,
        account,
        repoRules,
        repoSkills,
        pullRequestTool,
        suggestSetupTool,
        contextRow,
    ] = await runTiming.step(sessionId, 'run context', () =>
        Promise.all([
            loadUserConnections(userId),
            loadAccountContext(userId),
            // the repository's own AGENTS.md / CLAUDE.md, read in the sandbox: the worker's
            // disk is not the repository, so the harness does not look there
            // (localDiscovery: false)
            untilStopped({
                signal: stopSignal,
                run: () =>
                    projectRules.loadSandboxProjectRules({
                        fs: adapter.fs,
                        workspaceDir: runWorkspaceDir,
                    }),
            }).then((read) => read?.value ?? []),
            // the repository's own skills, read in the sandbox too
            untilStopped({
                signal: stopSignal,
                run: () =>
                    loadSandboxRepoSkills({
                        bash: adapter.bash,
                        workspaceDir: runWorkspaceDir,
                    }),
            }).then((read) => read?.value ?? []),
            // a pull request only when the user asks for one: this tool saves the ask
            loadOpenPullRequestTool(sessionId),
            // the first run of a repository suggests its commands (#692)
            freePlan ? null : loadSuggestSetupTool(sessionId),
            // the real conversation of the session (AgentContext): every save of the agent
            // writes it, and the next run goes on from it. a run with no prompt sequence
            // keeps none
            prisma.session
                .findUnique({
                    where: { id: sessionId },
                    select: {
                        contextStartSequence: true,
                        // the repository, named in the environment block (R1-a: the message
                        // has no url)
                        githubRepoOwner: true,
                        githubRepoName: true,
                        gitProvider: true,
                        repoUrl: true,
                        githubRepoUrl: true,
                        githubRun: true,
                    },
                })
                .catch(() => null),
        ])
    )
    // installed plugins (connections page): their skills join the saved skills
    const runPlugins = activePlugins({
        plugins: connections.plugins,
        disabledPlugins: disabledPlugins ?? [],
    })
    const runSkills = [
        ...connections.skills,
        ...pluginSkillRows({ plugins: runPlugins, ownSkills: connections.skills }),
    ]

    // the memory (connections): the user's memories that are on always go into the prompt;
    // December's own, and the memory tool that saves them, only while the user lets December
    // save memories
    const accountRules = withAccountContext({ context: account, userRules: effectiveUserRules })
    const memoryTool =
        userId && account.memoryEnabled
            ? createMemoryTool({
                  userId,
                  sessionId: sessionId ?? null,
                  sessionTitle: sessionId ? await readSessionTitle(sessionId) : null,
                  memories: account.memories,
                  secretValues: Array.isArray(secrets)
                      ? secrets.map((s) => s.value).filter(Boolean)
                      : [],
              })
            : null

    // the recorded cost and tokens of this session, for a user who asks (#687)
    const sessionUsageTool = sessionUsageToolFor({ sessionId, userId })

    // files the agent shares with the user land in the Artifacts tab of the session
    const shareFileTool = sessionId
        ? createShareFileTool({
              sessionId,
              exec: (command) => adapter.bash.exec(command),
              readBytes: async (path) => {
                  const sandbox = activeSandboxes.get(effectiveSandboxId)
                  if (!sandbox?.files?.read) throw new Error('the sandbox is not connected')
                  return sandbox.files.read(path, { format: 'bytes' })
              },
              publish: (artifact) =>
                  emitSessionEvent({ sessionId, event: artifactSharedEvent(sessionId, artifact) }),
          })
        : null

    // an image file of the sandbox shown to the model (U1-A), only for models that read images
    const viewImageTool = viewImageToolFor({
        readsImages: modelReadsImages(model),
        exec: (command) => adapter.bash.exec(command),
        readBytes: async (path) => {
            const sandbox = activeSandboxes.get(effectiveSandboxId)
            if (!sandbox?.files?.read) throw new Error('the sandbox is not connected')
            return sandbox.files.read(path, { format: 'bytes' })
        },
    })

    // the screen with the mouse and the keyboard (CU4-B), only for models that read images
    let recordingStarted = false
    const computerTool = sessionId
        ? computerToolFor({
              readsImages: modelReadsImages(model),
              sessionId,
              // the label keeps the long script, and the text it types, out of the log
              exec: (command) =>
                  executeCommand({
                      sandboxId: effectiveSandboxId,
                      sessionId,
                      command,
                      label: '(computer step)',
                      envs: runSecretEnvs,
                      signal: data.stop?.signal,
                  }),
              readBytes: async (path) => {
                  const sandbox = activeSandboxes.get(effectiveSandboxId)
                  if (!sandbox?.files?.read) throw new Error('the sandbox is not connected')
                  return sandbox.files.read(path, { format: 'bytes' })
              },
              ensureScreen: ensureRunScreen,
              publish: (event) => emitSessionEvent({ sessionId, event }),
              redis: getRedisPub(),
              sandboxId: () => activeSandboxes.get(effectiveSandboxId)?.sandboxId,
              onRecordingStart: () => {
                  recordingStarted = true
              },
              secretEnvs: runSecretEnvs,
          })
        : null

    const contextStart = contextRow?.contextStartSequence ?? 0

    // P3: the machine and the repository the agent works on, read from the sandbox with
    // one command. A probe that fails gives nothing: the run goes on without the facts.
    // A later run of the same context uses the block the first run read: a new probe
    // (git status, file tree) changes the system prompt, and the whole prompt cache was
    // written again at the start of each run
    const savedEnvironment = Number.isInteger(userMessageSequence)
        ? await loadSavedEnvironment({
              store: prismaSavedConversationStore,
              sessionId,
              contextStartSequence: contextStart,
          }).catch((error: unknown) => {
              console.warn(`[AGENT EXECUTION] saved environment unread for '${sessionId}':`, error)
              return null
          })
        : null
    const environment =
        savedEnvironment ??
        (await runTiming.step(sessionId, 'environment', () =>
            untilStopped({
                signal: stopSignal,
                run: () =>
                    probeSandboxEnvironment({
                        workspaceDir: runWorkspaceDir,
                        exec: (command) =>
                            executeCommand({
                                sandboxId: effectiveSandboxId,
                                sessionId,
                                command,
                                label: '(environment probe)',
                                cwd: '/',
                                timeoutMs: ENVIRONMENT_PROBE_TIMEOUT_MS,
                                signal: stopSignal,
                            }),
                    }),
            }).then((probed) => probed?.value ?? null)
        ))
    const repository = toSessionRepoFullName(contextRow)
    if (environment?.isGitRepo && repository) environment.repository = repository
    // F7: the commands the user saved for the repository. a saved block keeps its own, so the
    // prompt stays the same for the provider's cache
    if (environment && !savedEnvironment && userId && repository) {
        const commands = projectCommandsOf(
            await loadRepoSetup({
                userId,
                gitProvider: contextRow?.gitProvider ?? 'GITHUB',
                repoPath: repository,
            })
        )
        if (commands) environment.commands = commands
    }

    const savedConversation = Number.isInteger(userMessageSequence)
        ? savedConversationRepository({
              store: prismaSavedConversationStore,
              sessionId,
              contextStartSequence: contextStart,
              throughSequence: userMessageSequence as number,
              environment,
          })
        : null

    const harness = new AgentHarness({
        llm,
        tools: freePlan
            ? tools
            : [
                  ...tools,
                  ...(sessionUsageTool ? [sessionUsageTool] : []),
                  ...(memoryTool ? [memoryTool] : []),
                  ...(pullRequestTool ? [pullRequestTool] : []),
                  ...(suggestSetupTool ? [suggestSetupTool] : []),
                  ...(shareFileTool ? [shareFileTool] : []),
                  ...(computerTool ? [computerTool] : []),
                  ...(viewImageTool ? [viewImageTool] : []),
              ],
        deferredTools: freePlan ? [] : DEFERRED_TOOLS,
        ...(savedConversation ? { sessionRepository: savedConversation } : {}),
        operations: adapter,
        workspaceDir: runWorkspaceDir,
        projectRules: repoRules,
        localDiscovery: false,
        skills: buildRunSkills({ account: runSkills, repo: repoSkills }),
        ...(environment ? { environment } : {}),
        sessionId,
        userId,
        // the agent's own rules have no cloud part: the cloud lines join the user's rules
        userRules:
            [
                accountRules,
                TURN_END_PROMPT_LINE,
                shareFileTool ? SHARE_FILE_PROMPT_LINE : '',
                suggestSetupTool ? SUGGEST_SETUP_PROMPT_LINE : '',
                computerTool ? COMPUTER_PROMPT_LINE : '',
                SANDBOX_APPS_PROMPT_LINE,
                TEST_LOGIN_PROMPT_LINE,
            ]
                .filter(Boolean)
                .join('\n\n') || undefined,
        runtime: 'cloud',
        availableSecrets: secretKeys,
        // the session's effort is the agent's reasoning level; runs started without one
        // (github app) stay on fast
        ...runModelConfig({ model, effort, provider: llm.id, source: billingSource }),
    })

    const agent = harness.getAgent()
    // F6: searches through bash run together. nobody is asked for permission in a cloud run
    agent.parallelReads = true
    // what the run costs on December credits: a conversation that stays in the prompt cache
    // while the user reads, and a summary before it gets long and dear to read each step
    const longCache = usesLongPromptCache({
        source: billingSource,
        freePlan: Boolean(freePlan),
        githubRun: isGithubRun(contextRow?.githubRun),
    })
    if (longCache) agent.promptCacheTtl = '1h'
    if (billingSource === 'CREDITS') agent.compactAtRatio = CREDITS_COMPACT_RATIO
    // a long silent thought: the chat hears that the model works, so its live line does
    // not say that the provider gives no response
    agent.onModelAlive = createModelAlivePulse({
        send: (event) => emitSessionEvent({ sessionId, event }),
    })
    // ST5-B: the worker shuts down and hands the run on: the agent stops where it is
    data.handOffSignal?.addEventListener('abort', () => agent.abort(), { once: true })
    // T1-B: a turn that used tools and ends with no words gets one more answer
    agent.hooks = { ...agent.hooks, silentEndMessage: SILENT_END_MESSAGE }

    // ST2-B: a text reply while the plan still has open items is not the end: the agent
    // hears which items are open and goes on (at most twice for one message of the user).
    // ST6-B: a question nobody answered parks, and the run ends after that turn
    // K5: after the plan check, a turn that changed code and ran no check after its last
    // edit is sent back once
    // K1: a background task of the sandbox that ended is told to the model one time, as
    // the terminal does: at the start of its next turn, or before the run ends. The first
    // turn of a run always asks the sandbox: a task may have ended between two runs
    let askedForTaskNotes = false
    const takeTaskNote = async (): Promise<string> => {
        const force = !askedForTaskNotes
        askedForTaskNotes = true
        return (await adapter.takeTaskNotifications({ force })).join('\n\n')
    }
    const cloudBeforeStop = createCloudBeforeStop({
        getMessages: () => agent.messages,
        own: agent.hooks?.beforeStop,
        takeTaskNote,
    })
    const ownStopAfterTurn = agent.hooks?.shouldStopAfterTurn
    agent.hooks = {
        ...agent.hooks,
        // a free run ends with its plan: no "items are still open" nudge back to work
        beforeStop: freePlan
            ? async () => undefined
            : async () => (await cloudBeforeStop()) || undefined,
        shouldStopAfterTurn: async () =>
            adapter.getParkedQuestionId() !== null || (await ownStopAfterTurn?.()) === true,
    }
    // G5: a free run calls no tool outside its list, whatever the harness added
    if (freePlan) {
        const ownBeforeTool = agent.hooks?.beforeToolCall
        agent.hooks = {
            ...agent.hooks,
            beforeToolCall: async (toolCall) =>
                FREE_PLAN_TOOLS.has(toolCall.name)
                    ? ownBeforeTool?.(toolCall)
                    : { block: true, reason: 'Only reading the code is allowed in a free plan.' },
        }
    }

    // /permissions (#632): tool calls that match the user's deny rules are blocked
    const owner = userId
        ? await prisma.user
              .findUnique({ where: { id: userId }, select: { toolDenyRules: true } })
              .catch(() => null)
        : null
    const denyHook = buildDenyRulesHook(owner?.toolDenyRules ?? [])
    if (denyHook) {
        const ownHook = agent.hooks?.beforeToolCall
        agent.hooks = {
            ...agent.hooks,
            beforeToolCall: async (toolCall) => (await denyHook(toolCall)) ?? ownHook?.(toolCall),
        }
    }

    // a new message while December works (#637): the agent reads it at its next turn, with
    // its files and picked skills like the prompt of a run
    const steering = data.steering
    if (steering) {
        const toSteeringPrompt = async (item: SteeringItem) => {
            try {
                const sandbox =
                    activeSandboxes.get(sessionId) || activeSandboxes.get(effectiveSandboxId)
                const files = readJobAttachments({ sessionId, value: item.attachments })
                const attachments =
                    files.length > 0
                        ? await writeTurnAttachments({
                              sandbox,
                              folder: item.userMessageSequence ?? 'steering',
                              attachments: files,
                          })
                        : []
                return await buildTurnPrompt({
                    prompt: item.prompt,
                    planFirst: false,
                    sandbox,
                    attachments,
                    viewImages: Boolean(viewImageTool),
                    skills: pickTurnSkills({
                        skills: runSkills,
                        names: item.skills ?? [],
                    }),
                })
            } catch (error) {
                console.warn(`[AGENT EXECUTION] steering files skipped for '${sessionId}':`, error)
                return item.prompt
            }
        }
        agent.hooks = {
            ...agent.hooks,
            getSteeringMessages: async () => {
                const messages: AgentMessage[] = []
                for (const item of await steering.take()) {
                    messages.push({ role: 'user', content: await toSteeringPrompt(item) })
                    // the saved conversation now holds this message too
                    if (item.userMessageSequence !== undefined) {
                        savedConversation?.markThrough(item.userMessageSequence)
                    }
                }
                return messages
            },
        }
    }

    // K1: the notes about finished background tasks go with the messages of the user (a
    // run started with no steering watcher gets them too)
    const ownSteeringMessages = agent.hooks?.getSteeringMessages
    agent.hooks = {
        ...agent.hooks,
        getSteeringMessages: async () => {
            const messages: AgentMessage[] = (await ownSteeringMessages?.()) ?? []
            const note = await takeTaskNote()
            return note ? [...messages, { role: 'user', content: note }] : messages
        },
    }

    // the conversation so far: the saved one, exactly as the agent had it, when it is
    // still good; else rebuilt from the chat rows (older sessions, /clear, /rewind)
    const saved = Number.isInteger(userMessageSequence)
        ? await loadSavedConversation({
              store: prismaSavedConversationStore,
              sessionId,
              contextStartSequence: contextStart,
              userMessageSequence: userMessageSequence as number,
              ...(longCache ? { picturesLiveMs: CONTEXT_PICTURES_LIVE_1H_MS } : {}),
              onSavedAt: (savedAt) => {
                  agent.promptCache = { at: savedAt.getTime() }
              },
          }).catch((error: unknown) => {
              console.warn(`[AGENT EXECUTION] saved conversation unread for '${sessionId}':`, error)
              return null
          })
        : null
    if (saved) {
        agent.messages = [{ role: 'system', content: agent.systemPrompt }, ...saved]
    }

    // no usable saved conversation: rebuild it from the chat rows in PostgreSQL
    if (!saved) {
        try {
            const historicalDbMessages = await prisma.message.findMany({
                where: {
                    sessionId,
                    // /clear and /compact move the start; the saved prompt of this turn is
                    // sent by the loop itself, so the history stops before it
                    sequence: {
                        gte: contextStart,
                        ...(userMessageSequence ? { lt: userMessageSequence } : {}),
                    },
                },
                orderBy: { sequence: 'asc' },
            })

            if (historicalDbMessages && historicalDbMessages.length > 0) {
                const rehydratedMessages: AgentMessage[] = []
                for (const msg of historicalDbMessages) {
                    if (msg.role === 'SYSTEM') {
                        rehydratedMessages.push({ role: 'system', content: msg.content })
                    } else if (msg.role === 'USER') {
                        rehydratedMessages.push({ role: 'user', content: msg.content })
                    } else if (msg.role === 'ASSISTANT') {
                        const blocks = Array.isArray(msg.blocks) ? (msg.blocks as any[]) : []
                        const commandBlocks = blocks.filter((b: any) => b && b.type === 'command')
                        if (commandBlocks.length > 0) {
                            const toolCalls = commandBlocks.map((b: any) => ({
                                id: b.toolCallId,
                                name: b.toolName,
                                input:
                                    typeof b.toolInput === 'string'
                                        ? b.toolInput
                                        : JSON.stringify(b.toolInput || {}),
                            }))
                            rehydratedMessages.push({
                                role: 'assistant',
                                content: msg.content || '',
                                toolCalls,
                            })
                            for (const cmd of commandBlocks) {
                                rehydratedMessages.push({
                                    role: 'tool',
                                    toolCallId: (cmd as any).toolCallId,
                                    content: (cmd as any).output || '',
                                })
                            }
                        } else {
                            rehydratedMessages.push({
                                role: 'assistant',
                                content: msg.content || '',
                            })
                        }
                    }
                }

                const nonSystemMessages = rehydratedMessages.filter((m) => m.role !== 'system')
                if (nonSystemMessages.length > 0) {
                    agent.messages = [
                        { role: 'system', content: agent.systemPrompt },
                        ...nonSystemMessages,
                    ]
                }
            }
        } catch (rehydrateErr) {
            console.error(
                `[AGENT EXECUTION] Error rehydrating context for session '${sessionId}':`,
                rehydrateErr
            )
        }
    }

    // the free plan run (review SgKC2kAqZKfZZg95nYvCFi): what it did, for its end
    let freeTimer: ReturnType<typeof setTimeout> | null = null
    let freeWrotePlan = false
    let freeFailed = false
    let freeEnded = false
    /** marks the FreePlan row and gives the events that close the run (once) */
    const endFreeRun = async (): Promise<Array<Record<string, unknown>>> => {
        if (!freePlan || freeEnded) return []
        freeEnded = true
        const outcome = await finishFreeRun({
            sessionId,
            failed: freeFailed,
            wrotePlan: freeWrotePlan,
        }).catch((error: unknown) => {
            console.error(
                `[AGENT EXECUTION] could not close the free plan of '${sessionId}'`,
                error
            )
            return 'used' as const
        })
        // G12: our failure gave the claim back, so the normal error card stays alone
        return outcome === 'refunded' ? [] : [freePlanUsedEvent()]
    }

    // the steps of the setup that started: after a stop they end before the run does
    let setupSteps: Promise<unknown>[] = []

    const streamGenerator = (async function* () {
        try {
            console.log(
                `[AGENT EXECUTION] Agent loop started for session '${sessionId}'. Running AgentHarness loop...`
            )
            const activeSandbox =
                activeSandboxes.get(sessionId) || activeSandboxes.get(effectiveSandboxId)
            // F2: the checkpoint, the attachments and the tools of the user do not need each
            // other. The mcp servers connect one group after the other, so the tools always
            // come in the same order (the provider's prompt cache)
            const connectTools = async () => {
                await Promise.all([
                    // installed plugins (connections page): their files go into the sandbox
                    // first, so their skills and mcp servers find them. a plugin that fails is
                    // skipped
                    activeSandbox && userId && !freePlan
                        ? installPluginsInSandbox({
                              sandbox: activeSandbox,
                              plugins: runPlugins,
                              loadFiles: (id) => loadPluginFiles({ userId, id }),
                              signal: stopSignal,
                          }).catch((error: unknown) => {
                              console.warn(
                                  `[AGENT EXECUTION] plugins skipped for '${sessionId}':`,
                                  error
                              )
                          })
                        : undefined,
                    // the user's mcp servers (#632): a server that fails never fails the run. a
                    // free run connects none (G5)
                    freePlan
                        ? undefined
                        : connectAgentMcpServers({
                              agent,
                              servers: connections.mcpServers,
                              disabledMcps: disabledMcps ?? [],
                          }).catch((error: unknown) => {
                              console.warn(
                                  `[AGENT EXECUTION] mcp servers skipped for '${sessionId}':`,
                                  error
                              )
                          }),
                ])
                if (stopSignal?.aborted) return
                // the mcp servers of the plugins: a command server runs in the sandbox
                await connectPluginMcpServers({
                    agent,
                    sandbox: activeSandbox,
                    servers: pluginMcpServers({
                        plugins: freePlan ? [] : runPlugins,
                        takenNames: connections.mcpServers.map((server) => server.name),
                        disabledMcps: disabledMcps ?? [],
                    }),
                    cwd: workspaceDir || '/workspace',
                    secrets: toSecretEnvs(secrets),
                    userId,
                }).catch((error: unknown) => {
                    console.warn(
                        `[AGENT EXECUTION] plugin mcp servers skipped for '${sessionId}':`,
                        error
                    )
                })
            }
            const prepareTurn = async () => {
                const attachmentsReady =
                    // the files sent with this message (#634) go into the sandbox, outside the
                    // repository. an image goes as a path, and a model that reads images looks
                    // at it with view_image (U1-A)
                    jobAttachments && jobAttachments.length > 0
                        ? writeTurnAttachments({
                              sandbox: activeSandbox,
                              folder: userMessageSequence ?? 'prompt',
                              attachments: jobAttachments,
                          })
                        : Promise.resolve([])
                setupSteps = [
                    attachmentsReady,
                    // the files before this turn, for /rewind
                    runTiming.step(sessionId, 'checkpoint', () =>
                        createTurnCheckpoint({
                            sandbox: activeSandbox,
                            sequence: userMessageSequence,
                        })
                    ),
                    runTiming.step(sessionId, 'tools', connectTools),
                ]
                await Promise.all(setupSteps)
                return buildTurnPrompt({
                    prompt,
                    planFirst: Boolean(planFirst),
                    sandbox: activeSandbox,
                    attachments: await attachmentsReady,
                    viewImages: Boolean(viewImageTool),
                    skills: pickTurnSkills({
                        skills: runSkills,
                        names: pickedSkillNames ?? [],
                    }),
                })
            }
            // null: the run was stopped, and stoppableRun below never starts the agent
            const prepared = await untilStopped({ signal: stopSignal, run: prepareTurn })
            const turnPrompt = prepared?.value ?? prompt
            // the loop starts at its first read. with a stop watch (#637), a stop ends the
            // run at once, and a stop that came before this point never starts the agent
            // a sandbox that replaced another: the agent learns that the old files are gone
            // a question an earlier run parked (ST6-B) is answered by this run's prompt
            await clearPendingQuestion(sessionId, getRedisPub())
            const runPrompt = freePlan ? withFreePlan(turnPrompt) : turnPrompt
            // G5: read only and at most FREE_PLAN_MAX_TURNS turns and FREE_PLAN_MAX_MS long
            if (freePlan) freeTimer = setTimeout(() => agent.abort(), FREE_PLAN_MAX_MS)
            const agentLoop = runAgentLoop(
                agent,
                withSandboxNote(runPrompt, data.sandboxNote),
                freePlan ? { readOnly: true, maxTurns: FREE_PLAN_MAX_TURNS } : undefined
            )
            const loopEvents = data.stop
                ? stoppableRun({ events: agentLoop, stop: data.stop, abort: () => agent.abort() })
                : agentLoop
            // the steps of the Computer tab are reported behind the agent: the end of the
            // run waits for the last ones, so they arrive before the chat says it ended
            const runEvents = computerTool
                ? reportedBeforeEnd({
                      events: loopEvents,
                      drain: (maxMs) => computerTool.drainSteps(maxMs),
                  })
                : loopEvents
            let sentFilesSignature = ''
            for await (const event of runEvents) {
                if (freePlan) {
                    if (event.type === 'ToolCallStart' && event.toolCall?.name === 'update_plan') {
                        freeWrotePlan = true
                    }
                    // the cap stopped a call: the card below says it, not a model error
                    if (event.type === 'AgentError') {
                        if (freePlan.exceeded()) continue
                        freeFailed = true
                    }
                    // R2-B: the card that the free credits are used, before the run ends
                    if (event.type === 'AgentEnd') {
                        for (const closing of await endFreeRun()) {
                            yield { data: JSON.stringify(closing) }
                        }
                    }
                }
                // the messages the agent reads at this turn (#637), before the turn starts
                for (const delivered of steering?.eventsBefore(event) ?? []) {
                    yield { data: JSON.stringify(delivered) }
                }
                if (event.type === 'AgentStatus') {
                    console.log(`[AGENT STATUS] Session '${sessionId}': ${event.message}`)
                } else if (event.type === 'StreamChunk') {
                    if (event.content) {
                        console.log(
                            `[AGENT STREAM] Session '${sessionId}': "${event.content.slice(0, 60)}..."`
                        )
                    }
                } else if (event.type === 'AgentEnd') {
                    console.log(
                        `[AGENT END] Agent loop finished successfully for session '${sessionId}'`
                    )
                }
                yield { data: JSON.stringify(event) }
                // ST6-B: the question nobody answered is parked: the chat keeps it open
                if (
                    event.type === 'ToolCallResult' &&
                    event.result.toolCallId === adapter.getParkedQuestionId()
                ) {
                    yield {
                        data: JSON.stringify({
                            type: 'QuestionParked',
                            questionId: event.result.toolCallId,
                        }),
                    }
                }

                // the files the agent wrote, sent only when they changed since the last send. Not
                // named `result`: the web takes `result` as the end of the run and stopped
                // listening after the first file edit
                if (event.type === 'ToolCallResult' || event.type === 'TurnEnd') {
                    const modifiedFiles = adapter.getModifiedFiles()
                    const signature = filesSignature(modifiedFiles)
                    if (signature && signature !== sentFilesSignature) {
                        sentFilesSignature = signature
                        yield {
                            data: JSON.stringify({
                                type: 'FilesUpdated',
                                generatedFiles: modifiedFiles,
                            }),
                        }
                    }
                }
            }
        } catch (err: any) {
            console.error(
                `[AGENT EXECUTION] Error during agent loop for session '${sessionId}':`,
                err
            )
            yield {
                data: JSON.stringify({
                    type: 'AgentError',
                    error: err?.message || String(err),
                }),
            }
            if (freePlan) {
                freeFailed = true
                for (const closing of await endFreeRun()) {
                    yield { data: JSON.stringify(closing) }
                }
            }
            // as at a normal end: the last steps arrive before the chat says it ended
            await computerTool?.drainSteps(END_WAIT_MS)
            yield { data: JSON.stringify({ type: 'AgentEnd' }) }
        } finally {
            activeAdapters.delete(adapter)
            // the chat already says stopped. the run mark waits here for the steps in flight, so
            // the next run (its checkpoint, its plugins) never works next to them in the sandbox
            // and no mcp connection opens after the close below. each step has a time limit
            await Promise.allSettled(setupSteps)
            // every way out of a run comes here (its end, a stop, an error, a time limit):
            // the step pictures that are still on their way arrive before the run closes
            await computerTool?.drainSteps()
            if (freeTimer) clearTimeout(freeTimer)
            // G6: a free run's computer pauses as soon as the plan is written
            if (freePlan) {
                await pauseSandbox({ sessionId, sandboxId: effectiveSandboxId }).catch(
                    (error: unknown) => {
                        console.warn(
                            `[AGENT EXECUTION] could not pause the free run's computer '${sessionId}'`,
                            error
                        )
                    }
                )
            }
            // the mcp connections belong to this run: the next run connects again
            await disconnectAgentMcpServers(agent)
            // a run that ends (or is stopped) no longer waits for an answer. a parked
            // question still does (ST6-B): the session keeps its "needs answer" mark
            if (adapter.getParkedQuestionId() === null) {
                await clearPendingQuestion(sessionId, getRedisPub())
            }
            // a recording the agent did not stop is kept now. never fails the run
            if (recordingStarted) {
                await finishRecording({
                    sessionId,
                    sandbox: activeSandboxes.get(effectiveSandboxId),
                    publish: (event) => emitSessionEvent({ sessionId, event }),
                })
            }
        }
    })()

    return streamGenerator
}

const runEphemeralTask = async (data: EphemeralTaskInput): Promise<EphemeralTaskResult> => {
    const { taskType, gitToken, taskRunner } = data
    console.log(`[E2BSandboxService] Spawning isolated ephemeral sandbox for ${taskType}`)

    let sandbox: any = null
    try {
        if (mockClientOverride) {
            sandbox = await mockClientOverride.create({ taskType, isEphemeral: true })
        } else if (process.env.E2B_API_KEY) {
            sandbox = await Sandbox.create({
                apiKey: process.env.E2B_API_KEY,
                template: E2B_TEMPLATE,
                timeoutMs: envInt('EPHEMERAL_SANDBOX_TIMEOUT_MS', 600_000),
                metadata: { env: e2bEnvTag(), kind: 'ephemeral' },
            })
        } else {
            sandbox = {
                sandboxId: `ephemeral-${taskType}-${Date.now()}`,
                commands: {
                    run: async () => ({
                        exitCode: 0,
                        stdout: 'Ephemeral task executed',
                        stderr: '',
                    }),
                },
                kill: async () => {},
            }
        }

        if (sandbox?.sandboxId) {
            activeSandboxes.set(sandbox.sandboxId, sandbox)
        }

        // In-memory credential hygiene: Pass GITHUB_TOKEN in-memory without disk footprint
        const envVars: Record<string, string> = {}
        if (gitToken) {
            envVars['GITHUB_TOKEN'] = gitToken
        }

        let resultData: any = { status: 'COMPLETED', taskType }
        if (taskRunner) {
            resultData = await taskRunner(sandbox)
        }

        return { success: true, data: resultData }
    } catch (e: any) {
        console.error(`[E2BSandboxService] Ephemeral task ${taskType} failed:`, e)
        return { success: false, error: e?.message || String(e) }
    } finally {
        if (sandbox) {
            if (sandbox.sandboxId) {
                activeSandboxes.delete(sandbox.sandboxId)
            }
            if (typeof sandbox.kill === 'function') {
                await sandbox.kill().catch(() => {})
            }
        }
    }
}

const getPreviewUrl = async (data: {
    sessionId: string
    sandboxId?: string
    port?: number
}): Promise<string> => {
    const { sessionId, sandboxId, port } = data
    const targetPort = port || 5173
    const targetId = sandboxId || sessionId
    const sandbox = activeSandboxes.get(targetId) || activeSandboxes.get(sessionId)

    if (sandbox && typeof sandbox.getHost === 'function') {
        try {
            const host = await sandbox.getHost(targetPort)
            return host.startsWith('http') ? host : `https://${host}`
        } catch (err) {
            console.error(`[E2BSandboxService] Failed to get E2B host for port ${targetPort}:`, err)
        }
    }

    const targetHost = `session-${sessionId}-${targetPort}.preview.december.ai`
    return `https://${targetHost}`
}

const getActiveSandbox = (sessionId: string) => {
    return activeSandboxes.get(sessionId) || activeSandboxes.get(sessionId.replace(/^session-/, ''))
}

/** the saved state of a session's sandbox, or null when the session is gone */
const readSandboxState = async (
    sessionId: string
): Promise<{ vmId: string | null; sandboxStatus: string | null } | null> => {
    try {
        return await prisma.session.findUnique({
            where: { id: sessionId },
            select: { vmId: true, sandboxStatus: true },
        })
    } catch (error) {
        console.warn(
            `[E2BSandboxService] could not read the sandbox state of ${sessionId}:`,
            (error as Error)?.message || error
        )
        return null
    }
}

/**
 * A handle to a session's running sandbox on any worker: the one in memory, or a
 * connection by its id. Never wakes a paused sandbox (connect would): a look at the
 * terminal or the screen does not start a computer.
 */
const getSessionSandbox = async (data: { sessionId: string }): Promise<any | null> => {
    const { sessionId } = data
    const local = getActiveSandbox(sessionId)
    if (local) return local

    const state = await readSandboxState(sessionId)
    const vmId = state?.vmId
    if (!vmId || state?.sandboxStatus !== 'RUNNING' || vmId.startsWith('mock-')) {
        remoteSandboxes.delete(sessionId)
        return null
    }
    const cached = remoteSandboxes.get(sessionId)
    if (cached && cached.vmId === vmId) return cached.sandbox

    try {
        let sandbox: any = null
        if (mockClientOverride && typeof mockClientOverride.connectById === 'function') {
            sandbox = await mockClientOverride.connectById(vmId)
        } else if (process.env.E2B_API_KEY) {
            sandbox = await Sandbox.connect(vmId, { apiKey: process.env.E2B_API_KEY })
        }
        if (!sandbox) return null
        remoteSandboxes.set(sessionId, { vmId, sandbox })
        return sandbox
    } catch (error) {
        console.warn(
            `[E2BSandboxService] could not connect to the sandbox of ${sessionId}:`,
            (error as Error)?.message || error
        )
        return null
    }
}

/**
 * A handle to a sandbox that is about to be stopped, to save its work first: the one in
 * memory, or a connection by its id. The connect wakes a paused sandbox, which is wanted
 * here: its files are read one last time. null when the sandbox cannot be reached.
 */
const openSandboxForBackup = async (data: OpenSandboxForBackupInput): Promise<any | null> => {
    const { sessionId, sandboxId } = data
    const local = activeSandboxes.get(sessionId) || activeSandboxes.get(sandboxId)
    if (local) return local
    if (sandboxId.startsWith('mock-')) return null
    try {
        if (mockClientOverride) {
            return typeof mockClientOverride.connectById === 'function'
                ? await mockClientOverride.connectById(sandboxId)
                : null
        }
        if (!process.env.E2B_API_KEY) return null
        return await Sandbox.connect(sandboxId, { apiKey: process.env.E2B_API_KEY })
    } catch (error) {
        console.warn(
            `[E2BSandboxService] could not open sandbox ${sandboxId} for a backup:`,
            (error as Error)?.message || error
        )
        return null
    }
}

/** forgets a connection made by getSessionSandbox (the sandbox paused or stopped) */
const forgetSessionSandbox = (sessionId: string) => {
    remoteSandboxes.delete(sessionId)
}

/**
 * The worker shuts down (ST5-B): every question that waits for its answer parks now, so its
 * run ends by itself, and the answer starts the next run on another worker
 */
const parkWaitingQuestions = async (): Promise<number> => {
    let parked = 0
    for (const adapter of activeAdapters) {
        try {
            if (await adapter.parkQuestionNow()) parked += 1
        } catch (error) {
            console.error('[SANDBOX SERVICE] could not park a question:', error)
        }
    }
    return parked
}

const detachAllActiveAdapters = async (): Promise<void> => {
    console.log(`[SANDBOX SERVICE] Detaching ${activeAdapters.size} active platform adapter(s)...`)
    for (const adapter of activeAdapters) {
        try {
            await adapter.detachAll()
        } catch (e: any) {
            console.error('[SANDBOX SERVICE] Error detaching adapter:', e?.message || e)
        }
    }
    activeAdapters.clear()
    await TerminalBridgeService.stop()
}

export const E2BSandboxService = {
    warmComputer,
    setMockClient,
    resetMockClient,
    emitSessionEvent,
    emitRunFailure,
    announceSessionStatus,
    parkWaitingQuestions,
    provisionSandbox,
    sandboxStillThere,
    isSandboxGone,
    pauseSandbox,
    resumeSandbox,
    acquireSessionSandbox,
    wakeSandbox,
    keepSandboxAlive,
    extendSandboxTimeout,
    handleDisconnect,
    destroySandbox,
    executeCommand,
    connectedSandbox,
    getPreviewUrl,
    getActiveSandbox,
    getSessionSandbox,
    openSandboxForBackup,
    forgetSessionSandbox,
    readSandboxState,
    runAgentSession,
    runEphemeralTask,
    detachAllActiveAdapters,
}
