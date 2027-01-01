import { randomUUID } from 'node:crypto'

import { findMetadataModelName, getModelDetails, resolveContextWindow } from '@december/providers'
import {
    buildRestoreCommand,
    buildReviewPrompt,
    parsePullRequestUrl,
    readPushedBranch,
    readUsageTokens,
} from '@december/shared'

import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { appCache } from '../../shared/cache'
import { claimOnce, takeFlag } from '../../shared/claim-once'
import { isRunMarked } from '../../shared/run-mark'
import { cliDispatcher } from '../cli/cli.dispatcher'
import { executeSandboxCommand, writeSandboxFile } from '../platform/platform.utils'
import { sessionService } from '../session/session.service'
import { usageService } from '../usage/usage.service'

import { sessionCommandRepository } from './sessioncommand.repository'
import {
    toForkStartRef,
    AGENT_OVERHEAD_TOKENS,
    COMMAND_MODEL,
    COMPACT_SYSTEM_PROMPT,
    SIDE_QUESTION_SYSTEM_PROMPT,
    FILES_COMMAND,
    TASKS_COMMAND,
    TITLE_SYSTEM_PROMPT,
    CHECK_SCRIPT,
    CHECK_TOTAL_SECONDS,
    RESOLVE_CHECK_FILES_SCRIPT,
    areGlobsValid,
    buildCodeSearchCommand,
    buildFileSearchCommand,
    buildMatchRegExp,
    buildReplaceCommand,
    buildReplaceEnvs,
    collectCheckFiles,
    buildFileSearchEnvs,
    isNoNodeOutput,
    parseCheckProblems,
    parseCheckSections,
    parseReplaceOutput,
    parseResolvedCheckFiles,
    toCheckFileList,
    toCheckProblems,
    toMatchRegExp,
    buildStopTaskCommand,
    buildTaskLogCommand,
    buildTranscript,
    cleanTitle,
    estimateTokens,
    messageText,
    parseCodeSearchOutput,
    parseFileSearchOutput,
    parseFilesOutput,
    parseTaskLogOutput,
    parseOpenPorts,
    parseTasksOutput,
    isDecemberProcess,
} from './sessioncommand.utils'

import type {
    AskSideQuestion,
    CheckResult,
    CompactSession,
    ContextUsage,
    FileMatchOptions,
    FindUserTask,
    ReplaceResult,
    ReplaceSessionFiles,
    SessionFileList,
    GetCheck,
    ReadSessionTaskLog,
    RewindSession,
    RunCommandPrompt,
    RunInSandbox,
    SearchSessionCode,
    SearchSessionFiles,
    SessionRef,
    StartReview,
    StopSessionTask,
} from './sessioncommand.types'

type CommandSession = NonNullable<Awaited<ReturnType<typeof sessionCommandRepository.findSession>>>

const WORKING_STATUSES = ['PROVISIONING', 'RUNNING']

const loadSession = async (data: SessionRef): Promise<CommandSession> => {
    const { userId, sessionId } = data
    const session = await sessionCommandRepository.findSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    return session
}

/**
 * commands that change the conversation wait until the agent stops. a stopped run shows as
 * stopped while it still commits and pushes the files (#670): its run mark says it is not over
 */
const assertIdle = async (session: CommandSession) => {
    if (WORKING_STATUSES.includes(session.vmStatus) || (await isRunMarked(session.id))) {
        throw new AppError(
            'December is working in this session. Stop it or wait until it ends.',
            409
        )
    }
}

const clearListCache = async (userId: string) => {
    await appCache.delPattern(appCache.key('sessions', 'recent', userId, '*'))
}

/** runs a command in the session machine; the machine must exist (running or paused) */
const runInSandbox = async (data: RunInSandbox) => {
    const {
        session,
        command,
        timeoutMs = env.SESSION_COMMAND_TIMEOUT_MS,
        allowPaused = true,
        envs,
    } = data
    const hasMachine =
        session.vmId && (session.sandboxStatus === 'RUNNING' || session.sandboxStatus === 'PAUSED')
    if (!hasMachine || !session.vmId) {
        throw new AppError('This session has no machine. Send a message to start one.', 409)
    }
    // connecting to a paused machine wakes it: a list the web reads on its own must not
    if (!allowPaused && session.sandboxStatus !== 'RUNNING') {
        throw new AppError('The computer is paused. Resume it to see this.', 409)
    }
    return executeSandboxCommand({
        sandboxId: session.vmId,
        sessionId: session.id,
        command,
        timeoutMs,
        ...(envs ? { envs } : {}),
    })
}

/** one call to the command model, paid from december credits */
const runCommandPrompt = async (data: RunCommandPrompt): Promise<string> => {
    const { userId, system, prompt, kind, maxOutputChars = 8000 } = data

    const hasBalance = await usageService.hasMinimumBalance({ userId, minBalanceInCents: 1 })
    if (!hasBalance) {
        throw new AppError('Add December credits to use this command.', 402)
    }

    const { provider, model } = cliDispatcher.resolveServerProvider(COMMAND_MODEL)
    let text = ''
    let inputTokens = 0
    let outputTokens = 0
    let cacheWriteTokens = 0
    let cacheReadTokens = 0
    const stream = provider.stream([{ role: 'user', content: prompt }], undefined, system, {
        model,
        thinkingLevel: 'low',
    })
    for await (const chunk of stream) {
        if (chunk.type === 'text') {
            text += chunk.text
            if (text.length > maxOutputChars) break
        } else if (chunk.type === 'usage') {
            ;({ inputTokens, outputTokens, cacheWriteTokens, cacheReadTokens } =
                readUsageTokens(chunk))
        }
    }
    if (!inputTokens && !outputTokens) {
        inputTokens = estimateTokens(system + prompt)
        outputTokens = estimateTokens(text)
    }

    await usageService
        .recordDailyUsage({
            userId,
            model: COMMAND_MODEL,
            inputTokens,
            outputTokens,
            cacheWriteTokens,
            cacheReadTokens,
            kind,
        })
        .catch((error: unknown) => console.error('[SessionCommand] usage record failed', error))

    return text.trim()
}

/** /context: how much of the model's context the session uses now */
const getContext = async (data: SessionRef): Promise<ContextUsage> => {
    const session = await loadSession(data)
    const messages = await sessionCommandRepository.findContextMessages(
        session.id,
        session.contextStartSequence
    )
    const config = (session.settings?.config ?? {}) as Record<string, unknown>
    const model = typeof config.model === 'string' ? config.model : null
    const provider = typeof config.provider === 'string' ? config.provider : null
    // the same window the chat and the agent use (resolveContextWindow), so the insights
    // dialog and /context agree with the chat ruler
    const limitTokens =
        (model && provider ? getModelDetails(provider, model)?.contextWindow : undefined) ??
        (model ? resolveContextWindow({ model, provider: provider ?? undefined }) : undefined) ??
        null

    const conversationTokens = messages.reduce(
        (sum, message) => sum + estimateTokens(messageText(message)),
        0
    )
    const usedTokens = messages.length > 0 ? conversationTokens + AGENT_OVERHEAD_TOKENS : 0

    return {
        usedTokens,
        limitTokens,
        percent: limitTokens ? Math.min(100, Math.round((usedTokens / limitTokens) * 100)) : null,
        messages: messages.length,
        model,
        modelLabel: model ? (findMetadataModelName(model) ?? null) : null,
    }
}

/** /compact: a summary replaces the conversation in the agent's context */
const compactSession = async (data: CompactSession) => {
    const { userId, sessionId, focus } = data
    const session = await loadSession({ userId, sessionId })
    await assertIdle(session)

    const messages = await sessionCommandRepository.findContextMessages(
        session.id,
        session.contextStartSequence
    )
    if (messages.length === 0) {
        throw new AppError('There is nothing to compact yet.', 400)
    }

    const summary = await runCommandPrompt({
        userId,
        system: COMPACT_SYSTEM_PROMPT,
        prompt: `${focus ? `Keep this in focus: ${focus}\n\n` : ''}Session transcript:\n${buildTranscript(messages)}`,
        kind: 'session-compact',
    })
    if (!summary) throw new AppError('The summary came back empty. Try again.', 502)

    const message = await sessionCommandRepository.saveCompactSummary(
        session.id,
        `Summary of the conversation so far:\n\n${summary}`
    )
    await clearListCache(userId)
    return { summary, sequence: message.sequence, context: await getContext({ userId, sessionId }) }
}

/** /clear: the agent starts the next message with an empty conversation */
const clearSession = async (data: SessionRef) => {
    const session = await loadSession(data)
    await assertIdle(session)
    const last = await sessionCommandRepository.findLastSequence(session.id)
    const updated = await sessionCommandRepository.setContextStart(session.id, last + 1)
    return { contextStartSequence: updated.contextStartSequence }
}

/** /fork: a new session with this conversation, on the branch this session pushed */
const forkSession = async (data: SessionRef) => {
    const { userId } = data
    const source = await loadSession(data)

    // `branch` stays the base (the pull request and the diff go into it). the fork starts
    // from the task branch the parent pushed, else from where the parent started
    const gitRef = toForkStartRef({
        pushedBranch: readPushedBranch(source.settings?.config),
        prBranch: source.prBranch,
        gitRef: source.gitRef,
    })

    const session = await sessionCommandRepository.forkSession(
        {
            userId,
            title: `${source.title || 'Session'} (fork)`.slice(0, 100),
            // the fork keeps its "(fork)" title: the worker does not name it again
            titleSource: source.titleSource === 'MANUAL' ? 'MANUAL' : 'AUTO',
            type: source.type,
            vmStatus: 'STOPPED',
            projectId: source.projectId,
            repoUrl: source.repoUrl,
            githubRepoUrl: source.githubRepoUrl,
            githubRepoOwner: source.githubRepoOwner,
            githubRepoName: source.githubRepoName,
            gitProvider: source.gitProvider,
            branch: source.branch,
            gitRef,
            tags: source.tags,
            contextStartSequence: source.contextStartSequence,
        },
        source.id,
        (source.settings?.config ?? null) as any
    )
    await clearListCache(userId)
    return { session }
}

/** /rewind: the prompts that can be rewound to, newest first */
const listTurns = async (data: SessionRef) => {
    const session = await loadSession(data)
    const turns = await sessionCommandRepository.findUserTurns(
        session.id,
        session.contextStartSequence
    )
    return {
        turns: turns.map((turn) => ({
            sequence: turn.sequence,
            prompt: turn.content.slice(0, 300),
            createdAt: turn.createdAt,
        })),
    }
}

/**
 * /rewind: removes the prompt and everything after it, and puts the files back to how
 * they were before that prompt. Returns the prompt, so the client can put it back in
 * the box.
 */
const rewindSession = async (data: RewindSession) => {
    const { userId, sessionId, sequence } = data
    const session = await loadSession({ userId, sessionId })
    await assertIdle(session)

    const message = await sessionCommandRepository.findMessage(session.id, sequence)
    if (!message || message.role !== 'USER' || sequence < session.contextStartSequence) {
        throw new AppError('That message cannot be rewound to.', 400)
    }

    let filesRestored = false
    let filesNote: string | null = null
    try {
        const result = await runInSandbox({
            session,
            command: buildRestoreCommand(sequence),
            timeoutMs: 120_000,
        })
        filesRestored = result.stdout.includes('RESTORED')
        if (!filesRestored)
            filesNote = 'No file snapshot for that message. Only the chat went back.'
    } catch (error) {
        filesNote =
            error instanceof AppError
                ? 'The session machine is gone. Only the chat went back.'
                : 'The files could not be restored. Only the chat went back.'
        if (!(error instanceof AppError)) {
            console.error('[SessionCommand] file restore failed', error)
        }
    }

    await sessionCommandRepository.deleteMessagesFrom(session.id, sequence)
    await clearListCache(userId)
    return { prompt: message.content, filesRestored, filesNote }
}

/** /btw: an answer from the conversation, not saved in it */
const askSideQuestion = async (data: AskSideQuestion) => {
    const { userId, sessionId, question } = data
    const session = await loadSession({ userId, sessionId })
    const messages = await sessionCommandRepository.findContextMessages(
        session.id,
        session.contextStartSequence
    )
    const answer = await runCommandPrompt({
        userId,
        system: SIDE_QUESTION_SYSTEM_PROMPT,
        prompt: `Question: ${question}\n\nSession transcript:\n${buildTranscript(messages) || '(empty)'}`,
        kind: 'session-btw',
        maxOutputChars: 4000,
    })
    return { answer }
}

/** /rename with no title: a title written from the conversation */
const generateTitle = async (data: SessionRef) => {
    const { userId, sessionId } = data
    const session = await loadSession(data)
    const messages = await sessionCommandRepository.findContextMessages(session.id, 0)
    const transcript = buildTranscript(messages.slice(0, 12), 6000)
    if (!transcript) throw new AppError('There is nothing to name yet.', 400)

    const title = cleanTitle(
        await runCommandPrompt({
            userId,
            system: TITLE_SYSTEM_PROMPT,
            prompt: `Conversation:\n${transcript}\n\nTitle:`,
            kind: 'session-title',
            maxOutputChars: 400,
        })
    )
    if (!title) throw new AppError('No title came back. Try again.', 502)

    const updated = await sessionService.renameSession({ userId, sessionId, title })
    return { title: updated.title }
}

/** /codesearch: fixed text in the files of the session machine */
const searchCode = async (data: SearchSessionCode) => {
    const { query } = data
    const session = await loadSession(data)
    const result = await runInSandbox({ session, command: buildCodeSearchCommand(query) })
    return { matches: parseCodeSearchOutput(result.stdout) }
}

/** /tasks and the Processes tab: what runs on the session machine, with its ports */
const listTasks = async (data: SessionRef) => {
    const session = await loadSession(data)
    const result = await runInSandbox({ session, command: TASKS_COMMAND, allowPaused: false })
    return {
        tasks: parseTasksOutput(result.stdout),
        listening: parseOpenPorts(result.stdout),
    }
}

/**
 * A process of the current list the user may touch (W9): 404 when it is not running, 403
 * when it is one of December's own (the screen, the browser, recordings, the hands daemon).
 */
const findUserTask = async (data: FindUserTask) => {
    const { session, pid } = data
    const listed = await runInSandbox({ session, command: TASKS_COMMAND, allowPaused: false })
    const task = parseTasksOutput(listed.stdout).find((item) => item.pid === pid)
    if (!task) throw new AppError('That process is not running.', 404)
    if (isDecemberProcess(task.command)) {
        throw new AppError(
            'That process is part of December. You cannot stop it or read its log.',
            403
        )
    }
    return task
}

/**
 * The Stop button of the Processes tab. Only a process of the current list can be
 * stopped: never one of the machine itself or of December.
 */
const stopTask = async (data: StopSessionTask) => {
    const { pid } = data
    const session = await loadSession(data)
    await findUserTask({ session, pid })
    await runInSandbox({
        session,
        command: buildStopTaskCommand(pid),
        timeoutMs: 15_000,
        allowPaused: false,
    })
    return { stopped: true }
}

/**
 * The live log of a process in the Terminal (TM3-B), read only: the file its output goes
 * to, from the bytes the web has. A paused machine is not woken.
 */
const readTaskLog = async (data: ReadSessionTaskLog) => {
    const { pid, offset } = data
    const session = await loadSession(data)
    // W9: only a running process of the list, and not one of December's
    await findUserTask({ session, pid })
    const result = await runInSandbox({
        session,
        command: buildTaskLogCommand(pid, offset),
        timeoutMs: 15_000,
        allowPaused: false,
    })
    return parseTaskLogOutput(result.stdout)
}

/** the Files tab and the Editor: the files of the session machine and its git branch */
const listFiles = async (data: SessionRef): Promise<SessionFileList> => {
    const session = await loadSession(data)
    const result = await runInSandbox({
        session,
        command: FILES_COMMAND,
        timeoutMs: 30_000,
        allowPaused: false,
    })
    return parseFilesOutput(result.stdout)
}

/** a 400 for a pattern JS can not read or globs that are not valid (FL5) */
const assertMatchOptions = async (data: FileMatchOptions) => {
    const { regex, include, exclude } = data
    if (regex && !buildMatchRegExp(data)) {
        throw new AppError('The pattern is not valid', 400)
    }
    if (!areGlobsValid(include) || !areGlobsValid(exclude)) {
        throw new AppError('A file pattern is not valid', 400)
    }
}

/**
 * the Editor's Search view: fixed text or a regex, whole words, case and include/exclude
 * globs in the files of the session machine, at most FILE_SEARCH_LIMIT lines (FL5). a
 * paused machine is not woken
 */
const searchFiles = async (data: SearchSessionFiles) => {
    const { query, caseSensitive, regex, word, include, exclude } = data
    const options = { query, caseSensitive, regex, word, include, exclude }
    await assertMatchOptions(options)
    const session = await loadSession(data)
    const result = await runInSandbox({
        session,
        command: buildFileSearchCommand(options),
        envs: buildFileSearchEnvs(options),
        timeoutMs: 30_000,
        allowPaused: false,
    })
    if (isNoNodeOutput(result.stdout)) {
        throw new AppError('Search needs Node.js on the computer.', 422)
    }
    return parseFileSearchOutput({ ...options, stdout: result.stdout })
}

/**
 * Replace all of the Search view (FL5): every match in every matching file of the session
 * machine, at most REPLACE_FILE_LIMIT files, files over 1 MB left as they are. The web
 * asks the user first. a paused machine is not woken
 */
const replaceInFiles = async (data: ReplaceSessionFiles): Promise<ReplaceResult> => {
    const { query, replacement, caseSensitive, regex, word, include, exclude } = data
    const options = { query, caseSensitive, regex, word, include, exclude }
    await assertMatchOptions(options)
    const { source, flags } = toMatchRegExp(options)
    // a pattern that matches no text at all would put the replacement between every letter
    if (new RegExp(source, flags.replace('g', '')).test('')) {
        throw new AppError('The pattern matches empty text', 400)
    }
    const session = await loadSession(data)
    const result = await runInSandbox({
        session,
        command: buildReplaceCommand(options),
        envs: buildReplaceEnvs({ ...options, replacement }),
        timeoutMs: 60_000,
        allowPaused: false,
    })
    const parsed = parseReplaceOutput(result.stdout)
    if (parsed === 'noNode') {
        throw new AppError('Replace needs Node.js on the computer.', 422)
    }
    if (!parsed) {
        console.warn('[SessionCommand] replace gave no answer', result.stderr.slice(0, 500))
        throw new AppError('Could not replace in the files on the session machine.', 502)
    }
    return parsed
}

/** the key that keeps one check at a time per session (LS2) */
const checkLockKey = (data: SessionRef) => `session_check:${data.sessionId}`

/**
 * the Problems panel (LS2): runs the project's own typecheck and lint in the session
 * machine and reads their problems. One check at a time per session; a paused machine is
 * not woken
 */
const runCheck = async (data: SessionRef): Promise<CheckResult> => {
    const session = await loadSession(data)
    const startedAt = Date.now()
    const lockKey = checkLockKey(data)
    if (!(await claimOnce(lockKey, CHECK_TOTAL_SECONDS + 60))) {
        throw new AppError('A check is already running', 409)
    }
    try {
        const nonce = randomUUID().replace(/-/g, '')
        const result = await runInSandbox({
            session,
            command: CHECK_SCRIPT,
            envs: { NONCE: nonce },
            timeoutMs: (CHECK_TOTAL_SECONDS + 20) * 1000,
            allowPaused: false,
        })
        const sections = parseCheckSections({ stdout: result.stdout, nonce })
        const raw = sections.flatMap(parseCheckProblems)
        const refs = collectCheckFiles(raw)

        let found = new Map<number, string>()
        if (refs.length > 0 && session.vmId) {
            const listPath = `/tmp/december-check-${randomUUID()}`
            await writeSandboxFile({
                sandboxId: session.vmId,
                path: listPath,
                content: toCheckFileList(refs),
            })
            const resolved = await runInSandbox({
                session,
                command: RESOLVE_CHECK_FILES_SCRIPT,
                envs: { ROOT: '/workspace', LIST: listPath },
                timeoutMs: 30_000,
                allowPaused: false,
            })
            found = parseResolvedCheckFiles(resolved.stdout)
        }

        const { problems, truncated } = toCheckProblems({ problems: raw, refs, found })
        return {
            problems,
            ran: sections.map((section) => section.label),
            truncated,
            durationMs: Date.now() - startedAt,
        }
    } finally {
        await takeFlag(lockKey)
    }
}

/** /usage in a session: tokens and cost of this session */
const getUsage = async (data: SessionRef) => {
    const session = await loadSession(data)
    const rows = await sessionCommandRepository.sumSessionUsage(session.id)
    const byModel = rows.map((row) => ({
        model: row.model,
        // the name from the model list December ships ("Claude Sonnet 5.5"), null if unknown
        modelLabel: findMetadataModelName(row.model) ?? null,
        billingSource: row.billingSource,
        requests: row._count._all,
        inputTokens: row._sum.inputTokens ?? 0,
        outputTokens: row._sum.outputTokens ?? 0,
        totalTokens: row._sum.totalTokens ?? 0,
        // a key the user pays for directly costs nothing in credits
        costInCents: row.billingSource === 'OWN_KEY' ? 0 : (row._sum.costInCents ?? 0),
    }))
    return {
        inputTokens: byModel.reduce((sum, row) => sum + row.inputTokens, 0),
        outputTokens: byModel.reduce((sum, row) => sum + row.outputTokens, 0),
        totalTokens: byModel.reduce((sum, row) => sum + row.totalTokens, 0),
        costInCents: Math.round(byModel.reduce((sum, row) => sum + row.costInCents, 0) * 100) / 100,
        byModel,
    }
}

/** /check: one answer for what a cloud session needs */
const getCheck = async (data: GetCheck) => {
    const { userId, sessionId } = data
    const user = await sessionCommandRepository.findCheckUser(userId)
    if (!user) throw new AppError('user not found', 404)

    const session = sessionId ? await loadSession({ userId, sessionId }) : null
    const gitlab = user.gitConnections.find((connection) => connection.provider === 'GITLAB')

    return {
        github: {
            connected: user.githubConnected || user.githubInstallations.length > 0,
            appInstalled: user.githubAppInstall || user.githubInstallations.length > 0,
            accounts: user.githubInstallations
                .map((installation) => installation.accountLogin)
                .filter((login): login is string => Boolean(login)),
        },
        gitlab: { connected: Boolean(gitlab), username: gitlab?.username ?? null },
        credits: {
            balanceInCents: Math.round(user.creditBalance * 100) / 100,
            enoughToStart: user.creditBalance >= env.MIN_SESSION_START_BALANCE_IN_CENTS,
        },
        keys: user.providerCredentials.map((key) => ({
            provider: key.provider,
            keyHint: key.keyHint,
        })),
        machine: session
            ? { vmStatus: session.vmStatus, sandboxStatus: session.sandboxStatus ?? null }
            : null,
        // the saved mcp servers, with what the last run found when it connected to each
        mcpServers: user.mcpServers.map((server) => ({
            name: server.name,
            enabled: server.enabled,
            status: server.status,
            lastError: server.lastError,
            toolCount: server.tools.length,
            checkedAt: server.checkedAt,
        })),
    }
}

/** /review <link>: a new session that checks out the pull request and reviews it */
const startReview = async (data: StartReview) => {
    const { userId, url } = data
    const parsed = parsePullRequestUrl(url)
    if (!parsed) {
        throw new AppError('Paste a GitHub pull request or GitLab merge request link.', 400)
    }
    const prompt = buildReviewPrompt(parsed)
    const session = await sessionService.createSession({
        userId,
        title: `Review ${parsed.repoPath}#${parsed.number}`.slice(0, 100),
        type: 'WEB',
        prompt,
        repoUrl: parsed.repoUrl,
        // a review changes nothing, so it never opens a pull request
        openPullRequest: false,
        planFirst: false,
    })
    return { session, prompt }
}

export const sessionCommandService = {
    getContext,
    compactSession,
    clearSession,
    forkSession,
    listTurns,
    rewindSession,
    askSideQuestion,
    generateTitle,
    searchCode,
    listTasks,
    stopTask,
    readTaskLog,
    listFiles,
    searchFiles,
    replaceInFiles,
    runCheck,
    getUsage,
    getCheck,
    startReview,
}
