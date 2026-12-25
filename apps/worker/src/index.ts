import { watchModelDetails } from '@december/providers'
import './env'
import { prisma } from '@december/database'
import {
    getCleanProviderDisplayName,
    readSessionEffort,
    readSessionSwitches,
    readStopRequest,
    runMarkKey,
} from '@december/shared'
import { AGENT_JOB_RETENTION } from '@december/shared/queue'
import { Queue, Worker, Job } from 'bullmq'
import Redis from 'ioredis'
import jwt from 'jsonwebtoken'

import { readJobAttachments } from './attachments'
import { checkSavedMcpServer, readNameList } from './connections'
import { E2BSandboxService, SandboxWaitStoppedError } from './e2b-sandbox.service'
import { envInt } from './env-number'
import { createBudgetedLlm, findFreeRun } from './free-plan'
import { finishGithubRun } from './github-run'
import { startWorkerHeartbeat } from './heartbeat'
import {
    backUpRunWork,
    handleAutonomousTaskBranchAndPr,
    processGrpcStream,
    publishRunEvent,
    subscribeToInterrupts,
} from './listener'
import {
    loadOwnKeyProvider,
    loadWalletProvider,
    normalizeBillingSource,
    OwnKeyUnavailableError,
    resolveSecretsEncKey,
    tagOwnKeyErrors,
    WalletUnavailableError,
} from './llm-source'
import { LostRunSweeper } from './lost-run-sweeper'
import { readPreviousStatus, runMachineStart } from './machine-start'
import { createMachineStartDeps } from './machine-start-deps'
import { retrySessionPush } from './push-retry'
import { sweepSnapshots } from './repo-snapshot'
import { isSessionRunClosing } from './run-closing'
import { createRunTracker, queueContinueRun, shutdownRuns } from './run-handoff'
import { loadRunSecrets } from './run-secrets'
import { createRedisSteeringStore, joinRun, watchRunSteering } from './run-steering'
import { stoppedRunEnd, stoppedRunEvents, watchRunStop } from './run-stop'
import { runTiming } from './run-timing'
import { IdleSandboxSweeper } from './sandbox-limits'
import { runSandboxPause } from './sandbox-pause'
import { lostSandboxLine, runSandboxStop } from './sandbox-stop'
import { ScreenRelayService } from './screen-relay.service'
import { screenSleep } from './screen-sleep'
import { createSandboxScreenSleeper } from './screen-sleep-sandbox'
import { ScreenService } from './screen.service'
import { nameSessionAtRunStart } from './session-title'
import {
    checkRunSpend,
    clearStaleHeldRun,
    prismaSpendLimitStore,
    spendLimitEvent,
    toHeldRun,
} from './spend-limits'
import { TerminalBridgeService } from './terminal-bridge.service'
import { WakeUpSweeper } from './wake-up-sweeper'
import { backUpBeforeStop, waitToPause } from './work-backup'

import type { RunSteering } from './run-steering'
import type { RunStop, RunStopReason } from './run-stop'
import type { LLMProvider } from '@december/providers'

if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) {
    throw new Error('REDIS_URL must be configured in production for Worker.')
}

if (process.env.NODE_ENV === 'production' && !resolveSecretsEncKey()) {
    // credits runs still work; every own-key run would fail until this is set
    console.error(
        '[WORKER ENGINE] SECRETS_ENC_KEY is not set (same value as the server). Own-key runs will fail.'
    )
}

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'

const redisConnection: any = new Redis(REDIS_URL, {
    maxRetriesPerRequest: null,
})
redisConnection.on('error', (err: any) => {
    console.error('[Worker Redis Connection Error]', err?.message || err)
})

// a new message while December works (#637): the waiting messages and the run mark
const steeringStore = createRedisSteeringStore(() => redisConnection)
let agentJobsQueue: Queue | null = null
const getAgentJobsQueue = () => {
    agentJobsQueue ??= new Queue('agent_jobs', {
        connection: redisConnection,
        defaultJobOptions: AGENT_JOB_RETENTION,
    })
    return agentJobsQueue
}

console.log("Worker started, waiting for jobs on 'agent_jobs'...")

// the daily model details (reasoning levels, names): read now and every 6 hours
if (process.env.NODE_ENV !== 'test') watchModelDetails()

/** the runs this worker works on: a shutdown waits for them, then hands them on (ST5-B) */
const activeRuns = createRunTracker()

export const worker = new Worker(
    'agent_jobs',
    async (job: Job) => {
        const { sessionId, userId, taskType, prUrl, gitToken, reviewId, model, provider } = job.data
        const billingSource = normalizeBillingSource(job.data.billingSource)
        const effectiveTaskType = taskType || job.name

        console.log(
            `Processing job ${job.id} (type: ${effectiveTaskType}) for session ${sessionId || reviewId}`
        )

        // Retry on the MCPs tab: connect one saved server, save its status, close it
        if (effectiveTaskType === 'mcp_check') {
            const { mcpServerId } = job.data
            if (typeof userId !== 'string' || typeof mcpServerId !== 'string') {
                return { status: 'SKIPPED', reason: 'no server' }
            }
            return checkSavedMcpServer({ userId, mcpServerId })
        }

        // admin page (a9): pause or stop one sandbox, on whichever worker started it
        if (effectiveTaskType === 'sandbox_control') {
            const { action, sandboxId } = job.data
            if (action === 'stop' && sandboxId) {
                // throws when the kill failed, so the queue tries the stop again
                return runSandboxStop(
                    // an admin stop keeps the session, so it asks for a backup. a session
                    // that is deleted sends no `backup`
                    { sessionId, sandboxId, backup: job.data.backup === true },
                    {
                        backUp: (target) =>
                            backUpBeforeStop({
                                sessionId: target.sessionId,
                                openSandbox: () => E2BSandboxService.openSandboxForBackup(target),
                                backUp: backUpRunWork,
                            }),
                        destroy: E2BSandboxService.destroySandbox,
                        readSandboxId: async (id) => {
                            const row = await prisma.session.findUnique({
                                where: { id },
                                select: { vmId: true },
                            })
                            return row?.vmId ?? null
                        },
                        sayStopped: async (id) => {
                            await prisma.session
                                .update({
                                    where: { id },
                                    data: { vmStatus: 'STOPPED', sandboxStatus: 'STOPPED' },
                                })
                                .catch(() => {
                                    // Intentionally swallowed: the session may be gone
                                })
                            await E2BSandboxService.announceSessionStatus({ sessionId: id })
                            await TerminalBridgeService.destroyPtySession({
                                sessionId: id,
                                status: 'none',
                            })
                            await ScreenService.forgetScreen({ sessionId: id })
                            await E2BSandboxService.emitSessionEvent({
                                sessionId: id,
                                event: { type: 'SandboxStatus', sandboxStatus: 'STOPPED' },
                            })
                        },
                    }
                )
            }
            // a computer for a prompt the user still writes (F9)
            if (action === 'warm') {
                const { repoUrl, gitProvider, branch } = job.data
                if (typeof userId !== 'string' || typeof repoUrl !== 'string') {
                    return { status: 'SKIPPED', reason: 'no repository' }
                }
                const status = await E2BSandboxService.warmComputer({
                    userId,
                    repoUrl,
                    gitProvider: gitProvider === 'GITLAB' ? 'GITLAB' : 'GITHUB',
                    branch: typeof branch === 'string' ? branch : null,
                })
                return { status }
            }
            // Start screen of the Computer tab (CU2-B): the desktop in the running sandbox
            if (action === 'screen_start') {
                if (!sessionId) return { status: 'SKIPPED', reason: 'no session' }
                return ScreenService.handleScreenStartJob({
                    sessionId,
                    tz: job.data.tz,
                    getSandbox: () => E2BSandboxService.getSessionSandbox({ sessionId }),
                    verify: job.data.verify === true,
                })
            }
            // the Resume button of the Computer and Terminal tabs, and Start computer (AS2-B)
            if (action === 'resume' || action === 'start') {
                if (!sessionId) return { status: 'SKIPPED', reason: 'no session' }
                return runMachineStart(
                    {
                        action,
                        sessionId,
                        userId,
                        sandboxId: typeof sandboxId === 'string' ? sandboxId : null,
                        previousStatus: readPreviousStatus(job.data.previousStatus),
                        // read from the database here: the job holds no values (K1-A)
                        secrets: await loadRunSecrets(job.data),
                    },
                    createMachineStartDeps(() => redisConnection)
                )
            }
            // the pause that follows a stop (#637) must not pause the sandbox under an agent
            // that is still going to run: a prompt sent after the stop holds the session
            // nor may any pause cut off the push of a stopped run (#670)
            if (sessionId) {
                const mayPause = await waitToPause({
                    afterStop: job.data.afterStop === true,
                    stoppedRunId:
                        typeof job.data.stoppedRunId === 'string' ? job.data.stoppedRunId : null,
                    readMarkOwner: () =>
                        redisConnection.get(runMarkKey(sessionId)).catch((error: unknown) => {
                            console.warn('[WORKER ENGINE] could not read the run mark', error)
                            return null
                        }),
                    isRunClosing: () => isSessionRunClosing(sessionId),
                })
                if (!mayPause) {
                    console.log(
                        `[WORKER ENGINE] Session '${sessionId}' has a new run. Leaving its sandbox as it is.`
                    )
                    return { status: 'SKIPPED', reason: 'a run holds the session' }
                }
            }
            // a pause that fails at E2B is tried again. when every try fails the job fails,
            // and nothing says "paused" about a computer that still runs (#681)
            return runSandboxPause(
                { sessionId, sandboxId },
                {
                    pause: E2BSandboxService.pauseSandbox,
                    readSandbox: E2BSandboxService.readSandboxState,
                    readMarkOwner: (id) => redisConnection.get(runMarkKey(id)),
                }
            )
        }

        // Retry push on the "December lost access" card (R6)
        if (effectiveTaskType === 'push_work') {
            if (typeof sessionId !== 'string') return { status: 'SKIPPED', reason: 'no session' }
            return retrySessionPush({
                sessionId,
                readSession: (id) =>
                    prisma.session.findUnique({
                        where: { id },
                        select: { vmId: true, prBranch: true },
                    }),
                openSandbox: E2BSandboxService.openSandboxForBackup,
                push: handleAutonomousTaskBranchAndPr,
                publish: publishRunEvent,
            })
        }

        // the old github job: github runs are normal sessions now (Session.githubRun)
        if (effectiveTaskType === 'github_issue_fix') {
            console.warn(`[WORKER ENGINE] Discarding old github_issue_fix job #${job.id}`)
            return { status: 'DISCARDED', error: 'github_issue_fix jobs are no longer used' }
        }

        // Handle Ephemeral Tasks (One-Click Fix, Security Audit)
        const isEphemeralTask = ['one_click_fix', 'security_audit'].includes(effectiveTaskType)

        if (isEphemeralTask) {
            if (userId) {
                const user = await prisma.user.findUnique({
                    where: { id: userId },
                    select: { creditBalance: true },
                })
                if (user && user.creditBalance < 50) {
                    console.warn(
                        `[WORKER ENGINE] Insufficient credits for user '${userId}' to run ephemeral task '${effectiveTaskType}'`
                    )
                    return {
                        reviewId,
                        status: 'FAILED',
                        taskType: effectiveTaskType,
                        output: 'Insufficient balance: A minimum balance of $0.50 is required.',
                    }
                }
            }

            const result = await E2BSandboxService.runEphemeralTask({
                sessionId: sessionId || reviewId,
                taskType: effectiveTaskType as any,
                repoUrl: prUrl,
                gitToken,
                taskRunner: async (sandbox) => {
                    let runOutput = ''
                    if (sandbox.commands?.run) {
                        await sandbox.commands.run('mkdir -p /workspace').catch(() => {})
                        if (prUrl) {
                            await sandbox.commands
                                .run(`git clone ${prUrl} /workspace`)
                                .catch((e: any) => {
                                    console.warn(
                                        `Git clone warning for ephemeral task: ${e?.message || e}`
                                    )
                                })
                        }

                        if (effectiveTaskType === 'security_audit') {
                            const auditRes = await sandbox.commands
                                .run('npm audit --json', { cwd: '/workspace' })
                                .catch(() => null)
                            runOutput = auditRes?.stdout || ''
                        } else if (effectiveTaskType === 'one_click_fix') {
                            const fixRes = await sandbox.commands
                                .run('npm run fix --if-present', { cwd: '/workspace' })
                                .catch(() => null)
                            runOutput = fixRes?.stdout || 'Fix applied'
                        }
                    }
                    return {
                        reviewId,
                        status: 'COMPLETED',
                        taskType: effectiveTaskType,
                        output: runOutput,
                    }
                },
            })
            return result
        }

        // the stop watch of this run (#637), from the sandbox start until the run ends
        let stop: RunStop | undefined
        // the messages sent while this run works (#637). the listener ends it with the run;
        // a job that ends before the run starts ends it here
        let steering: RunSteering | undefined
        let runStarted = false
        // the run was stopped before the agent started (a stop while the job waited in the
        // queue or ran its checks): the run ends as stopped, and no sandbox is started for it
        const endStoppedBeforeStart = async (reason: RunStopReason) => {
            console.log(
                `[WORKER ENGINE] Session '${sessionId}' was stopped before job #${job.id} started. The agent does not start.`
            )
            await prisma.session
                .updateMany({
                    where: { id: sessionId, vmStatus: { in: ['PROVISIONING', 'RUNNING'] } },
                    data: { vmStatus: 'STOPPED' },
                })
                .catch(() => {
                    // Intentionally swallowed: the events below still end the run for the web
                })
            for (const event of stoppedRunEvents({ runningToolCallIds: [], reason })) {
                await E2BSandboxService.emitSessionEvent({ sessionId, event })
            }
            return { status: 'STOPPED', reason }
        }
        try {
            console.log(
                `[WORKER ENGINE] Picked up job #${job.id} (type: ${effectiveTaskType}) for session '${sessionId}'`
            )

            if (sessionId) {
                const session = await prisma.session.findUnique({
                    where: { id: sessionId },
                    select: { id: true },
                })
                if (!session) {
                    console.warn(
                        `[WORKER ENGINE] Session '${sessionId}' not found in database. Discarding stale/orphan job #${job.id}.`
                    )
                    return { status: 'DISCARDED', error: 'Session not found' }
                }
                // one run for a session: the id of this run owns the run mark. a job whose
                // run does not own it must not work; its prompt goes to the run that does
                const runId =
                    typeof job.data.runId === 'string' && job.data.runId
                        ? job.data.runId
                        : `job:${job.id}`
                const joined = await joinRun({
                    store: steeringStore,
                    sessionId,
                    runId,
                    item: {
                        prompt: String(job.data.prompt ?? ''),
                        ...(Number.isInteger(job.data.userMessageSequence)
                            ? { userMessageSequence: job.data.userMessageSequence }
                            : {}),
                        ...(Array.isArray(job.data.attachments)
                            ? { attachments: job.data.attachments }
                            : {}),
                        skills: readNameList(job.data.skills),
                    },
                }).catch((error: unknown) => {
                    // redis failed: the run still works, as it did before marks had an owner
                    console.warn(`[WORKER ENGINE] could not join the run of '${sessionId}'`, error)
                    return 'owner' as const
                })
                if (joined === 'handed-off') {
                    console.warn(
                        `[WORKER ENGINE] Another run works on session '${sessionId}'. Job #${job.id} gave it its prompt.`
                    )
                    return { status: 'DISCARDED', error: 'another run works on the session' }
                }

                // from here the session counts as working. a message that nobody took
                // before the run ended starts a run like this one, with its own prompt
                steering = watchRunSteering({
                    sessionId,
                    runId,
                    store: steeringStore,
                    // the session is free again: the web sends its next queued message
                    onClosed: ({ runFollows }) =>
                        E2BSandboxService.emitSessionEvent({
                            sessionId,
                            event: { type: 'RunClosed', sessionId, runFollows },
                        }),
                    startRun: async (items, nextRunId) => {
                        const last = items[items.length - 1]
                        if (!last) return
                        const {
                            userMessageSequence: _sequence,
                            attachments: _attachments,
                            // a job queued before K1-A held secret values: the next run reads
                            // them from the database, so no value goes back into redis
                            secrets: _secrets,
                            ...sameRun
                        } = job.data
                        // the + menu switches as saved now: one changed during this run holds
                        // for the next (P3-a). a failed read keeps the switches of this run
                        const switches = await prisma.sessionSettings
                            .findUnique({ where: { sessionId }, select: { config: true } })
                            .then((row) => readSessionSwitches(row?.config))
                            .catch((error: unknown) => {
                                console.warn(
                                    `[WORKER ENGINE] could not read the switches of '${sessionId}'`,
                                    error
                                )
                                return {}
                            })
                        await getAgentJobsQueue().add('run_agent', {
                            ...sameRun,
                            ...switches,
                            // the session is already marked for this run
                            runId: nextRunId,
                            prompt: last.prompt,
                            // the plan of this run stands: the agent goes on with the work
                            planFirst: false,
                            skills: last.skills ?? [],
                            ...(last.userMessageSequence
                                ? { userMessageSequence: last.userMessageSequence }
                                : {}),
                            ...(last.attachments ? { attachments: last.attachments } : {}),
                        })
                        // the session keeps showing as working until that run starts (R4).
                        // the mark passed to it, so no prompt of the server writes in between
                        await prisma.session
                            .updateMany({
                                where: { id: sessionId, vmStatus: { in: ['STOPPED', 'FAILED'] } },
                                data: { vmStatus: 'PROVISIONING' },
                            })
                            .catch((error: unknown) => {
                                console.warn(
                                    `[WORKER ENGINE] could not mark the next run of '${sessionId}'`,
                                    error
                                )
                            })
                    },
                })

                // a stop can arrive from here on. a stop that came earlier (while the job
                // waited in the queue) left a request in redis: the watch reads it now
                stop = watchRunStop({
                    sessionId,
                    subscribe: subscribeToInterrupts,
                    readStopRequest: () => readStopRequest(redisConnection, { sessionId, runId }),
                })
                await stop.ready
                const stoppedBy = stop.stoppedBy()
                if (stoppedBy) return await endStoppedBeforeStart(stoppedBy)

                // a session still on its prompt title gets a short title from a small model
                // on December's key, while the sandbox starts. it is not charged to the user
                nameSessionAtRunStart({
                    sessionId,
                    apiKey: process.env.ANTHROPIC_API_KEY,
                    publish: (event) => publishRunEvent(sessionId, event),
                }).catch((error: unknown) =>
                    console.warn(`[WORKER ENGINE] could not name session ${sessionId}`, error)
                )
            }

            // the model client, before a sandbox is provisioned. own key: the user's key,
            // decrypted, in memory only. December credits: December's Anthropic key, on the
            // wallet model the user picked. neither falls back to the other
            let runLlm: LLMProvider | undefined
            let runModel: string = model || ''
            // a level, or an old speed of a job queued before the change (fast is low)
            const jobEffort = readSessionEffort(job.data.effort)
            if (billingSource === 'CREDITS') {
                try {
                    const wallet = loadWalletProvider({
                        model,
                        apiKey: process.env.ANTHROPIC_API_KEY,
                    })
                    runLlm = wallet.llm
                    runModel = wallet.model
                } catch (walletErr: any) {
                    if (!(walletErr instanceof WalletUnavailableError)) throw walletErr
                    console.error(`[WORKER ENGINE] ${walletErr.message}`)
                    await prisma.session
                        .update({ where: { id: sessionId }, data: { vmStatus: 'FAILED' } })
                        .catch(() => {
                            // Intentionally swallowed: the error event below still ends the run
                        })
                    await E2BSandboxService.emitRunFailure({
                        sessionId,
                        error: {
                            type: 'AgentError',
                            code: 'WALLET_UNAVAILABLE',
                            error: walletErr.message,
                            message: walletErr.message,
                        },
                    })
                    return { status: 'FAILED', error: walletErr.message }
                }
            }
            if (billingSource === 'OWN_KEY') {
                try {
                    const ownKey = await loadOwnKeyProvider({ userId, provider })
                    runLlm = ownKey.llm
                    // never fall back to december's default model on the user's provider
                    runModel = model || ownKey.defaultModel
                } catch (keyErr: any) {
                    if (!(keyErr instanceof OwnKeyUnavailableError)) throw keyErr
                    await prisma.session
                        .update({ where: { id: sessionId }, data: { vmStatus: 'FAILED' } })
                        .catch(() => {
                            // Intentionally swallowed: DB fallback on own key failure
                        })
                    await E2BSandboxService.emitRunFailure({
                        sessionId,
                        error: {
                            type: 'AgentError',
                            code: 'BYOK_KEY_FAILED',
                            keyFailure: 'missing_key',
                            provider,
                            providerName: getCleanProviderDisplayName(provider),
                            billingSource,
                            error: keyErr.message,
                            message: keyErr.message,
                        },
                    })
                    return { status: 'FAILED', error: keyErr.message }
                }
            }

            // the free plan run (review SgKC2kAqZKfZZg95nYvCFi): only when the server took
            // the session's free plan for this message (G2). Its model client stops before
            // a call that could pass the person's cap (G4)
            const freeRun =
                job.data.freePlan === true ? await findFreeRun({ sessionId, userId }) : null
            let freeBudget: ReturnType<typeof createBudgetedLlm> | null = null
            if (freeRun && runLlm) {
                freeBudget = createBudgetedLlm({
                    llm: runLlm,
                    model: runModel,
                    capInCents: freeRun.capInCents,
                    spentInCents: freeRun.spentInCents,
                })
                runLlm = freeBudget.llm
            }

            if (userId && billingSource === 'CREDITS' && !freeRun) {
                const user = await prisma.user.findUnique({
                    where: { id: userId },
                    select: { creditBalance: true },
                })
                if (user && user.creditBalance < 1) {
                    console.warn(
                        `[WORKER ENGINE] Insufficient credits for user '${userId}' on session '${sessionId}'`
                    )
                    await prisma.session
                        .update({
                            where: { id: sessionId },
                            data: { vmStatus: 'FAILED' },
                        })
                        .catch(() => {
                            // Intentionally swallowed: DB fallback on credit check failure
                        })
                    await E2BSandboxService.emitRunFailure({
                        sessionId,
                        error: {
                            type: 'AgentError',
                            code: 'INSUFFICIENT_CREDITS',
                            error: 'Insufficient wallet credits',
                            message:
                                'Insufficient wallet credits. Please add credits at https://app.trydecember.com/settings/billing to continue.',
                        },
                    })
                    return { status: 'FAILED', error: 'Insufficient credits' }
                }
            }

            // spend limits (#638): a run on credits that would start at or over the session
            // limit or the day limit is asked first. it waits on the session row (with no
            // secrets) until the user answers "Continue"; the server then queues it again
            if (sessionId && !freeRun) {
                const reached = await checkRunSpend({
                    userId,
                    sessionId,
                    billingSource,
                    store: prismaSpendLimitStore,
                })
                if (reached) {
                    console.warn(
                        `[WORKER ENGINE] Session '${sessionId}' is at its ${reached.kind} spend limit. Holding job #${job.id}.`
                    )
                    await prisma.session.update({
                        where: { id: sessionId },
                        data: { limitHeldRun: toHeldRun(job.data) as any },
                    })
                    // the server showed the run as starting when it took the prompt (R3).
                    // RunClosed, at the end of this job, tells the lists
                    await prisma.session
                        .updateMany({
                            where: { id: sessionId, vmStatus: 'PROVISIONING' },
                            data: { vmStatus: 'STOPPED' },
                        })
                        .catch(() => {
                            // Intentionally swallowed: the stop of the run ends the status
                        })
                    await E2BSandboxService.emitSessionEvent({
                        sessionId,
                        event: spendLimitEvent(reached),
                    })
                    // the open session stops waiting for this run
                    await E2BSandboxService.emitSessionEvent({
                        sessionId,
                        event: stoppedRunEnd('limit'),
                    })
                    return { status: 'HELD', reason: reached.kind }
                }
                // this run starts: a held run that no question asks about is left over, and
                // must not start with the answer to a later question
                await clearStaleHeldRun({ db: prisma, sessionId }).catch((error: unknown) => {
                    console.warn(
                        `[WORKER ENGINE] could not clear the held run of '${sessionId}'`,
                        error
                    )
                })
            }

            // generate short-lived jwt
            const agentTokenSecret = process.env.AGENT_TOKEN_SECRET
            if (process.env.NODE_ENV === 'production' && !agentTokenSecret) {
                throw new Error('AGENT_TOKEN_SECRET must be configured in production for Worker.')
            }

            const token = jwt.sign({ userId, sessionId }, agentTokenSecret || 'secret', {
                expiresIn: '15m',
            })

            // a stop during the checks: no sandbox is started for an agent that never starts.
            // a stop while the sandbox starts cancels the start of the agent: the run then
            // ends as stopped, with the sandbox left as it is
            stop ??= watchRunStop({ sessionId, subscribe: subscribeToInterrupts })
            const stoppedInChecks = stop.stoppedBy()
            if (stoppedInChecks) return await endStoppedBeforeStart(stoppedInChecks)

            // reuse, resume or provision the session's sandbox; past the limit of running sandboxes
            // per user the least recently used one is paused first
            console.log(
                `[WORKER ENGINE] Acquiring the sandbox for session '${sessionId}' (userId: '${userId || 'anonymous'}')...`
            )
            // the job holds no secret values (K1-A): they are read and opened here
            // a free run gets none of the user's secrets (G6)
            const secrets = freeRun ? [] : await loadRunSecrets(job.data)
            runTiming.start({ sessionId, queuedAt: job.timestamp })
            const runStop = stop
            let provisionResult: Awaited<ReturnType<typeof E2BSandboxService.acquireSessionSandbox>>
            try {
                provisionResult = await E2BSandboxService.acquireSessionSandbox({
                    sessionId,
                    userId,
                    secrets,
                    // a stop while the run waits for a free computer (L1-B) ends the wait
                    isStopped: () => Boolean(runStop.stoppedBy()),
                    // a stop while the repository is cloned ends the start (#670)
                    stopSignal: runStop.signal,
                })
            } catch (error) {
                const stoppedWhileWaiting = runStop.stoppedBy()
                if (error instanceof SandboxWaitStoppedError && stoppedWhileWaiting) {
                    return await endStoppedBeforeStart(stoppedWhileWaiting)
                }
                throw error
            }
            console.log(
                `[WORKER ENGINE] E2B Sandbox container '${provisionResult.sandboxId}' is RUNNING (isMock: ${provisionResult.isMock}). Initializing agent session...`
            )
            // the session moved from Starting to Running: the lists hear it at once (R2)
            await E2BSandboxService.announceSessionStatus({ sessionId })
            // a stop while the sandbox started: the agent does not start, so the stop is
            // not held behind the setup of the run (checkpoint, plugins, MCP servers)
            const stoppedWhileStarting = stop.stoppedBy()
            if (stoppedWhileStarting) return await endStoppedBeforeStart(stoppedWhileStarting)

            // the api the agent in the sandbox calls back, from SERVER_URL
            const serverUrl = process.env.SERVER_URL?.trim()
            if (process.env.NODE_ENV === 'production' && !serverUrl) {
                throw new Error('SERVER_URL must be configured in production for Worker.')
            }
            const apiHostUrl = `${(serverUrl || 'http://localhost:4000').replace(/\/+$/, '')}/api/v1`
            // aborted when a shutdown hands this run to another worker (ST5-B)
            const handOff = new AbortController()
            const stream = await E2BSandboxService.runAgentSession({
                sessionId,
                userId,
                sandboxId: provisionResult.sandboxId,
                // set when this sandbox replaced another: the agent reads it with the prompt
                sandboxNote: provisionResult.sandboxNote,
                prompt: String(job.data.prompt ?? ''),
                workspaceDir: '/workspace',
                token,
                apiHostUrl,
                secrets,
                model: runModel,
                ...(runLlm ? { llm: runLlm } : {}),
                billingSource,
                ...(jobEffort ? { effort: jobEffort } : {}),
                planFirst: job.data.planFirst === true,
                ...(Number.isInteger(job.data.userMessageSequence)
                    ? { userMessageSequence: job.data.userMessageSequence }
                    : {}),
                // skills picked for this message, mcp servers off for this session (#632)
                skills: readNameList(job.data.skills),
                disabledMcps: readNameList(job.data.disabledMcps),
                disabledPlugins: readNameList(job.data.disabledPlugins),
                // the files sent with this message (#634)
                attachments: readJobAttachments({ sessionId, value: job.data.attachments }),
                stop,
                steering,
                handOffSignal: handOff.signal,
                ...(freeRun
                    ? { freePlan: { exceeded: freeBudget?.exceeded ?? (() => false) } }
                    : {}),
            })

            console.log(
                `[WORKER ENGINE] Agent loop started for session '${sessionId}'. Spawning stream listener...`
            )

            const eventStream =
                billingSource === 'OWN_KEY' && provider ? tagOwnKeyErrors(stream, provider) : stream

            // start listening in the background without blocking the worker pool
            // the listener ends the stop watch and the steering when the run ends
            runStarted = true
            const runSteering = steering
            const done = processGrpcStream(sessionId, eventStream, undefined, {
                billingSource,
                freePlan: Boolean(freeRun),
                stop,
                steering,
                // ST5-B: a shutdown hands the run to another worker with a "Continue"
                handOff: {
                    requested: () => handOff.signal.aborted,
                    queueContinue: async () => {
                        await queueContinueRun({
                            sessionId,
                            hasWaiting: async () => (await runSteering?.hasWaiting()) === true,
                            store: steeringStore,
                        })
                    },
                },
            }).catch((e: any) =>
                console.error(`[WORKER ENGINE] Stream failed for session ${sessionId}`, e)
            )
            // a shutdown waits for this run, then hands it on (ST5-B)
            activeRuns.track({ sessionId, done, handOff: () => handOff.abort() })

            return { status: 'RUNNING', sandboxId: provisionResult.sandboxId, token }
        } catch (e: any) {
            console.error(
                `[WORKER ENGINE] Failed to process job #${job.id} for session ${sessionId}`,
                e
            )
            // no run started: nothing is left to stop
            stop?.end()
            await prisma.session
                .update({
                    where: { id: sessionId },
                    data: { vmStatus: 'FAILED' },
                })
                .catch(() => {
                    // Intentionally swallowed: DB fallback on job processing error
                })
            throw e
        } finally {
            // no run started (no key, no credits, held at a limit, an error): the session
            // no longer counts as working, and a waiting message starts no run (one that was
            // sent after a stop does)
            if (!runStarted) {
                runTiming.drop(sessionId)
                stop?.end()
                await steering?.end({ discard: true })
            }
        }
    },
    {
        connection: redisConnection,
        // F1: jobs that start at once on this worker. a run leaves its place when its agent
        // starts, but a start that waits for a free computer (L1-B) holds one for minutes
        concurrency: envInt('WORKER_CONCURRENCY', 20),
        // a job queued with no retention of its own (an older server) is not kept for good
        ...AGENT_JOB_RETENTION,
    }
)

worker.on('failed', (job: any, err: any) => {
    console.error(`Job ${job?.id} failed with ${err.message}`)
    const lostSandbox = lostSandboxLine(job)
    if (lostSandbox) console.error(lostSandbox)
})

export const wakeUpSweeper = new WakeUpSweeper()
// pauses sandboxes with no agent step, terminal input or preview request for 10 minutes
export const idleSandboxSweeper = new IdleSandboxSweeper({
    pause: ({ sessionId, vmId }) =>
        E2BSandboxService.pauseSandbox({ sessionId, sandboxId: vmId ?? undefined }),
    extend: ({ sessionId, vmId }) =>
        E2BSandboxService.extendSandboxTimeout({ sessionId, sandboxId: vmId ?? undefined }),
})
// ends the runs of a worker that was killed (#689)
export const lostRunSweeper = new LostRunSweeper({
    redis: () => redisConnection,
    sessionsWithJobs: async () => {
        const jobs = await getAgentJobsQueue().getJobs([
            'active',
            'waiting',
            'paused',
            'prioritized',
            'delayed',
        ])
        return new Set(jobs.map((job) => job?.data?.sessionId).filter(Boolean))
    },
    emit: E2BSandboxService.emitSessionEvent,
    emitFailure: E2BSandboxService.emitRunFailure,
    closeWork: async ({ sessionId, vmId }) => {
        const isGithubRun = await finishGithubRun({
            sessionId,
            sandbox: null,
            hasError: true,
            summary: '',
        })
        if (isGithubRun || !vmId) return
        await backUpBeforeStop({
            sessionId,
            openSandbox: () =>
                E2BSandboxService.openSandboxForBackup({ sessionId, sandboxId: vmId }),
            backUp: backUpRunWork,
        })
    },
})
// the admin system tab shows when this worker last checked in
const heartbeat =
    process.env.NODE_ENV !== 'test'
        ? startWorkerHeartbeat({ redis: redisConnection, jobs: worker })
        : null
if (process.env.NODE_ENV !== 'test') {
    wakeUpSweeper.start()
    idleSandboxSweeper.start()
    lostRunSweeper.start()
    // F8: images nobody used for two weeks, once a day. one worker does it
    const sweepImages = async () => {
        if (!process.env.E2B_API_KEY) return
        try {
            const mine = await redisConnection.set(
                'repo_snapshot:sweep',
                '1',
                'EX',
                23 * 3600,
                'NX'
            )
            if (mine === 'OK') await sweepSnapshots()
        } catch (error) {
            console.warn('[WORKER ENGINE] the image sweep failed:', (error as Error)?.message)
        }
    }
    setTimeout(() => void sweepImages(), 60_000).unref()
    setInterval(() => void sweepImages(), 6 * 3600_000).unref()
    TerminalBridgeService.start().catch((err) => {
        console.error('[WORKER ENGINE] Failed to start TerminalBridgeService:', err)
    })
    // the live Computer tab: frames of the agent's browser while someone looks
    ScreenRelayService.start().catch((err) => {
        console.error('[WORKER ENGINE] Failed to start ScreenRelayService:', err)
    })
    // the screen sleeps after 10 min with no agent step and no viewer (DT10-A)
    screenSleep.use(
        createSandboxScreenSleeper({
            getSandbox: (sessionId) => E2BSandboxService.getActiveSandbox(sessionId),
            redis: redisConnection,
        })
    )
}

let shuttingDown = false
const shutdownGracefully = async () => {
    // SIGINT and SIGTERM can both arrive: the second changes nothing
    if (shuttingDown) return
    shuttingDown = true
    console.log('Shutting down worker process gracefully...')
    try {
        wakeUpSweeper.stop()
        idleSandboxSweeper.stop()
        lostRunSweeper.stop()
        // ST5-B: no new job (the jobs that started finish their start), then the runs end
        // by themselves within 2 min or go on on another worker
        await worker.close()
        const { handedOff } = await shutdownRuns({
            tracker: activeRuns,
            parkQuestions: E2BSandboxService.parkWaitingQuestions,
        })
        if (handedOff > 0) console.log(`Handed ${handedOff} run(s) to another worker.`)
        await heartbeat?.stop()
        await TerminalBridgeService.stop()
        await ScreenRelayService.stop()
        screenSleep.use(null)
        await E2BSandboxService.detachAllActiveAdapters()
        await redisConnection.quit()
    } catch {
        // Intentionally swallowed: Force exit on shutdown fallback
    }
    process.exit(0)
}

process.on('SIGINT', shutdownGracefully)
process.on('SIGTERM', shutdownGracefully)
