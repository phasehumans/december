import { machinePausingKey, SCREEN_SIGNAL_CHANNEL, screenKeys } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { LOOK_ARCHIVE_PATH, LOOK_NUMBER } from '../../src/screen-look'
import { MACHINE_PROBE_COMMAND } from '../../src/screen-machine'
import {
    ensureScreen,
    parseBrowserWarm,
    generateScreenToken,
    generateVncPassword,
    readScreenSteps,
    ScreenService,
    SCREEN_COMMAND,
} from '../../src/screen.service'

const SESSION = 'sess-screen-1'
const SANDBOX = 'sbx-screen-1'

/** an in-memory Redis with what the screen service uses */
const fakeRedis = (initial: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...initial }
    const published: Array<{ channel: string; message: any }> = []
    return {
        values,
        published,
        get: async (key: string) => values[key] ?? null,
        mget: async (...keys: string[]) => keys.map((key) => values[key] ?? null),
        set: async (key: string, value: string, ...args: unknown[]) => {
            if (args.includes('NX') && key in values) return null
            values[key] = value
            return 'OK'
        },
        del: async (...keys: string[]) => {
            for (const key of keys) delete values[key]
            return keys.length
        },
        expire: async () => 1,
        eval: async (_script: string, _n: number, key: string, owner: string) => {
            if (values[key] === owner) delete values[key]
            return 1
        },
        publish: async (channel: string, message: string) => {
            published.push({ channel, message: JSON.parse(message) })
            return 1
        },
    }
}

/** a sandbox whose december-screen answers as the template's does */
const fakeSandbox = (
    options: {
        status?: string
        startExit?: number
        missing?: boolean
        startOut?: string
        /** the start's whole stdout (the size line), as E2B gives it at the end */
        startStdout?: string
        /** what the computer says of itself (the machine probe); none: an old double */
        probe?: string
    } = {}
) => {
    const commands: string[] = []
    const written: string[] = []
    const envs: Array<Record<string, string> | undefined> = []
    const sandbox = {
        sandboxId: SANDBOX,
        getHost: (port: number) => `${port}-${SANDBOX}.e2b.app`,
        commands: {
            run: async (
                command: string,
                opts?: { onStdout?: (chunk: string) => void; envs?: Record<string, string> }
            ) => {
                commands.push(command)
                envs.push(opts?.envs)
                if (options.missing && command.startsWith(SCREEN_COMMAND)) {
                    const error: any = new Error('exit status 127')
                    error.exitCode = 127
                    error.stderr = `sh: ${SCREEN_COMMAND}: not found`
                    throw error
                }
                if (command === `${SCREEN_COMMAND} status`) {
                    return { exitCode: 0, stdout: `${options.status ?? 'off'}\n`, stderr: '' }
                }
                if (command.startsWith(`${SCREEN_COMMAND} start`)) {
                    opts?.onStdout?.(
                        options.startOut ?? 'DECEMBER_SCREEN_STEP:screen\nDECEMBER_SCREEN_STEP:desk'
                    )
                    opts?.onStdout?.(
                        options.startOut === undefined ? 'top\nDECEMBER_SCREEN_STEP:ready\n' : ''
                    )
                    if (options.startExit) {
                        const error: any = new Error('exit')
                        error.exitCode = options.startExit
                        error.stderr = 'Xvfb failed to start'
                        throw error
                    }
                    return { exitCode: 0, stdout: options.startStdout ?? '', stderr: '' }
                }
                if (command === MACHINE_PROBE_COMMAND) {
                    return { exitCode: 0, stdout: options.probe ?? '', stderr: '' }
                }
                return { exitCode: 0, stdout: '', stderr: '' }
            },
        },
        files: {
            write: async (path: string) => {
                written.push(path)
                commands.push(`files.write ${path}`)
            },
        },
    }
    return { sandbox, commands, envs, written }
}

// every screen event names its session (Q1): checked here, then left out of the matches
const events = (redis: ReturnType<typeof fakeRedis>) =>
    redis.published
        .filter((item) => item.channel === `session_events:${SESSION}`)
        .map((item) => {
            const { sessionId, ...rest } = item.message
            expect(sessionId).toBe(SESSION)
            return rest
        })

describe('screen service', () => {
    let redis: ReturnType<typeof fakeRedis>

    beforeEach(() => {
        redis = fakeRedis()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(redis)
        ScreenService.setSleepForTesting(async () => undefined)
    })

    afterEach(() => {
        ScreenService.resetForTesting()
    })

    it('starts the screen: password file and Redis, the time zone, steps as events', async () => {
        const { sandbox, commands } = fakeSandbox()
        await expect(ensureScreen(SESSION, sandbox, 'Asia/Kolkata')).resolves.toEqual({
            status: 'live',
        })

        const password = redis.values[screenKeys.vncPass(SESSION)]!
        expect(password).toMatch(/^[A-Za-z2-9]{8}$/)
        const writePass = commands.find((command) => command.includes('vnc.pass'))!
        expect(writePass).toContain('umask 077')
        expect(writePass).toContain(`printf %s '${password}'`)
        expect(writePass).toContain("chmod 600 '/home/user/.december/vnc.pass'")
        // websockify's secret token: written in the same command, kept in Redis for the proxy
        const token = redis.values[screenKeys.wsToken(SESSION)]!
        expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
        expect(writePass).toContain(`printf %s '${token}' > '/home/user/.december/screen.token'`)
        expect(writePass).toContain("chmod 600 '/home/user/.december/screen.token'")
        // both secrets are in place before the start
        const startAt = commands.findIndex((command) => command.includes(' start'))
        expect(commands.indexOf(writePass)).toBeLessThan(startAt)
        // the state the server reads has no secret in it
        expect(redis.values[screenKeys.state(SESSION)]).not.toContain(token)
        expect(commands).toContain(`${SCREEN_COMMAND} start --tz 'Asia/Kolkata'`)
        // the browser daemon is written, so the screen's Chromium is the agent's browser
        expect(commands.some((command) => command.includes('december-browser-daemon.mjs'))).toBe(
            true
        )

        expect(JSON.parse(redis.values[screenKeys.state(SESSION)]!)).toMatchObject({
            status: 'live',
            step: 'ready',
            sandboxId: SANDBOX,
            host: `6080-${SANDBOX}.e2b.app`,
        })
        expect(events(redis)).toEqual([
            { type: 'ScreenStatus', status: 'starting' },
            { type: 'ScreenStatus', status: 'starting', step: 'screen' },
            { type: 'ScreenStatus', status: 'starting', step: 'desktop' },
            // an older template prints no size: it started at 1024x768, the tab's to change
            { type: 'ScreenSize', width: 1024, height: 768, source: 'tab' },
            { type: 'ScreenStatus', status: 'live', step: 'ready' },
        ])
        // the start lock is given back
        expect(redis.values[screenKeys.startLock(SESSION)]).toBeUndefined()
    })

    it('starts at the saved size (SZ1-C) and saves the size it started at', async () => {
        redis.values[screenKeys.size(SESSION)] = JSON.stringify({
            width: 1280,
            height: 880,
            source: 'user',
            at: 1,
        })
        const { sandbox, commands, envs } = fakeSandbox({
            startStdout:
                'DECEMBER_SCREEN_STEP:screen\nDECEMBER_SCREEN_STEP:desktop\nDECEMBER_SCREEN_STEP:ready\nDECEMBER_SCREEN_SIZE:1280x880\n',
        })
        await ensureScreen(SESSION, sandbox)
        const startAt = commands.findIndex((command) =>
            command.startsWith(`${SCREEN_COMMAND} start`)
        )
        // in the env, never in the command text
        expect(envs[startAt]).toEqual({
            DECEMBER_SCREEN_SIZE: '1280x880',
            DECEMBER_SCREEN_SIZE_SOURCE: 'user',
        })
        expect(commands[startAt]).toBe(`${SCREEN_COMMAND} start`)
        expect(JSON.parse(redis.values[screenKeys.size(SESSION)]!)).toMatchObject({
            width: 1280,
            height: 880,
            source: 'user',
        })
        expect(events(redis)).toContainEqual({
            type: 'ScreenSize',
            width: 1280,
            height: 880,
            source: 'user',
        })
    })

    it('a template that ignores the size starts at 1024x768, saved as the tab size', async () => {
        redis.values[screenKeys.size(SESSION)] = JSON.stringify({
            width: 1600,
            height: 1000,
            source: 'user',
            at: 1,
        })
        const { sandbox } = fakeSandbox({ startStdout: 'DECEMBER_SCREEN_STEP:ready\n' })
        await ensureScreen(SESSION, sandbox)
        expect(JSON.parse(redis.values[screenKeys.size(SESSION)]!)).toMatchObject({
            width: 1024,
            height: 768,
            source: 'tab',
        })
    })

    it('uses the saved time zone when none is given, and none when it is not a zone', async () => {
        redis.values[screenKeys.timeZone(SESSION)] = 'Europe/Berlin'
        const first = fakeSandbox()
        await ensureScreen(SESSION, first.sandbox)
        expect(first.commands).toContain(`${SCREEN_COMMAND} start --tz 'Europe/Berlin'`)

        ScreenService.resetForTesting()
        redis = fakeRedis()
        ScreenService.setMockRedis(redis)
        const second = fakeSandbox()
        await ensureScreen(SESSION, second.sandbox, "x'; reboot")
        expect(second.commands).toContain(`${SCREEN_COMMAND} start`)
    })

    it('does not start a live screen again, and checks it at most every 30 s', async () => {
        const { sandbox, commands } = fakeSandbox()
        await ensureScreen(SESSION, sandbox)
        const count = commands.length
        await ensureScreen(SESSION, sandbox)
        await ensureScreen(SESSION, sandbox)
        expect(commands.length).toBe(count)
    })

    it('checks a live screen it did not start, and keeps it', async () => {
        redis.values[screenKeys.state(SESSION)] = JSON.stringify({
            status: 'live',
            sandboxId: SANDBOX,
            at: 1,
        })
        redis.values[screenKeys.vncPass(SESSION)] = 'abcdefgh'
        const { sandbox, commands } = fakeSandbox({ status: 'live' })
        await ensureScreen(SESSION, sandbox)
        expect(commands).toEqual([`${SCREEN_COMMAND} status`])
        expect(redis.values[screenKeys.vncPass(SESSION)]).toBe('abcdefgh')
    })

    it('restarts a screen that runs with a password nobody holds (after a pause)', async () => {
        const { sandbox, commands } = fakeSandbox({ status: 'live' })
        await ensureScreen(SESSION, sandbox)
        const stop = commands.indexOf(`${SCREEN_COMMAND} stop`)
        const start = commands.findIndex((command) => command.startsWith(`${SCREEN_COMMAND} start`))
        expect(stop).toBeGreaterThan(-1)
        expect(start).toBeGreaterThan(stop)
    })

    it('runs one start for calls at once', async () => {
        const { sandbox, commands } = fakeSandbox()
        await Promise.all([ensureScreen(SESSION, sandbox), ensureScreen(SESSION, sandbox)])
        expect(commands.filter((command) => command.includes(' start')).length).toBe(1)
    })

    it('waits for the start of another worker', async () => {
        redis.values[screenKeys.startLock(SESSION)] = 'another-worker'
        let polls = 0
        ScreenService.setSleepForTesting(async () => {
            polls += 1
            if (polls === 2) {
                redis.values[screenKeys.state(SESSION)] = JSON.stringify({
                    status: 'live',
                    sandboxId: SANDBOX,
                    at: 1,
                })
                redis.values[screenKeys.vncPass(SESSION)] = 'abcdefgh'
            }
        })
        const { sandbox, commands } = fakeSandbox()
        await expect(ensureScreen(SESSION, sandbox)).resolves.toEqual({ status: 'live' })
        expect(commands.some((command) => command.includes(' start'))).toBe(false)
    })

    it('throws and shows the screen off when it does not start', async () => {
        const { sandbox } = fakeSandbox({ startExit: 1, startOut: '' })
        await expect(ensureScreen(SESSION, sandbox)).rejects.toThrow(
            'the screen did not start: Xvfb failed to start'
        )
        expect(redis.values[screenKeys.state(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.vncPass(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.wsToken(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.startLock(SESSION)]).toBeUndefined()
        // the tab gets the words, and GET /screen keeps them for 10 min
        expect(events(redis).at(-1)).toEqual({
            type: 'ScreenStatus',
            status: 'off',
            error: 'The screen did not start.',
            errorKind: 'failed',
        })
        const saved = JSON.parse(redis.values[screenKeys.error(SESSION)]!)
        expect(saved).toMatchObject({ kind: 'failed', error: 'The screen did not start.' })
        expect(typeof saved.sandboxId).toBe('string')
    })

    it('says so when the template has no screen', async () => {
        const { sandbox } = fakeSandbox({ missing: true })
        await expect(ensureScreen(SESSION, sandbox)).rejects.toThrow('december-dev template')
        expect(events(redis).at(-1)).toEqual({
            type: 'ScreenStatus',
            status: 'off',
            error: 'This computer has no screen. Start a new session to get one.',
            errorKind: 'no_screen',
        })
        expect(JSON.parse(redis.values[screenKeys.error(SESSION)]!).kind).toBe('no_screen')
    })

    it('a start that goes live clears the last start error', async () => {
        redis.values[screenKeys.error(SESSION)] = JSON.stringify({
            kind: 'failed',
            error: 'The screen did not start.',
            sandboxId: 'old',
            at: 1,
        })
        const { sandbox } = fakeSandbox()
        await expect(ensureScreen(SESSION, sandbox)).resolves.toEqual({ status: 'live' })
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
    })

    it('throws without a running sandbox', async () => {
        await expect(ensureScreen(SESSION, null as any)).rejects.toThrow('not running')
    })

    it('stops the screen with the pause and closes its sockets', async () => {
        const { sandbox, commands } = fakeSandbox()
        await ensureScreen(SESSION, sandbox)
        redis.published.length = 0

        await ScreenService.stopScreen({ sessionId: SESSION, sandbox })

        expect(commands.at(-1)).toBe(`${SCREEN_COMMAND} stop`)
        expect(redis.values[screenKeys.state(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.vncPass(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.wsToken(SESSION)]).toBeUndefined()
        expect(redis.published).toContainEqual({
            channel: SCREEN_SIGNAL_CHANNEL,
            message: { sessionId: SESSION, closed: true },
        })
        expect(events(redis)).toEqual([{ type: 'ScreenStatus', status: 'off' }])
    })

    it('closes the sockets before the desktop stops (Q4)', async () => {
        const { sandbox } = fakeSandbox()
        await ensureScreen(SESSION, sandbox)
        redis.values[screenKeys.sleeping(SESSION)] = '{"sandboxId":"old","at":1}'
        redis.published.length = 0
        let closedBeforeStop: boolean | null = null
        const run = sandbox.commands.run
        sandbox.commands.run = async (command: string, options?: any) => {
            if (command === `${SCREEN_COMMAND} stop`) {
                closedBeforeStop = redis.published.some(
                    (item) => item.channel === SCREEN_SIGNAL_CHANNEL && item.message.closed
                )
            }
            return run(command, options)
        }

        await ScreenService.stopScreen({ sessionId: SESSION, sandbox })

        expect(closedBeforeStop).toBe(true)
        // an old sleep does not win over this stop (Q9)
        expect(redis.values[screenKeys.sleeping(SESSION)]).toBeUndefined()
    })

    it('a verify job leaves a screen that was forgotten (paused, slept) alone (Q4)', async () => {
        const { sandbox, commands } = fakeSandbox()
        await ensureScreen(SESSION, sandbox)
        await ScreenService.forgetScreen({ sessionId: SESSION })
        const before = commands.length
        const result = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
            verify: true,
        })
        expect(result).toEqual({ status: 'SKIPPED' })
        expect(commands.length).toBe(before)
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
    })

    it('a start that goes live drops an old sleep (Q9)', async () => {
        const { sandbox } = fakeSandbox()
        redis.values[screenKeys.sleeping(SESSION)] = '{"sandboxId":"sbx","at":1}'
        await ensureScreen(SESSION, sandbox)
        expect(redis.values[screenKeys.sleeping(SESSION)]).toBeUndefined()
    })

    it('does nothing on a pause when no screen was on', async () => {
        const { sandbox, commands } = fakeSandbox()
        await ScreenService.stopScreen({ sessionId: SESSION, sandbox })
        expect(commands).toEqual([])
        expect(redis.published).toEqual([])
    })

    it('the screen_start job: off when the sandbox is not running', async () => {
        const result = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            tz: 'UTC',
            getSandbox: async () => null,
        })
        expect(result).toEqual({ status: 'SKIPPED' })
        expect(events(redis)).toEqual([{ type: 'ScreenStatus', status: 'off' }])

        const { sandbox } = fakeSandbox({ startExit: 2, startOut: '' })
        const failed = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
        })
        expect(failed.status).toBe('FAILED')
    })

    it('a verify job asks the sandbox at once and starts a screen that died', async () => {
        const options = { status: 'off' }
        const { sandbox, commands } = fakeSandbox(options)
        await ensureScreen(SESSION, sandbox)
        const starts = () => commands.filter((command) => command.includes(' start')).length
        expect(starts()).toBe(1)
        // the screen runs; then Xvnc or websockify dies inside the sandbox
        options.status = 'off'

        // a plain start job trusts the check of a moment ago (30 s cache)
        const before = commands.length
        await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
        })
        expect(commands.length).toBe(before)

        // the proxy lost websockify: the verify job asks the sandbox and starts it again
        const result = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
            verify: true,
        })
        expect(result).toEqual({ status: 'LIVE' })
        expect(commands.slice(before)).toContain(`${SCREEN_COMMAND} status`)
        expect(starts()).toBe(2)
        expect(events(redis)).toContainEqual({ type: 'ScreenStatus', status: 'starting' })
        expect(events(redis).at(-1)).toMatchObject({ type: 'ScreenStatus', status: 'live' })
    })

    it('a verify job leaves a screen that still runs alone', async () => {
        const options = { status: 'off' }
        const { sandbox, commands } = fakeSandbox(options)
        await ensureScreen(SESSION, sandbox)
        options.status = 'live'
        const before = commands.length
        await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
            verify: true,
        })
        expect(commands.slice(before)).toEqual([`${SCREEN_COMMAND} status`])
    })

    it('E #3: the off event of a pause says pause', async () => {
        const { sandbox } = fakeSandbox()
        await ensureScreen(SESSION, sandbox)
        redis.published.length = 0
        await ScreenService.stopScreen({ sessionId: SESSION, sandbox, reason: 'pause' })
        expect(events(redis)).toEqual([{ type: 'ScreenStatus', status: 'off', reason: 'pause' }])
    })

    it('E #1: a screen start while the computer pauses is skipped, with no start error', async () => {
        const { sandbox, commands } = fakeSandbox()
        await ScreenService.markPausing({ sessionId: SESSION })
        expect(redis.values[machinePausingKey(SESSION)]).toBe('1')
        let asked = false
        const result = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => {
                asked = true
                return sandbox
            },
        })
        expect(result).toEqual({ status: 'SKIPPED' })
        expect(asked).toBe(false)
        expect(commands).toEqual([])
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
        expect(events(redis)).toEqual([{ type: 'ScreenStatus', status: 'off', reason: 'pause' }])

        // the mark of another worker (Redis only) is read too
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(redis)
        const other = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
        })
        expect(other).toEqual({ status: 'SKIPPED' })

        await ScreenService.clearPausing({ sessionId: SESSION })
        expect(redis.values[machinePausingKey(SESSION)]).toBeUndefined()
        const after = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
        })
        expect(after).toEqual({ status: 'LIVE' })
    })

    it('E #1: a start that runs into the pause saves no start error', async () => {
        const { sandbox } = fakeSandbox()
        const run = sandbox.commands.run
        sandbox.commands.run = async (command: string, options?: any) => {
            if (command === `${SCREEN_COMMAND} status`) {
                // the pause begins while the start runs; E2B refuses the paused sandbox
                await ScreenService.markPausing({ sessionId: SESSION })
                throw new Error('400: sandbox is paused')
            }
            return run(command, options)
        }
        await expect(ensureScreen(SESSION, sandbox)).rejects.toThrow('sandbox is paused')
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.state(SESSION)]).toBeUndefined()
        expect(events(redis).at(-1)).toEqual({
            type: 'ScreenStatus',
            status: 'off',
            reason: 'pause',
        })
    })

    it('E #1: a start that a pause forgot meanwhile does not go live or save an error', async () => {
        const { sandbox } = fakeSandbox()
        const run = sandbox.commands.run
        sandbox.commands.run = async (command: string, options?: any) => {
            if (command.startsWith(`${SCREEN_COMMAND} start`)) {
                // the pause of another worker forgets the screen while it starts
                await ScreenService.forgetScreen({ sessionId: SESSION, reason: 'pause' })
            }
            return run(command, options)
        }
        await expect(ensureScreen(SESSION, sandbox)).rejects.toThrow('stopped while it started')
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.state(SESSION)]).toBeUndefined()
        expect(events(redis).some((event) => event.status === 'live')).toBe(false)
        expect(events(redis).at(-1)).toEqual({
            type: 'ScreenStatus',
            status: 'off',
            reason: 'pause',
        })
    })

    it('E #2: a wake clears the start error and the pause mark', async () => {
        redis.values[screenKeys.error(SESSION)] = JSON.stringify({
            kind: 'failed',
            error: 'The screen did not start.',
            sandboxId: SANDBOX,
            at: 1,
        })
        await ScreenService.markPausing({ sessionId: SESSION })
        await ScreenService.clearStartError({ sessionId: SESSION })
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
        expect(redis.values[machinePausingKey(SESSION)]).toBeUndefined()
        const { sandbox } = fakeSandbox()
        const result = await ScreenService.handleScreenStartJob({
            sessionId: SESSION,
            getSandbox: async () => sandbox,
        })
        expect(result).toEqual({ status: 'LIVE' })
    })
})

describe('screen helpers', () => {
    it('makes 32 character url-safe tokens, a new one each time', () => {
        const tokens = new Set(Array.from({ length: 50 }, () => generateScreenToken()))
        expect(tokens.size).toBe(50)
        for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    })

    it('makes 8 character passwords', () => {
        const passwords = new Set(Array.from({ length: 50 }, () => generateVncPassword()))
        expect(passwords.size).toBe(50)
        for (const password of passwords) expect(password).toMatch(/^[A-Za-z2-9]{8}$/)
    })

    it('reads the step lines, also split over chunks', () => {
        const steps: string[] = []
        let rest = readScreenSteps({
            buffer: '',
            chunk: 'noise\nDECEMBER_SCREEN_STEP:scr',
            onStep: (step) => steps.push(step),
        })
        rest = readScreenSteps({
            buffer: rest,
            chunk: 'een\nDECEMBER_SCREEN_STEP:bogus\nDECEMBER_SCREEN_STEP:ready\n',
            onStep: (step) => steps.push(step),
        })
        expect(steps).toEqual(['screen', 'ready'])
        expect(rest).toBe('')
    })
})

// AS1-B, IN2-A, IN2-B: the first run of a new session starts the screen, then warms the browser
describe('startFirstScreen', () => {
    let redis: ReturnType<typeof fakeRedis>
    const warmLine = (result: Record<string, unknown>) =>
        `DECEMBER_BROWSER_RESULT:${JSON.stringify(result)}\n`

    beforeEach(() => {
        redis = fakeRedis()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(redis)
        ScreenService.setSleepForTesting(async () => undefined)
    })

    afterEach(() => {
        ScreenService.resetForTesting()
    })

    const withWarm = (answer: () => Promise<unknown>) => {
        const fake = fakeSandbox()
        const run = fake.sandbox.commands.run
        fake.sandbox.commands.run = async (command: string, opts?: any) => {
            if (command.includes('december-browser-runner.mjs')) {
                fake.commands.push(command)
                return answer()
            }
            return run(command, opts)
        }
        return fake
    }

    it('starts the screen, then the browser on it, and keeps the account time zone', async () => {
        const { sandbox, commands } = withWarm(async () => ({
            exitCode: 0,
            stdout: warmLine({ success: true, action: 'warm', started: true, minimised: true }),
        }))
        const result = await ScreenService.startFirstScreen({
            sessionId: SESSION,
            sandbox,
            tz: 'Asia/Kolkata',
        })
        expect(result).toEqual({ screen: true, browser: true })
        const start = commands.findIndex((command) => command.startsWith(`${SCREEN_COMMAND} start`))
        const warm = commands.findIndex((command) => command.includes('"action":"warm"'))
        expect(start).toBeGreaterThanOrEqual(0)
        expect(warm).toBeGreaterThan(start)
        expect(commands[warm]).toStartWith('DISPLAY=:0 node /tmp/december-browser-runner.mjs ')
        expect(commands[start]).toContain('Asia/Kolkata')
        expect(redis.values[screenKeys.timeZone(SESSION)]).toBe('Asia/Kolkata')
        expect(JSON.parse(redis.values[screenKeys.state(SESSION)]!).status).toBe('live')
    })

    it('keeps a zone the tab gave, and ignores one that is not a zone', async () => {
        redis.values[screenKeys.timeZone(SESSION)] = 'Europe/Berlin'
        const { sandbox, commands } = withWarm(async () => ({ exitCode: 0, stdout: '' }))
        await ScreenService.startFirstScreen({ sessionId: SESSION, sandbox, tz: 'not a zone' })
        expect(redis.values[screenKeys.timeZone(SESSION)]).toBe('Europe/Berlin')
        expect(commands.find((command) => command.startsWith(`${SCREEN_COMMAND} start`))).toContain(
            'Europe/Berlin'
        )
    })

    it('never throws: a screen that fails warms no browser, a browser that fails is logged', async () => {
        const failed = fakeSandbox({ startExit: 1 })
        await expect(
            ScreenService.startFirstScreen({ sessionId: SESSION, sandbox: failed.sandbox })
        ).resolves.toEqual({ screen: false, browser: false })
        expect(failed.commands.some((command) => command.includes('"action":"warm"'))).toBe(false)

        ScreenService.resetForTesting()
        redis = fakeRedis()
        ScreenService.setMockRedis(redis)
        const { sandbox } = withWarm(async () => {
            throw new Error('timeout')
        })
        await expect(
            ScreenService.startFirstScreen({ sessionId: SESSION, sandbox })
        ).resolves.toEqual({ screen: true, browser: false })
    })

    it('reads the warm result', () => {
        expect(parseBrowserWarm(warmLine({ success: true, started: false }))).toEqual({
            ok: true,
            started: false,
            minimised: false,
        })
        expect(
            parseBrowserWarm('noise\n' + warmLine({ success: false, error: 'no browser' }))
        ).toEqual({ ok: false, started: false, minimised: false, error: 'no browser' })
        expect(parseBrowserWarm('DECEMBER_BROWSER_RESULT:{bad').ok).toBe(false)
        expect(parseBrowserWarm('').ok).toBe(false)
    })
})

// LB1-E + LG2-B: what the computer says of itself at a screen start
describe('screen start: the machine facts and the look', () => {
    let redis: ReturnType<typeof fakeRedis>
    const probe = (look: string) =>
        [
            `DECEMBER_LOOK:${look}`,
            'DECEMBER_CPU:2',
            'DECEMBER_MEM_KB:1004996',
            'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
            'ID=ubuntu',
        ].join('\n')

    beforeEach(() => {
        redis = fakeRedis()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(redis)
        ScreenService.setSleepForTesting(async () => undefined)
    })

    afterEach(() => {
        ScreenService.resetForTesting()
    })

    it('saves the facts of this sandbox for GET /screen and tells the tabs', async () => {
        const { sandbox } = fakeSandbox({ probe: probe(String(LOOK_NUMBER)) })
        await ensureScreen(SESSION, sandbox)
        expect(JSON.parse(redis.values[screenKeys.machine(SESSION)]!)).toMatchObject({
            sandboxId: SANDBOX,
            os: 'Ubuntu 24.04.1 LTS',
            osId: 'ubuntu',
            cpuCount: 2,
            memoryMb: 981,
        })
        expect(events(redis)).toContainEqual({
            type: 'ScreenMachine',
            os: 'Ubuntu 24.04.1 LTS',
            osId: 'ubuntu',
            cpuCount: 2,
            memoryMb: 981,
        })
        // the facts stay when the screen stops (the bar of a sleeping screen still has them)
        await ScreenService.forgetScreen({ sessionId: SESSION })
        expect(redis.values[screenKeys.machine(SESSION)]).toBeDefined()
    })

    it('a computer that says nothing: nothing saved, no event, the screen starts', async () => {
        const { sandbox, written } = fakeSandbox()
        await expect(ensureScreen(SESSION, sandbox)).resolves.toEqual({ status: 'live' })
        expect(redis.values[screenKeys.machine(SESSION)]).toBeUndefined()
        expect(events(redis).some((event) => event.type === 'ScreenMachine')).toBe(false)
        expect(written).toEqual([])
    })

    it('an old look number: the look is copied before the screen starts', async () => {
        const { sandbox, commands, written } = fakeSandbox({
            probe: probe(String(LOOK_NUMBER - 1)),
            status: 'live',
        })
        await ensureScreen(SESSION, sandbox)
        expect(written).toEqual([LOOK_ARCHIVE_PATH])
        const at = (part: string) => commands.findIndex((command) => command.includes(part))
        // the old screen is stopped first, and the new one starts with the new files
        expect(at(`${SCREEN_COMMAND} stop`)).toBeLessThan(at('files.write'))
        expect(at('files.write')).toBeLessThan(at('tar -xzf'))
        expect(at('tar -xzf')).toBeLessThan(at(`${SCREEN_COMMAND} start`))
    })

    it('no look number (made before the numbers): copied too', async () => {
        const { sandbox, written } = fakeSandbox({ probe: probe('') })
        await ensureScreen(SESSION, sandbox)
        expect(written).toEqual([LOOK_ARCHIVE_PATH])
    })

    it('the same look number: nothing is copied', async () => {
        const { sandbox, commands, written } = fakeSandbox({ probe: probe(String(LOOK_NUMBER)) })
        await ensureScreen(SESSION, sandbox)
        expect(written).toEqual([])
        expect(commands.some((command) => command.includes('tar -xzf'))).toBe(false)
    })

    it('a look copy that fails does not stop the screen', async () => {
        const { sandbox } = fakeSandbox({ probe: probe('1') })
        sandbox.files.write = async () => {
            throw new Error('upload failed')
        }
        await expect(ensureScreen(SESSION, sandbox)).resolves.toEqual({ status: 'live' })
    })
})
