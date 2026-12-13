import { SCREEN_SIGNAL_CHANNEL, screenKeys } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import {
    ensureScreen,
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
    } = {}
) => {
    const commands: string[] = []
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
                return { exitCode: 0, stdout: '', stderr: '' }
            },
        },
    }
    return { sandbox, commands, envs }
}

const events = (redis: ReturnType<typeof fakeRedis>) =>
    redis.published
        .filter((item) => item.channel === `session_events:${SESSION}`)
        .map((item) => item.message)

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
            { type: 'ScreenSize', sessionId: SESSION, width: 1024, height: 768, source: 'tab' },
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
            sessionId: SESSION,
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
        redis.values[screenKeys.control(SESSION)] = 'user'
        redis.published.length = 0

        await ScreenService.stopScreen({ sessionId: SESSION, sandbox })

        expect(commands.at(-1)).toBe(`${SCREEN_COMMAND} stop`)
        expect(redis.values[screenKeys.state(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.vncPass(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.wsToken(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.control(SESSION)]).toBeUndefined()
        // the user held it: the agent's next step hears of it
        expect(redis.values[screenKeys.userUsed(SESSION)]).toBe('1')
        expect(redis.published).toContainEqual({
            channel: SCREEN_SIGNAL_CHANNEL,
            message: { sessionId: SESSION, closed: true },
        })
        expect(events(redis)).toEqual([
            { type: 'ScreenControl', mode: 'agent' },
            { type: 'ScreenStatus', status: 'off' },
        ])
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
