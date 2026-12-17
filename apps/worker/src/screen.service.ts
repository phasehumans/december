import { randomBytes, randomInt } from 'node:crypto'

import {
    isScreenTimeZone,
    MACHINE_PAUSING_TTL_SECONDS,
    machinePausingKey,
    parseScreenSizeLine,
    parseScreenSizeState,
    parseScreenState,
    SCREEN_ERROR_TTL_SECONDS,
    SCREEN_MACHINE_TTL_SECONDS,
    SCREEN_SIGNAL_CHANNEL,
    SCREEN_START_ERROR_TEXT,
    SCREEN_STATE_TTL_SECONDS,
    SCREEN_STEP_MARKER,
    SCREEN_STEPS,
    SCREEN_TOKEN_PATH,
    SCREEN_VNC_PASS_PATH,
    SCREEN_WS_PORT,
    screenKeys,
} from '@december/shared'
import Redis from 'ioredis'

import {
    BROWSER_DAEMON_PATH,
    BROWSER_DAEMON_SCRIPT,
    BROWSER_RUNNER_PATH,
    BROWSER_RUNNER_SCRIPT,
} from './browser-runner-script'
import { waitUntilReady } from './redis-subscriber'
import { ScreenLook } from './screen-look'
import {
    hasMachineFacts,
    MACHINE_PROBE_COMMAND,
    NO_MACHINE_PROBE,
    parseMachineProbe,
} from './screen-machine'
import { screenSleep } from './screen-sleep'
import { releaseOwner, WORKER_ID } from './session-owner'
import { shellQuote } from './shell-quote'

import type { MachineProbe } from './screen-machine'
import type { OwnerRedis } from './session-owner'
import type {
    ScreenMachineFacts,
    ScreenMachineState,
    ScreenStartErrorKind,
    ScreenStartErrorState,
    ScreenState,
    ScreenStep,
} from '@december/shared'

/**
 * The real screen of a session's sandbox (CU1-B, CU2-B). The december-dev template has
 * `december-screen` (Xvfb :0 1024x768, Xfce, x11vnc on 127.0.0.1:5900 with a password,
 * websockify on 0.0.0.0:6080). The screen starts on Start screen (the `screen_start`
 * sandbox_control job) or before the agent's first computer or browser step
 * (`ensureScreen`), and stops with the sandbox pause.
 *
 * Redis (keys in @december/shared screen.ts): the state the server checks for tickets and
 * the websocket proxy, the VNC password the ticket hands to the owner's browser.
 */

/** the template's screen command */
export const SCREEN_COMMAND = '/usr/local/bin/december-screen'
const START_TIMEOUT_MS = 90_000
const SHORT_TIMEOUT_MS = 15_000
/** a screen checked this recently is not checked again before each step */
const VERIFY_CACHE_MS = 30_000
const LOCK_TTL_SECONDS = 120
const WAIT_FOR_OTHER_MS = 60_000
const WAIT_POLL_MS = 500
const PASSWORD_LENGTH = 8
// no 0/O, 1/l/I: VNC auth uses the first 8 characters
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
const ERROR_TAIL = 300

/** the part of an ioredis client this service uses (tests pass a map) */
export interface ScreenRedis {
    status?: string
    get: (key: string) => Promise<string | null>
    mget: (...keys: string[]) => Promise<Array<string | null>>
    set: (...args: any[]) => Promise<unknown>
    del: (...keys: string[]) => Promise<unknown>
    expire: (key: string, seconds: number) => Promise<unknown>
    publish: (channel: string, message: string) => Promise<unknown>
    eval?: (...args: any[]) => Promise<unknown>
    once?: (event: any, handler: () => void) => unknown
    off?: (event: any, handler: () => void) => unknown
    connect?: () => Promise<unknown>
}

/** a sandbox handle: the E2B Sandbox, or a test double */
export interface ScreenSandbox {
    sandboxId?: string
    trafficAccessToken?: string
    getHost?: (port: number) => string
    commands: {
        run: (command: string, options?: Record<string, unknown>) => Promise<any>
    }
    /** the look refresh (LG2-B) sends its archive with it */
    files?: {
        write: (
            path: string,
            data: ArrayBuffer,
            options?: Record<string, unknown>
        ) => Promise<unknown>
    }
}

export interface ScreenCommandResult {
    exitCode: number
    stdout: string
    stderr: string
}

let redisClient: Redis | null = null
let redisOverride: ScreenRedis | null = null
const inflight = new Map<string, Promise<ScreenStartResult>>()
/** the sessions whose computer this worker pauses now (with the Redis mark for the others) */
const pausingSessions = new Set<string>()
/** how often this worker forgot each screen: a start that sees it change was stopped */
const forgetCounts = new Map<string, number>()
const verifiedAt = new Map<string, number>()
let sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface ScreenStartResult {
    status: 'live'
}

const getRedis = (): ScreenRedis => {
    if (redisOverride) return redisOverride
    if (!redisClient) {
        redisClient = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
        })
        redisClient.on('error', () => {
            // Intentionally swallowed: the connection retries by itself
        })
    }
    return redisClient as unknown as ScreenRedis
}

/** the redis client, once it takes commands; throws when Redis is offline */
const readyRedis = async (): Promise<ScreenRedis> => {
    const redis = getRedis()
    if (redis.once && redis.off && !(await waitUntilReady(redis as any))) {
        throw new Error('Redis is offline')
    }
    return redis
}

/** an agent event for the session's open tabs */
const emit = async (sessionId: string, event: Record<string, unknown>): Promise<void> => {
    try {
        const redis = await readyRedis()
        // every screen event names its session: a tab of another session drops it (Q1)
        await redis.publish(`session_events:${sessionId}`, JSON.stringify({ sessionId, ...event }))
    } catch (error) {
        // the tab reads GET /screen when it opens; a lost event is not fatal
        console.warn('[Screen] could not send an event:', (error as Error)?.message || error)
    }
}

const emitStatus = (
    sessionId: string,
    status: 'off' | 'starting' | 'live',
    step?: ScreenStep
): Promise<void> => emit(sessionId, { type: 'ScreenStatus', status, ...(step ? { step } : {}) })

/** a start that failed, with the kind the tab words it by */
export class ScreenStartError extends Error {
    kind: ScreenStartErrorKind
    constructor(kind: ScreenStartErrorKind, message: string) {
        super(message)
        this.name = 'ScreenStartError'
        this.kind = kind
    }
}

/**
 * A failed start reaches the tab: `ScreenStatus off` with the words, and `screen_error:<id>`
 * for 10 min so GET /screen says it to a tab opened later
 */
const reportStartError = async (data: {
    sessionId: string
    sandboxId: string
    error: unknown
}): Promise<void> => {
    const { sessionId, sandboxId, error } = data
    const kind: ScreenStartErrorKind = error instanceof ScreenStartError ? error.kind : 'failed'
    const text = SCREEN_START_ERROR_TEXT[kind]
    const saved: ScreenStartErrorState = { kind, error: text, sandboxId, at: Date.now() }
    try {
        const redis = await readyRedis()
        await redis.set(
            screenKeys.error(sessionId),
            JSON.stringify(saved),
            'EX',
            SCREEN_ERROR_TTL_SECONDS
        )
    } catch (redisError) {
        console.warn(
            '[Screen] could not save the start error:',
            (redisError as Error)?.message || redisError
        )
    }
    await emit(sessionId, { type: 'ScreenStatus', status: 'off', error: text, errorKind: kind })
}

/** a fresh VNC password: 8 characters (VNC auth reads no more) */
export const generateVncPassword = (): string => {
    let password = ''
    for (let i = 0; i < PASSWORD_LENGTH; i++) {
        password += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]
    }
    return password
}

/**
 * A fresh websockify token: 32 url-safe characters (192 bits). websockify opens the VNC
 * only for `/websockify?token=<token>`; only the server's proxy knows it.
 */
export const generateScreenToken = (): string => randomBytes(24).toString('base64url')

/**
 * Reads the step lines of `december-screen start` (DECEMBER_SCREEN_STEP:<step>). Returns
 * the part of the last line that has not ended yet.
 */
export const readScreenSteps = (data: {
    buffer: string
    chunk: string
    onStep: (step: ScreenStep) => void
}): string => {
    const { buffer, chunk, onStep } = data
    const lines = (buffer + chunk).split('\n')
    const rest = lines.pop() ?? ''
    for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith(SCREEN_STEP_MARKER)) continue
        const step = trimmed.slice(SCREEN_STEP_MARKER.length).trim() as ScreenStep
        if (SCREEN_STEPS.includes(step)) onStep(step)
    }
    return rest.length > 4096 ? '' : rest
}

/**
 * Runs `december-screen <args>` in the sandbox. A non-zero exit is a result, not an error
 * (E2B throws CommandExitError for it); a time out or a lost sandbox still throws.
 */
export const runScreenCommand = async (data: {
    sandbox: ScreenSandbox
    args: string
    timeoutMs?: number
    onStdout?: (chunk: string) => void
    envs?: Record<string, string>
}): Promise<ScreenCommandResult> => {
    const { sandbox, args, timeoutMs = SHORT_TIMEOUT_MS, onStdout, envs } = data
    try {
        const result = await sandbox.commands.run(`${SCREEN_COMMAND} ${args}`, {
            timeoutMs,
            ...(envs ? { envs } : {}),
            ...(onStdout
                ? {
                      onStdout: (chunk: unknown) =>
                          onStdout(typeof chunk === 'string' ? chunk : String(chunk)),
                  }
                : {}),
        })
        return {
            exitCode: typeof result?.exitCode === 'number' ? result.exitCode : 0,
            stdout: String(result?.stdout ?? ''),
            stderr: String(result?.stderr ?? ''),
        }
    } catch (error: any) {
        if (typeof error?.exitCode === 'number') {
            return {
                exitCode: error.exitCode,
                stdout: String(error.stdout ?? ''),
                stderr: String(error.stderr ?? error.message ?? ''),
            }
        }
        throw error
    }
}

const tail = (text: string) => text.trim().slice(-ERROR_TAIL)

const SIZE_LINE = 'DECEMBER_SCREEN_SIZE:'

/**
 * SZ1-C: the screen starts at its saved size (the tab's shape, or the user's pick), so a
 * wake or a resume keeps it. `december-screen start` reads it from the env; an older one
 * ignores it and starts at 1024x768.
 */
const savedSizeEnv = async (sessionId: string): Promise<Record<string, string> | undefined> => {
    try {
        const saved = parseScreenSizeState(
            await (await readyRedis()).get(screenKeys.size(sessionId))
        )
        if (!saved) return undefined
        return {
            DECEMBER_SCREEN_SIZE: `${saved.width}x${saved.height}`,
            DECEMBER_SCREEN_SIZE_SOURCE: saved.source,
        }
    } catch (error) {
        console.warn('[Screen] could not read the screen size:', (error as Error)?.message)
        return undefined
    }
}

/**
 * The size the screen started at (its `DECEMBER_SCREEN_SIZE:<W>x<H>` line; none from an
 * older template: 1024x768), saved with who set it and told to the tabs (ScreenSize).
 */
const saveStartedSize = async (data: {
    sessionId: string
    stdout: string
    envs?: Record<string, string>
}) => {
    const { sessionId, stdout, envs } = data
    const line = stdout
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(SIZE_LINE))
    const started = parseScreenSizeLine(line?.slice(SIZE_LINE.length)) ?? {
        width: 1024,
        height: 768,
    }
    const asked = parseScreenSizeLine(envs?.DECEMBER_SCREEN_SIZE)
    const kept = asked && asked.width === started.width && asked.height === started.height
    const source = kept && envs?.DECEMBER_SCREEN_SIZE_SOURCE === 'user' ? 'user' : 'tab'
    try {
        const redis = await readyRedis()
        await redis.set(
            screenKeys.size(sessionId),
            JSON.stringify({ ...started, source, at: Date.now() }),
            'EX',
            SCREEN_STATE_TTL_SECONDS
        )
    } catch (error) {
        console.warn('[Screen] could not save the screen size:', (error as Error)?.message)
    }
    await emit(sessionId, { type: 'ScreenSize', sessionId, ...started, source })
}

/**
 * LB1-E + LG2-B: what the computer says of itself before its screen starts, in one command:
 * the system's name, CPUs and memory, and the look number on its disk. Never throws: a
 * computer that does not answer gives no facts (they stay null) and gets no look refresh.
 */
const probeMachine = async (data: {
    sessionId: string
    sandbox: ScreenSandbox
}): Promise<MachineProbe> => {
    const { sessionId, sandbox } = data
    try {
        const result = await sandbox.commands.run(MACHINE_PROBE_COMMAND, {
            timeoutMs: SHORT_TIMEOUT_MS,
        })
        return parseMachineProbe(String(result?.stdout ?? ''))
    } catch (error) {
        console.warn(
            `[Screen] could not read the machine of ${sessionId}:`,
            (error as Error)?.message || error
        )
        return NO_MACHINE_PROBE
    }
}

/**
 * LB1-E: the facts of this sandbox for GET /screen (`screen_machine:<id>`, kept when the
 * screen stops) and a ScreenMachine event for the open tabs. Nothing read: nothing is
 * saved, so the facts of an earlier start stay. Never throws.
 */
const saveMachineFacts = async (data: {
    sessionId: string
    sandboxId: string
    facts: ScreenMachineFacts
}): Promise<void> => {
    const { sessionId, sandboxId, facts } = data
    if (!hasMachineFacts(facts)) return
    const saved: ScreenMachineState = { sandboxId, ...facts, at: Date.now() }
    try {
        const redis = await readyRedis()
        await redis.set(
            screenKeys.machine(sessionId),
            JSON.stringify(saved),
            'EX',
            SCREEN_MACHINE_TTL_SECONDS
        )
    } catch (error) {
        console.warn('[Screen] could not save the machine facts:', (error as Error)?.message)
        return
    }
    await emit(sessionId, { type: 'ScreenMachine', ...facts })
}

/** the browser daemon and runner, so `december-open chromium` starts the same browser */
const writeBrowserScripts = async (sandbox: ScreenSandbox) => {
    for (const [path, script] of [
        [BROWSER_DAEMON_PATH, BROWSER_DAEMON_SCRIPT],
        [BROWSER_RUNNER_PATH, BROWSER_RUNNER_SCRIPT],
    ] as const) {
        const base64Script = Buffer.from(script).toString('base64')
        await sandbox.commands.run(
            `echo ${shellQuote(base64Script)} | base64 -d > ${path} && chmod +x ${path}`,
            { timeoutMs: SHORT_TIMEOUT_MS }
        )
    }
}

/** one secret file, readable by the user only (dir 700, umask 077, chmod 600, no newline) */
const secretFileCommand = (path: string, value: string) => {
    const dir = path.slice(0, path.lastIndexOf('/'))
    return (
        `mkdir -p ${shellQuote(dir)} && chmod 700 ${shellQuote(dir)} && ` +
        `(umask 077 && printf %s ${shellQuote(value)} > ${shellQuote(path)}) && ` +
        `chmod 600 ${shellQuote(path)}`
    )
}

/**
 * The secrets `december-screen start` reads: the VNC password (Xvnc) and the websockify
 * token (TokenFile plugin), in one command
 */
const writeSecretFiles = async (sandbox: ScreenSandbox, password: string, token: string) => {
    await sandbox.commands.run(
        `${secretFileCommand(SCREEN_VNC_PASS_PATH, password)} && ${secretFileCommand(SCREEN_TOKEN_PATH, token)}`,
        { timeoutMs: SHORT_TIMEOUT_MS }
    )
}

const writeState = async (sessionId: string, state: ScreenState) => {
    const redis = await readyRedis()
    await redis.set(
        screenKeys.state(sessionId),
        JSON.stringify(state),
        'EX',
        SCREEN_STATE_TTL_SECONDS
    )
}

const readState = async (sessionId: string) => {
    const redis = await readyRedis()
    const [state, password] = await redis.mget(
        screenKeys.state(sessionId),
        screenKeys.vncPass(sessionId)
    )
    return { state: parseScreenState(state), password }
}

/** the zone given, else the one of the last Start screen, else none (UTC) */
const pickTimeZone = async (sessionId: string, tz?: string): Promise<string | null> => {
    if (isScreenTimeZone(tz)) return tz
    try {
        const saved = await (await readyRedis()).get(screenKeys.timeZone(sessionId))
        return isScreenTimeZone(saved) ? saved : null
    } catch {
        // Intentionally swallowed: the clock shows UTC
        return null
    }
}

const hostOf = (sandbox: ScreenSandbox): string | undefined => {
    if (typeof sandbox.getHost !== 'function') return undefined
    try {
        return sandbox.getHost(SCREEN_WS_PORT)
    } catch (error) {
        console.warn('[Screen] no host for the screen port:', (error as Error)?.message)
        return undefined
    }
}

/**
 * Forgets a session's screen: the state and the password. Open sockets close (the proxies get the signal), the tab shows the screen off. Run when the
 * sandbox pauses or stops, or a start failed.
 */
const forgetScreen = async (data: {
    sessionId: string
    /** pause: the tab shows the computer paused at once, not Start screen (E #3) */
    reason?: 'pause'
}): Promise<void> => {
    const { sessionId, reason } = data
    forgetCounts.set(sessionId, (forgetCounts.get(sessionId) ?? 0) + 1)
    verifiedAt.delete(sessionId)
    screenSleep.forget(sessionId)
    let redis: ScreenRedis
    try {
        redis = await readyRedis()
    } catch (error) {
        console.warn('[Screen] could not forget the screen:', (error as Error)?.message)
        return
    }
    try {
        const state = await redis.get(screenKeys.state(sessionId))
        await redis.del(
            screenKeys.state(sessionId),
            screenKeys.vncPass(sessionId),
            screenKeys.wsToken(sessionId),
            // an old sleep must not win over this stop (Q9)
            screenKeys.sleeping(sessionId)
        )
        await redis.publish(SCREEN_SIGNAL_CHANNEL, JSON.stringify({ sessionId, closed: true }))
        if (state) {
            await emit(sessionId, {
                type: 'ScreenStatus',
                status: 'off',
                ...(reason ? { reason } : {}),
            })
        }
    } catch (error) {
        console.warn('[Screen] could not forget the screen:', (error as Error)?.message)
    }
}

/**
 * Stops the screen in the sandbox (before a pause: CU2-B), then forgets it. Never throws:
 * a pause must not fail on the screen.
 */
const stopScreen = async (data: {
    sessionId: string
    sandbox?: ScreenSandbox | null
    reason?: 'pause'
}) => {
    const { sessionId, sandbox, reason } = data
    let hadScreen = false
    try {
        hadScreen = Boolean((await readState(sessionId)).state)
    } catch (error) {
        // without Redis no screen was started (ensureScreen needs it): nothing to stop
        console.warn('[Screen] could not read the screen state:', (error as Error)?.message)
    }
    if (!hadScreen) return
    // forgotten first: the sockets close as off (4001), so the server's proxy does not read
    // the stop as a crash and queue a screen check against the pausing sandbox (Q4)
    await forgetScreen({ sessionId, reason })
    if (sandbox?.commands && typeof sandbox.commands.run === 'function') {
        await runScreenCommand({ sandbox, args: 'stop', timeoutMs: SHORT_TIMEOUT_MS }).catch(
            (error: unknown) => {
                // the next start restarts a screen that still runs, with a new password
                console.warn('[Screen] could not stop the screen:', (error as Error)?.message)
            }
        )
    }
}

/**
 * The pause of this session's computer begins (E #1): a screen start from now on is
 * skipped, and a start that fails meanwhile is not a start error. Set before the screen
 * stops, removed by clearPausing when the pause is over. Never throws.
 */
const markPausing = async (data: { sessionId: string }): Promise<void> => {
    const { sessionId } = data
    pausingSessions.add(sessionId)
    try {
        const redis = await readyRedis()
        await redis.set(machinePausingKey(sessionId), '1', 'EX', MACHINE_PAUSING_TTL_SECONDS)
    } catch (error) {
        // this worker still knows; the mark of another worker runs out in 2 min
        console.warn('[Screen] could not mark the pause:', (error as Error)?.message)
    }
}

/** the pause is over (paused, or it failed). Never throws */
const clearPausing = async (data: { sessionId: string }): Promise<void> => {
    const { sessionId } = data
    pausingSessions.delete(sessionId)
    try {
        await (await readyRedis()).del(machinePausingKey(sessionId))
    } catch (error) {
        // the mark runs out by itself in 2 min
        console.warn('[Screen] could not clear the pause:', (error as Error)?.message)
    }
}

/** a worker pauses this session's computer now */
const isPausing = async (sessionId: string): Promise<boolean> => {
    if (pausingSessions.has(sessionId)) return true
    try {
        return Boolean(await (await readyRedis()).get(machinePausingKey(sessionId)))
    } catch (error) {
        console.warn('[Screen] could not read the pause:', (error as Error)?.message)
        return false
    }
}

/**
 * The computer woke or started again (E #2): a start error of before (one that ran into
 * the pause) no longer applies, so the tab starts the screen by itself. Never throws.
 */
const clearStartError = async (data: { sessionId: string }): Promise<void> => {
    const { sessionId } = data
    pausingSessions.delete(sessionId)
    try {
        await (await readyRedis()).del(screenKeys.error(sessionId), machinePausingKey(sessionId))
    } catch (error) {
        // the old error runs out in 10 min; GET /screen also skips one older than the wake
        console.warn('[Screen] could not clear the start error:', (error as Error)?.message)
    }
}

const isLive = (state: ScreenState | null, sandboxId: string) =>
    Boolean(state && state.status === 'live' && state.sandboxId === sandboxId)

/** another worker starts this screen: wait for it */
const waitForOtherStart = async (sessionId: string, sandboxId: string) => {
    const deadline = Date.now() + WAIT_FOR_OTHER_MS
    while (Date.now() < deadline) {
        await sleepFor(WAIT_POLL_MS)
        const { state, password } = await readState(sessionId)
        if (isLive(state, sandboxId) && password) return
        const lock = await (await readyRedis()).get(screenKeys.startLock(sessionId))
        if (!lock) {
            if (isLive(state, sandboxId) && password) return
            throw new Error('the screen did not start')
        }
    }
    throw new Error('the screen took too long to start')
}

/**
 * why a start ended early: the computer pauses now, or a pause or a stop forgot the start
 * (forgetScreen told the tab then); null for a start that failed by itself
 */
const stopReason = async (data: {
    sessionId: string
    /** forgetCounts when the start began */
    forgets: number
}): Promise<'pausing' | 'forgotten' | null> => {
    const { sessionId, forgets } = data
    if (await isPausing(sessionId)) return 'pausing'
    if ((forgetCounts.get(sessionId) ?? 0) !== forgets) return 'forgotten'
    try {
        return (await readState(sessionId)).state ? null : 'forgotten'
    } catch (error) {
        console.warn('[Screen] could not read the screen state:', (error as Error)?.message)
        return null
    }
}

/** the start itself, under the start lock */
const startScreen = async (data: {
    sessionId: string
    sandbox: ScreenSandbox
    sandboxId: string
    tz?: string
}): Promise<ScreenStartResult> => {
    const { sessionId, sandbox, sandboxId, tz } = data
    const redis = await readyRedis()
    const zone = await pickTimeZone(sessionId, tz)
    const forgets = forgetCounts.get(sessionId) ?? 0

    await writeState(sessionId, { status: 'starting', sandboxId, at: Date.now() })
    await emitStatus(sessionId, 'starting')

    try {
        // the machine for the Computer bar, and the look number of the disk (LB1-E, LG2-B)
        const probe = await probeMachine({ sessionId, sandbox })
        await saveMachineFacts({ sessionId, sandboxId, facts: probe.facts })

        await writeBrowserScripts(sandbox).catch((error: unknown) => {
            // the screen starts all the same; Chromium on it waits for the next browser step
            console.warn('[Screen] could not write the browser scripts:', (error as Error)?.message)
        })

        const current = await runScreenCommand({ sandbox, args: 'status' })
        if (current.exitCode === 127 || /not found/i.test(current.stderr)) {
            throw new ScreenStartError(
                'no_screen',
                'this computer has no screen (it needs the december-dev template)'
            )
        }
        // a screen that still runs has a password nobody holds now: start it again
        if (current.stdout.trim() === 'live') {
            await runScreenCommand({ sandbox, args: 'stop' })
        }

        // LG2-B: a computer made before the last change of the look gets the new look files
        // now, while its screen is off (about 1 s, once per change). Never fails the start
        await ScreenLook.refreshLook({
            sessionId,
            sandbox,
            lookRead: probe.lookRead,
            onComputer: probe.look,
        })

        const password = generateVncPassword()
        const token = generateScreenToken()
        await writeSecretFiles(sandbox, password, token)
        await redis.set(screenKeys.vncPass(sessionId), password, 'EX', SCREEN_STATE_TTL_SECONDS)
        // the server's proxy adds it to the websockify url; the browser never gets it
        await redis.set(screenKeys.wsToken(sessionId), token, 'EX', SCREEN_STATE_TTL_SECONDS)

        let buffer = ''
        const sizeEnv = await savedSizeEnv(sessionId)
        const started = await runScreenCommand({
            sandbox,
            args: zone ? `start --tz ${shellQuote(zone)}` : 'start',
            timeoutMs: START_TIMEOUT_MS,
            ...(sizeEnv ? { envs: sizeEnv } : {}),
            onStdout: (chunk) => {
                buffer = readScreenSteps({
                    buffer,
                    chunk,
                    onStep: (step) => {
                        // a forgotten start writes no state again (E #1)
                        if (step === 'ready' || (forgetCounts.get(sessionId) ?? 0) !== forgets) {
                            return
                        }
                        void writeState(sessionId, {
                            status: 'starting',
                            step,
                            sandboxId,
                            at: Date.now(),
                        }).catch(() => {
                            // Intentionally swallowed: the step is only for the start screen
                        })
                        void emitStatus(sessionId, 'starting', step)
                    },
                })
            },
        })
        if (started.exitCode !== 0) {
            throw new Error(
                `the screen did not start: ${tail(started.stderr) || tail(started.stdout) || `exit ${started.exitCode}`}`
            )
        }
        // a pause or a stop forgot this start meanwhile: the screen is not live (E #1)
        if (await stopReason({ sessionId, forgets })) {
            throw new Error('the screen was stopped while it started')
        }

        await writeState(sessionId, {
            status: 'live',
            step: 'ready',
            sandboxId,
            host: hostOf(sandbox),
            ...(sandbox.trafficAccessToken ? { trafficToken: sandbox.trafficAccessToken } : {}),
            at: Date.now(),
        })
        verifiedAt.set(sessionId, Date.now())
        // the screen is awake: an old error or sleep no longer applies (Q9)
        await redis.del(screenKeys.error(sessionId), screenKeys.sleeping(sessionId)).catch(() => {
            // Intentionally swallowed: the old error expires by itself
        })
        await saveStartedSize({ sessionId, stdout: started.stdout, envs: sizeEnv })
        await emitStatus(sessionId, 'live', 'ready')
        // the screen sleeps after 10 min with no agent step and no viewer (DT10-A)
        screenSleep.touch(sessionId)
        return { status: 'live' }
    } catch (error) {
        // E #1: a start that a pause or a stop cut short is no start error. forgetScreen
        // took the state and told the tab; a saved error would stop the start after a wake
        const stopped = await stopReason({ sessionId, forgets })
        await redis
            .del(
                screenKeys.state(sessionId),
                screenKeys.vncPass(sessionId),
                screenKeys.wsToken(sessionId)
            )
            .catch(() => {
                // Intentionally swallowed: the state expires by itself
            })
        if (stopped === 'pausing') {
            await emit(sessionId, { type: 'ScreenStatus', status: 'off', reason: 'pause' })
        } else if (!stopped) {
            await reportStartError({ sessionId, sandboxId, error })
        }
        throw error
    }
}

const ensureScreenOnce = async (
    sessionId: string,
    sandbox: ScreenSandbox,
    tz?: string
): Promise<ScreenStartResult> => {
    const sandboxId = sandbox.sandboxId || sessionId
    const redis = await readyRedis()
    const { state, password } = await readState(sessionId)

    if (isLive(state, sandboxId) && password) {
        if (Date.now() - (verifiedAt.get(sessionId) ?? 0) < VERIFY_CACHE_MS) {
            return { status: 'live' }
        }
        const status = await runScreenCommand({ sandbox, args: 'status' })
        if (status.exitCode === 0 && status.stdout.trim() === 'live') {
            verifiedAt.set(sessionId, Date.now())
            await redis.expire(screenKeys.state(sessionId), SCREEN_STATE_TTL_SECONDS)
            await redis.expire(screenKeys.vncPass(sessionId), SCREEN_STATE_TTL_SECONDS)
            await redis.expire(screenKeys.wsToken(sessionId), SCREEN_STATE_TTL_SECONDS)
            return { status: 'live' }
        }
    }

    const locked = await redis.set(
        screenKeys.startLock(sessionId),
        WORKER_ID,
        'EX',
        LOCK_TTL_SECONDS,
        'NX'
    )
    if (locked !== 'OK') {
        await waitForOtherStart(sessionId, sandboxId)
        return { status: 'live' }
    }
    try {
        return await startScreen({ sessionId, sandbox, sandboxId, tz })
    } finally {
        await releaseOwner({
            redis: redis as unknown as OwnerRedis,
            key: screenKeys.startLock(sessionId),
        })
    }
}

/**
 * The screen of this sandbox, started when it is not live (CU2-B). Task G's computer tool
 * and the browser_action path call it before acting; the screen_start job calls it for
 * Start screen. Writes a fresh VNC password (file + Redis), runs `december-screen start`,
 * forwards its steps as ScreenStatus events. Resolves when the screen is live; throws an
 * Error with a short reason when it cannot start (the tab then shows it off).
 */
export const ensureScreen = async (
    sessionId: string,
    sandbox: ScreenSandbox,
    tz?: string
): Promise<ScreenStartResult> => {
    if (!sandbox?.commands || typeof sandbox.commands.run !== 'function') {
        throw new Error('the computer is not running')
    }
    const running = inflight.get(sessionId)
    if (running) return running
    const promise = ensureScreenOnce(sessionId, sandbox, tz).finally(() => {
        inflight.delete(sessionId)
    })
    inflight.set(sessionId, promise)
    return promise
}

/** Redis still calls the screen of this sandbox live (a check job's own question) */
const isStillLive = async (sessionId: string, sandbox: ScreenSandbox): Promise<boolean> => {
    try {
        const { state } = await readState(sessionId)
        return isLive(state, sandbox.sandboxId || sessionId)
    } catch (error) {
        console.warn('[Screen] could not read the screen state:', (error as Error)?.message)
        return false
    }
}

/**
 * The `screen_start` sandbox_control job (POST /session/:id/screen/start). The sandbox
 * comes from the caller (E2BSandboxService.getSessionSandbox: never wakes a paused one).
 */
const handleScreenStartJob = async (data: {
    sessionId: string
    tz?: unknown
    getSandbox: () => Promise<ScreenSandbox | null>
    /**
     * the server's proxy lost websockify of a live screen: ask the sandbox now (not the 30 s
     * cache), so a dead Xvnc or websockify starts again
     */
    verify?: boolean
}): Promise<{ status: 'LIVE' | 'SKIPPED' | 'FAILED'; error?: string }> => {
    const { sessionId, tz, getSandbox, verify } = data
    if (verify) verifiedAt.delete(sessionId)
    // E #1: the computer pauses now. A start would run into the pause and save an error
    if (await isPausing(sessionId)) {
        if (!verify) await emit(sessionId, { type: 'ScreenStatus', status: 'off', reason: 'pause' })
        return { status: 'SKIPPED' }
    }
    const sandbox = await getSandbox().catch((error: unknown) => {
        console.warn('[Screen] no sandbox for the screen:', (error as Error)?.message)
        return null
    })
    if (!sandbox) {
        await emitStatus(sessionId, 'off')
        return { status: 'SKIPPED' }
    }
    // a check starts again only a screen still meant to be live: one that was stopped
    // (pause, sleep, stop) is forgotten first, and is not started or failed here (Q4)
    if (verify && !(await isStillLive(sessionId, sandbox))) return { status: 'SKIPPED' }
    try {
        await ensureScreen(sessionId, sandbox, isScreenTimeZone(tz) ? tz : undefined)
        return { status: 'LIVE' }
    } catch (error) {
        const message = (error as Error)?.message || String(error)
        console.warn(`[Screen] the screen of ${sessionId} did not start: ${message}`)
        return { status: 'FAILED', error: message }
    }
}

/** the warm step of the kept browser (IN2-B): Chromium starts in 2 to 10 s */
const BROWSER_WARM_TIMEOUT_MS = 60_000
const BROWSER_RESULT_MARKER = 'DECEMBER_BROWSER_RESULT:'

/** what the runner's warm step printed: whether it started the browser and minimised it */
export const parseBrowserWarm = (
    stdout: string
): { ok: boolean; started: boolean; minimised: boolean; error?: string } => {
    const line = String(stdout ?? '')
        .split('\n')
        .find((part) => part.startsWith(BROWSER_RESULT_MARKER))
    try {
        const result = line ? JSON.parse(line.slice(BROWSER_RESULT_MARKER.length)) : null
        if (!result || typeof result !== 'object') {
            return { ok: false, started: false, minimised: false, error: 'no result' }
        }
        return {
            ok: result.success === true,
            started: result.started === true,
            minimised: result.minimised === true,
            ...(typeof result.error === 'string' ? { error: result.error } : {}),
        }
    } catch {
        // Intentionally swallowed: a line that is not JSON is a warm that did not answer
        return { ok: false, started: false, minimised: false, error: 'bad result' }
    }
}

/**
 * AS1-B, IN2-A, IN2-B: the first run of a new session starts the screen right after its
 * sandbox is ready, in the background, so it is live when the user opens the Computer tab.
 * Then the agent's kept Chromium starts on it, minimised (the desktop shows), so the
 * agent's first browser step does not wait for it; that step shows the window again.
 * Never throws and never blocks the run: what is off when the agent needs it, its own
 * computer and browser steps start (as before). `tz`: the account's time zone, kept for
 * every later start of this session's screen unless the tab gave one.
 */
const startFirstScreen = async (data: {
    sessionId: string
    sandbox: ScreenSandbox
    tz?: string | null
}): Promise<{ screen: boolean; browser: boolean }> => {
    const { sessionId, sandbox, tz } = data
    const zone = isScreenTimeZone(tz) ? tz : undefined
    if (zone) {
        try {
            const redis = await readyRedis()
            await redis.set(
                screenKeys.timeZone(sessionId),
                zone,
                'EX',
                SCREEN_STATE_TTL_SECONDS * 7,
                'NX'
            )
        } catch (error) {
            // this start still gets the zone; a later start shows UTC
            console.warn('[Screen] could not keep the time zone:', (error as Error)?.message)
        }
    }
    try {
        await ensureScreen(sessionId, sandbox, zone)
    } catch (error) {
        console.warn(
            `[Screen] the first screen of ${sessionId} did not start:`,
            (error as Error)?.message || error
        )
        return { screen: false, browser: false }
    }
    try {
        const payload = shellQuote(JSON.stringify({ action: 'warm' }))
        const result = await sandbox.commands.run(
            `DISPLAY=:0 node ${BROWSER_RUNNER_PATH} ${payload}`,
            { timeoutMs: BROWSER_WARM_TIMEOUT_MS }
        )
        const warm = parseBrowserWarm(String(result?.stdout ?? ''))
        if (!warm.ok) {
            console.warn(`[Screen] the browser of ${sessionId} did not warm: ${warm.error}`)
        }
        return { screen: true, browser: warm.ok }
    } catch (error) {
        console.warn(
            `[Screen] the browser of ${sessionId} did not warm:`,
            (error as Error)?.message || error
        )
        return { screen: true, browser: false }
    }
}

const setMockRedis = (mock: ScreenRedis | null) => {
    redisOverride = mock
}

const resetForTesting = () => {
    redisOverride = null
    inflight.clear()
    pausingSessions.clear()
    forgetCounts.clear()
    verifiedAt.clear()
    sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
}

const setSleepForTesting = (sleep: (ms: number) => Promise<void>) => {
    sleepFor = sleep
}

export const ScreenService = {
    ensureScreen,
    startFirstScreen,
    stopScreen,
    forgetScreen,
    markPausing,
    clearPausing,
    clearStartError,
    runScreenCommand,
    handleScreenStartJob,
    setMockRedis,
    setSleepForTesting,
    resetForTesting,
}
