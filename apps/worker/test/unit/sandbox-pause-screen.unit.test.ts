import { machinePausingKey, screenKeys } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { SCREEN_COMMAND, ScreenService } from '../../src/screen.service'

/**
 * E #1-#3: the pause of a computer with a live screen. While it pauses no screen start runs
 * into it, the screen's off event says pause, and a wake clears a start error of before.
 */
const SESSION = 'sess-pause-screen'
const SANDBOX = 'sb-pause-screen'

const fakeRedis = () => {
    const values: Record<string, string> = {
        [screenKeys.state(SESSION)]: JSON.stringify({
            status: 'live',
            sandboxId: SANDBOX,
            at: Date.now(),
        }),
    }
    const published: Array<{ channel: string; message: any }> = []
    return {
        values,
        published,
        get: async (key: string) => values[key] ?? null,
        mget: async (...keys: string[]) => keys.map((key) => values[key] ?? null),
        set: async (key: string, value: string) => {
            values[key] = value
            return 'OK'
        },
        del: async (...keys: string[]) => {
            for (const key of keys) delete values[key]
            return keys.length
        },
        expire: async () => 1,
        publish: async (channel: string, message: string) => {
            published.push({ channel, message: JSON.parse(message) })
            return 1
        },
    }
}

describe('pauseSandbox and the screen (E #1-#3)', () => {
    let redis: ReturnType<typeof fakeRedis>

    beforeEach(() => {
        redis = fakeRedis()
        E2BSandboxService.resetMockClient()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(redis as any)
    })

    afterEach(() => {
        ScreenService.resetForTesting()
        E2BSandboxService.resetMockClient()
    })

    const provision = async (pause: () => Promise<void> = async () => undefined) => {
        const seen: { pausingAtStop: boolean | null; startJob: unknown } = {
            pausingAtStop: null,
            startJob: null,
        }
        const sandbox: any = {
            sandboxId: SANDBOX,
            commands: {
                run: mock(async (command: string) => {
                    if (command.startsWith(`${SCREEN_COMMAND} stop`)) {
                        seen.pausingAtStop = redis.values[machinePausingKey(SESSION)] === '1'
                        // the tab's auto start comes now: the job must not touch the sandbox
                        seen.startJob = await ScreenService.handleScreenStartJob({
                            sessionId: SESSION,
                            getSandbox: async () => sandbox,
                        })
                    }
                    return { exitCode: 0, stdout: '', stderr: '' }
                }),
            },
            pause: mock(pause),
        }
        E2BSandboxService.setMockClient({ create: async () => sandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: SESSION, backoffDelays: [1, 1, 1] })
        return { sandbox, seen }
    }

    it('marks the pause before the screen stops, skips a start meanwhile, then clears the mark', async () => {
        const { sandbox, seen } = await provision()
        redis.published.length = 0
        expect(await E2BSandboxService.pauseSandbox({ sessionId: SESSION })).toBe(true)

        expect(seen.pausingAtStop).toBe(true)
        expect(seen.startJob).toEqual({ status: 'SKIPPED' })
        // only the stop ran: no screen start against the pausing sandbox
        const commands = sandbox.commands.run.mock.calls.map((call: any[]) => call[0])
        expect(commands.filter((command: string) => command.startsWith(SCREEN_COMMAND))).toEqual([
            `${SCREEN_COMMAND} stop`,
        ])
        expect(sandbox.pause).toHaveBeenCalledTimes(1)
        expect(redis.values[machinePausingKey(SESSION)]).toBeUndefined()
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
        // the screen's off event says pause: the tab shows Paused, not Start screen
        const screenEvents = redis.published
            .filter((item) => item.channel === `session_events:${SESSION}`)
            .map((item) => item.message)
        expect(screenEvents[0]).toEqual({
            sessionId: SESSION,
            type: 'ScreenStatus',
            status: 'off',
            reason: 'pause',
        })
    })

    it('a pause that fails clears the mark too', async () => {
        await provision(async () => {
            throw new Error('e2b is down')
        })
        expect(await E2BSandboxService.pauseSandbox({ sessionId: SESSION })).toBe(false)
        expect(redis.values[machinePausingKey(SESSION)]).toBeUndefined()
    })

    it('a resume clears a start error of the sandbox (E #2)', async () => {
        redis.values[screenKeys.error(SESSION)] = JSON.stringify({
            kind: 'failed',
            error: 'The screen did not start.',
            sandboxId: SANDBOX,
            at: Date.now(),
        })
        E2BSandboxService.setMockClient({
            resume: async () => ({
                sandboxId: SANDBOX,
                commands: { run: async () => ({ exitCode: 0, stdout: '', stderr: '' }) },
            }),
        })
        await E2BSandboxService.resumeSandbox({ sessionId: SESSION, snapshotId: SANDBOX })
        expect(redis.values[screenKeys.error(SESSION)]).toBeUndefined()
    })
})
