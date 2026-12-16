import path from 'node:path'

import { PlatformAdapter } from '@december/agent'
import { PARKED_QUESTION_RESULT } from '@december/shared'

import { artifactSharedEvent, saveScreenshotArtifact } from './artifacts'
import { ATTACHMENTS_ROOT } from './attachments'
import {
    BROWSER_DAEMON_PATH,
    BROWSER_DAEMON_SCRIPT,
    BROWSER_RUNNER_PATH,
    BROWSER_RUNNER_SCRIPT,
} from './browser-runner-script'
import { browserStepLabel, recordBrowserStep } from './browser-steps'
import { subscribeWhenReady } from './redis-subscriber'
import { connectedSandbox, executeCommand } from './runtime'
import { SandboxNotConnectedError } from './sandbox-connection'
import { maskSecretValues, secretEnvsOf } from './sandbox-secrets'
import { anySignal, SandboxTasks } from './sandbox-tasks'
import { WORKSPACE_ROOT } from './sandbox-workspace'
import { readScreenNow } from './screen-sleep'
import { shellQuote } from './shell-quote'

import type { ArtifactStore } from './artifacts'
import type {
    BrowserActionInput,
    BrowserActionResult,
    BrowserNavigateResult,
    BrowserOperations,
    LocationItem,
    LspOperations,
    OutlineItem,
} from '@december/shared'

/**
 * How long ask_question waits inside the run for the answer (ST6-B). The idle sweeper
 * pauses a sandbox with no agent step for 10 minutes, so the run does not wait longer: the
 * question parks, the run ends, and the answer starts the next run.
 */
export const QUESTION_WAIT_MS = 5 * 60 * 1000

/** the result of ask_question in a run with no way to reach the user (tests, scripts) */
export const NO_ONE_TO_ASK_RESULT =
    'Error: nobody can answer questions in this run. Do not guess an answer for the user: go on with what does not need it, and say in your reply what is still open.'

/** the result of ask_question when the run was stopped while it waited */
export const STOPPED_BEFORE_ANSWER_RESULT = 'The run was stopped before the user answered.'

/** the runner's `screenPoint` (screen pixels of the element it acted on), or null */
export const screenPointOfResult = (result: unknown): { x: number; y: number } | null => {
    const point = (result as { screenPoint?: { x?: unknown; y?: unknown } } | null)?.screenPoint
    const x = Number(point?.x)
    const y = Number(point?.y)
    if (!point || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null
    return { x: Math.round(x), y: Math.round(y) }
}

const extractWordAtPosition = (lineContent: string, column: number): string | null => {
    if (!lineContent || column < 1) return null
    const colIdx = column - 1
    const isWordChar = (c: string) => /[a-zA-Z0-9_$]/.test(c)

    let start = colIdx
    if (start >= lineContent.length) start = lineContent.length - 1
    if (!isWordChar(lineContent[start])) {
        if (start > 0 && isWordChar(lineContent[start - 1])) {
            start--
        } else {
            return null
        }
    }

    while (start > 0 && isWordChar(lineContent[start - 1])) {
        start--
    }

    let end = colIdx
    while (end < lineContent.length && isWordChar(lineContent[end])) {
        end++
    }

    const word = lineContent.slice(start, end).trim()
    return word || null
}

/** why a file step of the sandbox failed, in one line: "does not exist", "is a directory" */
const fileErrorText = (error: unknown): string => {
    const message = (error as Error)?.message || String(error)
    const name = (error as Error)?.name
    if (name === 'NotFoundError' && !/not exist|no such file|not found/i.test(message)) {
        return `No such file or directory (${message})`
    }
    return message
}

const SANDBOX_FILE_USER = 'user'

/** a path as the agent writes it, always inside /workspace: `..` never leaves it */
export const resolveWorkspacePath = (rawPath: string): string => {
    const trimmed = rawPath.trim()
    if (!trimmed || trimmed === '.' || trimmed === './') return WORKSPACE_ROOT
    let rel: string
    if (trimmed === WORKSPACE_ROOT || trimmed.startsWith(`${WORKSPACE_ROOT}/`)) {
        rel = trimmed.slice(WORKSPACE_ROOT.length)
    } else {
        const stripped = trimmed.replace(/^\/+/, '')
        rel = stripped.startsWith('workspace/') ? stripped.slice('workspace'.length) : stripped
    }
    const normalized = path.posix.normalize(`/${rel}`).slice(1)
    return normalized ? `${WORKSPACE_ROOT}/${normalized}` : WORKSPACE_ROOT
}

/** the same for a step that only reads: the files the user attached are outside /workspace */
export const resolveReadablePath = (rawPath: string): string => {
    const trimmed = rawPath.trim()
    if (trimmed.startsWith('/')) {
        const normalized = path.posix.normalize(trimmed)
        if (normalized === ATTACHMENTS_ROOT || normalized.startsWith(`${ATTACHMENTS_ROOT}/`)) {
            return normalized
        }
    }
    return resolveWorkspacePath(rawPath)
}

export interface RemotePlatformAdapterOptions {
    handsDaemonPath?: string
    sessionId?: string
    redisClient?: any
    /** how long a question waits in the run before it parks; QUESTION_WAIT_MS by default */
    timeoutMs?: number
    // called once the question is published, e.g. to put it in the user's inbox
    onQuestion?: (questions: Array<{ question: string }>) => Promise<unknown>
    // called once the wait ends with an answer or a stop, e.g. to clear the "needs answer"
    // mark. A parked question keeps the mark until the user answers
    onQuestionSettled?: () => Promise<unknown>
    // the stop signal of the run (#637): kills the command in flight, ends a wait for an answer
    signal?: AbortSignal
    // where kept screenshots are saved; tests pass their own
    artifactStore?: ArtifactStore
    // starts the screen before the first browser step, so the kept browser opens headed on it
    ensureScreen?: () => Promise<unknown>
    // the id of the sandbox the run uses now: a live screen of another sandbox is not its own
    currentSandboxId?: () => string | null | undefined
    // the secrets of the run (name: value): a typed value shows as $NAME in a step's result
    secretEnvs?: Record<string, string>
    // where the sandbox keeps its background tasks; tests pass a folder of their own
    tasksDir?: string
}

export class RemotePlatformAdapter implements PlatformAdapter {
    private modifiedFiles: Record<string, string> = {}
    private activeOpIds = new Set<string>()
    /** ends the wait of the question being asked now as parked; null with no wait */
    private parkWaitingQuestion: (() => Promise<void>) | null = null
    /** the id of the question this run parked (ST6-B): the run ends after this turn */
    private parkedQuestionId: string | null = null

    /** the background tasks of the sandbox (K1); their truth is in the sandbox */
    private tasks: SandboxTasks

    constructor(
        private vmId: string,
        private options?: RemotePlatformAdapterOptions
    ) {
        this.tasks = new SandboxTasks({
            getSandbox: () => connectedSandbox(this.vmId, this.options?.sessionId),
            // the values the sandbox got for this run, as every other command gets them
            getEnvs: (sandbox) => secretEnvsOf(sandbox) ?? this.options?.secretEnvs,
            dir: this.options?.tasksDir,
            defaultCwd: '/workspace',
        })
    }

    /** the question this run parked, or null: the run ends, and the answer starts the next */
    getParkedQuestionId(): string | null {
        return this.parkedQuestionId
    }

    /**
     * The worker shuts down (ST5-B): a question that waits for its answer parks now, so the
     * run ends by itself and the answer starts a run on another worker. False with no wait
     */
    async parkQuestionNow(): Promise<boolean> {
        if (!this.parkWaitingQuestion) return false
        await this.parkWaitingQuestion()
        return true
    }

    /**
     * The files API of the run's sandbox (K6). A sandbox that is not connected throws
     * "the sandbox is not connected" (K4): a file step never reports a made-up result.
     */
    private async sandboxFiles(): Promise<{
        read: (path: string, opts?: { user?: string }) => Promise<unknown>
        write: (path: string, content: string, opts?: { user?: string }) => Promise<unknown>
    }> {
        const sandbox = await connectedSandbox(this.vmId, this.options?.sessionId)
        const files = sandbox?.files
        if (!files || typeof files.read !== 'function' || typeof files.write !== 'function') {
            throw new SandboxNotConnectedError(this.vmId, 'it has no files API')
        }
        return files
    }

    getModifiedFiles(): Record<string, string> {
        return { ...this.modifiedFiles }
    }

    clearModifiedFiles(): void {
        this.modifiedFiles = {}
    }

    getActiveOpIds(): string[] {
        return Array.from(this.activeOpIds)
    }

    async detach(opId: string): Promise<boolean> {
        this.activeOpIds.delete(opId)
        console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' detaching from opId '${opId}'`)
        return true
    }

    async detachAll(): Promise<string[]> {
        const detached = Array.from(this.activeOpIds)
        this.activeOpIds.clear()
        console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' detached all active ops:`, detached)
        return detached
    }

    async getOpStatus(opId: string): Promise<{
        status: 'done' | 'running' | 'terminated' | 'unknown'
        exitCode?: number
        output?: string
    }> {
        const statusCmd = `node /tmp/hands-daemon.mjs status ${shellQuote(opId)}`
        let statusOutput = ''
        try {
            const exitCode = await executeCommand(this.vmId, statusCmd, (chunk) => {
                statusOutput += chunk
            })
            if (exitCode === 0 && statusOutput.trim()) {
                const parsed = JSON.parse(statusOutput.trim())
                if (parsed.status === 'done') {
                    const readCmd = `node /tmp/hands-daemon.mjs read ${shellQuote(opId)} 0`
                    let logOutput = ''
                    await executeCommand(this.vmId, readCmd, (chunk) => {
                        logOutput += chunk
                    })
                    try {
                        const readParsed = JSON.parse(logOutput.trim())
                        return {
                            status: 'done',
                            exitCode: parsed.exitCode,
                            output: readParsed.data,
                        }
                    } catch {
                        // Intentionally swallowed: fallback to empty output
                        return { status: 'done', exitCode: parsed.exitCode, output: '' }
                    }
                }
                return parsed
            }
        } catch {
            // Intentionally swallowed: fallback to local in-memory status
        }

        const isRunning = this.activeOpIds.has(opId)
        return { status: isRunning ? 'running' : 'unknown' }
    }

    bash = {
        exec: async (
            command: string,
            cwdOrOnData?: string | ((chunk: string) => void),
            options?: any
        ): Promise<{ exitCode: number | null; output: string; taskId?: string; opId?: string }> => {
            const onData = typeof cwdOrOnData === 'function' ? cwdOrOnData : options?.onData

            // K1: a command of the bash tool (it sends its wait, or asks for the background)
            // runs as a task of the sandbox. It can outlive the wait, the turn and the run
            if (
                options &&
                (typeof options.waitMsBeforeAsync === 'number' || options.runInBackground === true)
            ) {
                console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' running: ${command}`)
                return this.tasks.exec(command, {
                    cwd: typeof cwdOrOnData === 'string' && cwdOrOnData ? cwdOrOnData : undefined,
                    waitMsBeforeAsync: options.waitMsBeforeAsync,
                    runInBackground: options.runInBackground === true,
                    // the stop of the run, or of this tool call: both end a foreground command
                    signal: anySignal(options.signal, this.options?.signal),
                    onData,
                })
            }

            // every other caller (the adapter's own steps, the computer and share tools)
            // waits for the end of its command and gets a number
            const opId =
                options?.opId ||
                options?.taskId ||
                `op_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`

            this.activeOpIds.add(opId)
            console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' executing op '${opId}': ${command}`)

            let output = ''
            try {
                const exitCode = await executeCommand(
                    this.vmId,
                    command,
                    (chunk) => {
                        output += chunk
                        if (onData) onData(chunk)
                    },
                    this.options?.signal,
                    { sessionId: this.options?.sessionId, envs: this.options?.secretEnvs }
                )
                return { exitCode, output, taskId: opId, opId }
            } finally {
                this.activeOpIds.delete(opId)
            }
        },
        listTasks: () => this.tasks.list(),
        getTaskStatus: (taskId: string) => this.tasks.status(taskId),
        readTaskOutput: (taskId: string, filter?: string) => this.tasks.readOutput(taskId, filter),
        killTask: async (taskId: string) => {
            console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' stopping task: ${taskId}`)
            return this.tasks.kill(taskId)
        },
    }

    /**
     * The notes about background tasks that ended, for the model's next turn (K1). `force`
     * at the start of a run: a task may have ended while no run was there to hear it.
     */
    takeTaskNotifications(options: { force?: boolean } = {}): Promise<string[]> {
        return this.tasks.takeNotifications(options)
    }

    fs = {
        readFile: async (filepath: string) => {
            const targetPath = resolveReadablePath(filepath)
            console.log(`[AGENT REMOTE TOOL] VM '${this.vmId}' reading file: ${targetPath}`)
            // K6: the files API of the sandbox, one call, no shell and no size limit of a
            // command line. A sandbox that is not connected throws its own error (K4)
            const files = await this.sandboxFiles()
            try {
                const content = await files.read(targetPath, { user: SANDBOX_FILE_USER })
                return typeof content === 'string' ? content : String(content ?? '')
            } catch (error) {
                throw new Error(`Failed to read file ${targetPath}: ${fileErrorText(error)}`)
            }
        },
        writeFile: async (filepath: string, content: string) => {
            const targetPath = resolveWorkspacePath(filepath)
            console.log(
                `[AGENT REMOTE TOOL] VM '${this.vmId}' writing file: ${targetPath} (${content.length} bytes)`
            )
            // K6: one call of the files API. It makes the parent folders, and the text goes
            // as the body of a request, so its size and its characters do not matter
            const files = await this.sandboxFiles()
            try {
                await files.write(targetPath, content, { user: SANDBOX_FILE_USER })
            } catch (error) {
                throw new Error(`Failed to write file ${targetPath}: ${fileErrorText(error)}`)
            }

            const relPath = targetPath.startsWith(`${WORKSPACE_ROOT}/`)
                ? targetPath.slice(WORKSPACE_ROOT.length + 1)
                : targetPath.replace(/^\/+/, '')
            this.modifiedFiles[relPath] = content
        },
        readdir: async (dirPath: string) => {
            const targetPath = resolveReadablePath(dirPath)
            const { exitCode, output } = await this.bash.exec(`ls -1p ${shellQuote(targetPath)}`)
            if (exitCode !== 0) throw new Error(`Failed to read dir ${targetPath}: ${output}`)
            return output
                .split('\n')
                .filter(Boolean)
                .map((line) => {
                    const isDir = line.endsWith('/')
                    return `[${isDir ? 'DIR ' : 'FILE'}] ${line.replace(/\/$/, '')}`
                })
        },
        mkdir: async (dirPath: string, options?: { recursive?: boolean }) => {
            const targetPath = resolveWorkspacePath(dirPath)
            const flag = options?.recursive ? '-p ' : ''
            const { exitCode, output } = await this.bash.exec(
                `mkdir ${flag}${shellQuote(targetPath)}`
            )
            if (exitCode !== 0) throw new Error(`Failed to mkdir ${targetPath}: ${output}`)
        },
        exists: async (filepath: string) => {
            const targetPath = resolveReadablePath(filepath)
            const { exitCode } = await this.bash.exec(`test -e ${shellQuote(targetPath)}`)
            return exitCode === 0
        },
    }

    search = {
        find: async (dirPath: string, query: string) => {
            const targetDir = resolveReadablePath(dirPath)
            const { output } = await this.bash.exec(
                `find ${shellQuote(targetDir)} -name ${shellQuote(query)}`
            )
            return output
        },
        grep: async (dirPath: string, query: string) => {
            const targetDir = resolveReadablePath(dirPath)
            const { output } = await this.bash.exec(
                `grep -rnI ${shellQuote(query)} ${shellQuote(targetDir)}`
            )
            return output
        },
    }

    env = {
        cwd: () => '/workspace',
        get: (key: string) => undefined,
    }

    ui = {
        askQuestion: async (
            questions: Array<{ question: string; options: string[]; is_multi_select?: boolean }>,
            askOptions?: { questionId?: string }
        ): Promise<string> => {
            const sessionId = this.options?.sessionId
            const redis = this.options?.redisClient

            // ST6-B: an answer is never picked for the user. With no way to reach them, the
            // agent hears that nobody can answer
            if (!sessionId || !redis) {
                return NO_ONE_TO_ASK_RESULT
            }

            // the id of the ask_question call: the chat card of the call answers with it
            const questionId =
                askOptions?.questionId ||
                `qid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
            const promptPayload = JSON.stringify({
                type: 'AskQuestionPrompt',
                sessionId,
                questionId,
                questions,
                createdAt: Date.now(),
            })
            const pendingKey = `session_pending_question:${sessionId}`
            const answerChannel = `session_question_answer:${sessionId}`

            // Cache pending question state in Redis (10 min TTL)
            if (typeof redis.set === 'function') {
                await redis.set(pendingKey, promptPayload, 'EX', 600).catch(() => {
                    // Intentionally swallowed: Redis set fallback
                })
            }

            // Publish prompt event over session_events channel
            if (typeof redis.publish === 'function') {
                await redis.publish(`session_events:${sessionId}`, promptPayload).catch(() => {
                    // Intentionally swallowed: Redis publish fallback
                })
            }

            if (this.options?.onQuestion) {
                await this.options.onQuestion(questions).catch((err: unknown) => {
                    console.error('[RemotePlatformAdapter] question notice failed:', err)
                })
            }

            // Await the answer. With none in QUESTION_WAIT_MS, or when the worker shuts down,
            // the question parks (ST6-B): see PARKED_QUESTION_RESULT
            return new Promise<string>((resolve) => {
                const sub = typeof redis.duplicate === 'function' ? redis.duplicate() : null
                const waitMs = this.options?.timeoutMs || QUESTION_WAIT_MS
                let settled = false
                let timer: ReturnType<typeof setTimeout> | undefined

                const finish = async (parked: boolean, result: string) => {
                    if (settled) return
                    settled = true
                    clearTimeout(timer)
                    if (this.parkWaitingQuestion === park) this.parkWaitingQuestion = null
                    if (parked) this.parkedQuestionId = questionId
                    if (sub) {
                        try {
                            if (typeof sub.unsubscribe === 'function') {
                                await sub.unsubscribe(answerChannel)
                            }
                            if (typeof sub.quit === 'function') await sub.quit()
                        } catch {
                            // Intentionally swallowed: Redis cleanup fallback
                        }
                    }
                    if (typeof redis.del === 'function') {
                        await redis.del(pendingKey).catch(() => {
                            // Intentionally swallowed: Redis del fallback
                        })
                    }
                    // parked: the "needs answer" mark of the session stays until the user answers
                    if (!parked && this.options?.onQuestionSettled) {
                        await this.options.onQuestionSettled().catch((err: unknown) => {
                            console.error('[RemotePlatformAdapter] question settle failed:', err)
                        })
                    }
                    resolve(result)
                }

                // the run ends after this turn, and the answer starts the next run
                const park = () => finish(true, PARKED_QUESTION_RESULT)
                this.parkWaitingQuestion = park
                timer = setTimeout(() => void park(), waitMs)

                if (!sub) {
                    // no connection that can hear the answer: wait for it in the next run
                    void park()
                    return
                }

                // a stop of the run (#637) ends the wait, so it cannot settle inside a later run
                const stopSignal = this.options?.signal
                const onStop = () => finish(false, STOPPED_BEFORE_ANSWER_RESULT)
                if (stopSignal?.aborted) void onStop()
                else stopSignal?.addEventListener('abort', onStop, { once: true })

                if (typeof sub.on === 'function') {
                    sub.on('message', async (channel: string, message: string) => {
                        if (channel !== answerChannel || settled) return
                        try {
                            const parsed =
                                typeof message === 'string' ? JSON.parse(message) : message
                            // an answer to another card is not this one
                            if (parsed.questionId && parsed.questionId !== questionId) return
                            const answer = parsed.answer
                            const text = Array.isArray(answer)
                                ? answer.join(', ')
                                : typeof answer === 'string'
                                  ? answer
                                  : ''
                            // an empty answer is no answer: the wait goes on
                            if (!text.trim()) return
                            await finish(false, text)
                        } catch {
                            // Intentionally swallowed: Parse error ignored, waiting for valid answer
                        }
                    })
                }

                if (typeof sub.subscribe === 'function' && typeof sub.on === 'function') {
                    // the duplicate is not connected yet and has no offline queue: a
                    // subscribe sent now is refused, and the answer never arrives
                    subscribeWhenReady({
                        client: sub,
                        subscribe: () => sub.subscribe(answerChannel),
                        label: 'RemotePlatformAdapter',
                    })
                }
            })
        },
        requestPermission: async () => {
            return { block: false }
        },
    }

    private browserRunnerInstalled = false
    // a screen that could not start in this run is not tried again: the browser runs headless
    private screenStartFailed = false

    /**
     * Starts the screen before a browser step when it is off (CU2-B). `onScreen`: the
     * screen is live, so the runner starts the kept browser on it.
     */
    private async browserScreen(): Promise<{ onScreen: boolean }> {
        const sessionId = this.options?.sessionId
        // before each step: a live screen costs one Redis read; a screen that went to sleep
        // (DT10-A) or was stopped starts again, so steps never go headless after a sleep
        let onScreen = false
        if (!this.screenStartFailed && this.options?.ensureScreen) {
            const screen = await readScreenNow({
                redis: sessionId ? this.options?.redisClient : null,
                sessionId: sessionId ?? '',
                sandboxId: this.options?.currentSandboxId?.(),
            })
            onScreen = screen.live
            if (!screen.live) {
                onScreen = await this.options.ensureScreen().then(
                    () => true,
                    (error: unknown) => {
                        // the browser still runs, headless, when the screen cannot start
                        this.screenStartFailed = true
                        console.warn('[RemotePlatformAdapter] screen start failed:', error)
                        return false
                    }
                )
            }
        }
        return { onScreen }
    }

    /**
     * One browser step. On a live screen the runner has DISPLAY=:0, so a kept browser it
     * starts opens headed on the screen at once (no headless start, then a switch).
     */
    private runBrowserStep(payload: string, onScreen: boolean) {
        const display = onScreen ? 'DISPLAY=:0 ' : ''
        return this.bash.exec(`${display}node ${BROWSER_RUNNER_PATH} ${shellQuote(payload)}`)
    }

    private async ensureBrowserRunner(): Promise<void> {
        if (this.browserRunnerInstalled) return
        try {
            // the runner starts the daemon (one kept browser per sandbox) on its first step
            for (const [path, script] of [
                [BROWSER_DAEMON_PATH, BROWSER_DAEMON_SCRIPT],
                [BROWSER_RUNNER_PATH, BROWSER_RUNNER_SCRIPT],
            ] as const) {
                const base64Script = Buffer.from(script).toString('base64')
                await this.bash.exec(
                    `echo ${shellQuote(base64Script)} | base64 -d > ${path} && chmod +x ${path}`
                )
            }
            this.browserRunnerInstalled = true
        } catch {
            // Intentionally swallowed: Browser runner deployment fallback
        }
    }

    private parseBrowserResult(output: string): any {
        const marker = 'DECEMBER_BROWSER_RESULT:'
        const idx = output.indexOf(marker)
        if (idx !== -1) {
            const jsonPart = output.substring(idx + marker.length).trim()
            try {
                return JSON.parse(jsonPart)
            } catch {
                // Intentionally swallowed: JSON parse error handled
            }
        }
        return null
    }

    private async publishBrowserViewportUpdate(
        result: any,
        fallbackUrl?: string,
        selector?: string,
        toolCallId?: string
    ): Promise<void> {
        const sessionId = this.options?.sessionId
        const redis = this.options?.redisClient
        if (!sessionId || !redis) return

        const action = result.action || 'navigate'
        const url = result.url || fallbackUrl || 'http://localhost:3000'
        const label = browserStepLabel({
            action,
            url,
            selector,
            targetLabel: result.targetLabel,
        })
        // where the element was on the screen (a headed Chromium on the screen), for the
        // December pointer of the Computer tab; headless steps have none
        const point = screenPointOfResult(result)
        // the step strip of the Computer tab: the step, kept with its picture for the session
        const step = await recordBrowserStep({
            redis,
            sessionId,
            step: {
                action,
                label,
                url,
                title: result.title || '',
                at: Date.now(),
                toolCallId: toolCallId ?? null,
                ...(point ?? {}),
            },
            screenshot: result.screenshotBase64 || undefined,
        })

        const viewportEvent = {
            type: 'BrowserViewportUpdate',
            sessionId,
            stepId: step?.id ?? null,
            toolCallId: toolCallId ?? null,
            hasPicture: Boolean(step?.hasPicture),
            ...(point ?? {}),
            label,
            url,
            title: result.title || '',
            action,
            screenshot: result.screenshotBase64 || '',
            screenshotPath: result.screenshotPath || '',
            consoleErrors: result.consoleErrors || [],
            networkErrors: result.networkErrors || [],
            timestamp: Date.now(),
        }

        const serialized = JSON.stringify(viewportEvent)

        if (typeof redis.set === 'function') {
            await redis
                .set(`session_desktop_viewport:${sessionId}`, serialized, 'EX', 3600)
                .catch(() => {
                    // Intentionally swallowed: Redis set fallback
                })
        }

        if (typeof redis.publish === 'function') {
            await redis.publish(`session_events:${sessionId}`, serialized).catch(() => {
                // Intentionally swallowed: Redis publish fallback
            })
        }

        // a screenshot the agent took on purpose is kept in the Artifacts tab. the pictures
        // of navigate, click and type are not. this never fails the browser step
        if (action === 'screenshot' && result.screenshotBase64) {
            await saveScreenshotArtifact({
                sessionId,
                screenshotBase64: String(result.screenshotBase64),
                url: result.url || fallbackUrl || null,
                title: result.title || null,
                store: this.options?.artifactStore,
                publish: async (artifact) => {
                    if (typeof redis.publish !== 'function') return
                    await redis.publish(
                        `session_events:${sessionId}`,
                        JSON.stringify(artifactSharedEvent(sessionId, artifact))
                    )
                },
            })
        }
    }

    browser: BrowserOperations = {
        navigate: async (url: string): Promise<BrowserNavigateResult> => {
            const { onScreen } = await this.browserScreen()
            await this.ensureBrowserRunner()
            const payload = JSON.stringify({ action: 'navigate', url })
            const { output } = await this.runBrowserStep(payload, onScreen)

            const parsed = this.parseBrowserResult(output)
            const result = parsed || {
                success: true,
                action: 'navigate',
                url,
                text: output,
                consoleErrors: [],
                networkErrors: [],
            }

            await this.publishBrowserViewportUpdate(result, url)

            return {
                text: result.text || result.output || '',
                consoleErrors: result.consoleErrors || [],
                networkErrors: result.networkErrors || [],
                error: result.error,
            }
        },
        action: async (params: BrowserActionInput): Promise<BrowserActionResult> => {
            const { onScreen } = await this.browserScreen()
            await this.ensureBrowserRunner()
            const { toolCallId, ...runnerParams } = params
            const payload = JSON.stringify(runnerParams)
            const { output } = await this.runBrowserStep(payload, onScreen)

            const parsed = this.parseBrowserResult(output)
            const result = parsed || {
                success: true,
                action: params.action,
                output: output || `Browser action "${params.action}" completed successfully.`,
                consoleErrors: [],
                networkErrors: [],
            }

            if (
                result.screenshotBase64 ||
                params.action === 'screenshot' ||
                params.action === 'navigate' ||
                params.action === 'click' ||
                params.action === 'type'
            ) {
                await this.publishBrowserViewportUpdate(
                    result,
                    params.url,
                    params.selector,
                    toolCallId
                )
            }

            // a secret's value the agent typed as it is goes back as its $NAME (SG1-B)
            const secretEnvs = this.options?.secretEnvs
            const mask = (value: unknown) =>
                typeof value === 'string' ? maskSecretValues(value, secretEnvs) : value
            return {
                success: result.success ?? true,
                action: params.action,
                output: mask(result.output) as string | undefined,
                text: result.text,
                screenshotPath: result.screenshotPath,
                screenshotBase64: result.screenshotBase64,
                consoleErrors: result.consoleErrors,
                networkErrors: result.networkErrors,
                error: mask(result.error) as string | undefined,
            }
        },
        close: async (): Promise<void> => {
            await this.bash.exec('pkill -f "december-browser-runner" || true').catch(() => {
                // Intentionally swallowed: Browser cleanup fallback
            })
        },
    }

    // K2: no `diagnostics` here and no `lsp.getDiagnostics`. The cloud has no language
    // server, and the old check ran `npx tsc --noEmit` over the whole project after every
    // edit and write. Without them the edit tools skip the check, and code_intelligence
    // says that diagnostics are not supported: the agent runs the project's own check.
    lsp: LspOperations = {
        getDefinition: async (
            filePath: string,
            line: number,
            column: number
        ): Promise<LocationItem[] | LocationItem | null> => {
            try {
                const targetPath = resolveWorkspacePath(filePath)
                let word: string | null = null
                try {
                    const content = await this.fs.readFile(targetPath)
                    const lines = content.split('\n')
                    if (lines[line - 1] !== undefined) {
                        word = extractWordAtPosition(lines[line - 1]!, column)
                    }
                } catch {
                    // Intentionally swallowed: File read fallback
                }

                if (!word) return null

                // Search for definitions across /workspace with regex character and shell escaping
                const safeWordRegex = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                const defPattern = `(export\\s+)?(default\\s+)?(async\\s+)?(function|class|interface|type|const|let|var)\\s+${safeWordRegex}\\b|${safeWordRegex}\\s*[:=]\\s*(function|\\([^)]*\\)\\s*=>)|${safeWordRegex}\\s*\\([^)]*\\)\\s*\\{`
                const queryCmd = `grep -rnI --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.december -E ${shellQuote(defPattern)} /workspace || true`
                const { output } = await this.bash.exec(queryCmd)
                const matches: LocationItem[] = []

                if (output.trim()) {
                    const lines = output.split('\n').filter(Boolean)
                    for (const l of lines) {
                        const parts = l.split(':')
                        if (parts.length >= 3) {
                            const file = parts[0]!.replace('/workspace/', '')
                            const lineNum = parseInt(parts[1]!, 10)
                            const preview = parts.slice(2).join(':').trim()
                            if (!isNaN(lineNum)) {
                                matches.push({
                                    filePath: file,
                                    line: lineNum,
                                    column: 1,
                                    preview,
                                })
                            }
                        }
                    }
                }

                if (matches.length > 0) {
                    return matches
                }

                // Fallback to broader identifier search with escaped pattern
                const fallbackPattern = `\\b${safeWordRegex}\\b`
                const fallbackCmd = `grep -rnI --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.december -E ${shellQuote(fallbackPattern)} /workspace || true`
                const fallbackRes = await this.bash.exec(fallbackCmd)
                if (fallbackRes.output.trim()) {
                    const fbLines = fallbackRes.output.split('\n').filter(Boolean)
                    for (const l of fbLines) {
                        if (/^\s*import\b/.test(l)) continue
                        const parts = l.split(':')
                        if (parts.length >= 3) {
                            const file = parts[0]!.replace('/workspace/', '')
                            const lineNum = parseInt(parts[1]!, 10)
                            const preview = parts.slice(2).join(':').trim()
                            if (!isNaN(lineNum)) {
                                return [
                                    {
                                        filePath: file,
                                        line: lineNum,
                                        column: 1,
                                        preview,
                                    },
                                ]
                            }
                        }
                    }
                }

                return null
            } catch {
                // Intentionally swallowed: Definition lookup fallback
                return null
            }
        },

        getReferences: async (
            filePath: string,
            line: number,
            column: number
        ): Promise<LocationItem[]> => {
            try {
                const targetPath = resolveWorkspacePath(filePath)
                let word: string | null = null
                try {
                    const content = await this.fs.readFile(targetPath)
                    const lines = content.split('\n')
                    if (lines[line - 1] !== undefined) {
                        word = extractWordAtPosition(lines[line - 1]!, column)
                    }
                } catch {
                    // Intentionally swallowed: File read fallback
                }

                if (!word) return []

                const safeWordRegex = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                const refPattern = `\\b${safeWordRegex}\\b`
                const queryCmd = `grep -rnI --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.december -E ${shellQuote(refPattern)} /workspace || true`
                const { output } = await this.bash.exec(queryCmd)
                const refs: LocationItem[] = []

                if (output.trim()) {
                    const lines = output.split('\n').filter(Boolean)
                    for (const l of lines) {
                        const parts = l.split(':')
                        if (parts.length >= 3) {
                            const file = parts[0]!.replace('/workspace/', '')
                            const lineNum = parseInt(parts[1]!, 10)
                            const preview = parts.slice(2).join(':').trim()
                            const colIdx = preview.indexOf(word)
                            const col = colIdx !== -1 ? colIdx + 1 : 1
                            if (!isNaN(lineNum)) {
                                refs.push({
                                    filePath: file,
                                    line: lineNum,
                                    column: col,
                                    preview,
                                })
                            }
                        }
                        if (refs.length >= 50) break
                    }
                }

                return refs
            } catch {
                // Intentionally swallowed: References lookup fallback
                return []
            }
        },

        getOutline: async (filePath: string): Promise<OutlineItem[]> => {
            try {
                const targetPath = resolveWorkspacePath(filePath)
                const content = await this.fs.readFile(targetPath)
                const lines = content.split('\n')
                const symbols: OutlineItem[] = []

                for (let i = 0; i < lines.length; i++) {
                    const lineText = lines[i]!
                    const lineNum = i + 1

                    // Match Class
                    const classMatch = lineText.match(
                        /(?:export\s+)?(?:default\s+)?class\s+([A-Za-z0-9_$]+)/
                    )
                    if (classMatch) {
                        symbols.push({
                            name: classMatch[1]!,
                            kind: 'class',
                            line: lineNum,
                            column: classMatch.index ? classMatch.index + 1 : 1,
                        })
                        continue
                    }

                    // Match Interface
                    const ifaceMatch = lineText.match(/(?:export\s+)?interface\s+([A-Za-z0-9_$]+)/)
                    if (ifaceMatch) {
                        symbols.push({
                            name: ifaceMatch[1]!,
                            kind: 'interface',
                            line: lineNum,
                            column: ifaceMatch.index ? ifaceMatch.index + 1 : 1,
                        })
                        continue
                    }

                    // Match Type
                    const typeMatch = lineText.match(/(?:export\s+)?type\s+([A-Za-z0-9_$]+)\s*=/)
                    if (typeMatch) {
                        symbols.push({
                            name: typeMatch[1]!,
                            kind: 'type',
                            line: lineNum,
                            column: typeMatch.index ? typeMatch.index + 1 : 1,
                        })
                        continue
                    }

                    // Match Function
                    const funcMatch = lineText.match(
                        /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/
                    )
                    if (funcMatch) {
                        symbols.push({
                            name: funcMatch[1]!,
                            kind: 'function',
                            line: lineNum,
                            column: funcMatch.index ? funcMatch.index + 1 : 1,
                        })
                        continue
                    }

                    // Match Variable / Arrow Function
                    const varMatch = lineText.match(
                        /(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/
                    )
                    if (varMatch) {
                        symbols.push({
                            name: varMatch[1]!,
                            kind: 'variable',
                            line: lineNum,
                            column: varMatch.index ? varMatch.index + 1 : 1,
                        })
                    }
                }

                return symbols
            } catch {
                // Intentionally swallowed: Outline extraction fallback
                return []
            }
        },

        shutdown: async (): Promise<void> => {},
    }
}
