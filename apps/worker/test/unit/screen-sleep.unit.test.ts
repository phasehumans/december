import { SCREEN_SIGNAL_CHANNEL, SCREEN_SLEEP_MS, screenKeys } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import { browserStepsKey } from '../../src/browser-steps'
import { SCREEN_SLEEP_RECHECK_MS, createScreenSleeper } from '../../src/screen-sleep'
import {
    SCREEN_WATCH_SCRIPT,
    SLEEP_SHOT_PATH,
    SLEEP_STEP_LABEL,
    createSandboxScreenSleeper,
    parseScreenWatch,
} from '../../src/screen-sleep-sandbox'

import type { ComputerStepStore, NewComputerStepRow } from '../../src/browser-steps'
import type { ScreenWatch } from '../../src/screen-sleep'

const MINUTE = 60 * 1000

/** a clock and timers that move only when the test says so */
const fakeTimers = () => {
    let now = 0
    let nextId = 1
    const timers = new Map<number, { at: number; run: () => void }>()
    return {
        now: () => now,
        setTimer: (run: () => void, ms: number) => {
            const id = nextId++
            timers.set(id, { at: now + ms, run })
            return id
        },
        clearTimer: (handle: unknown) => {
            timers.delete(handle as number)
        },
        /** moves the clock, running each timer that comes due (and the work it starts) */
        advance: async (ms: number) => {
            const end = now + ms
            for (;;) {
                const due = Array.from(timers.entries())
                    .filter(([, timer]) => timer.at <= end)
                    .sort((a, b) => a[1].at - b[1].at)[0]
                if (!due) break
                timers.delete(due[0])
                now = due[1].at
                due[1].run()
                // the timer's async work (watch, sleep) settles before the clock moves on
                for (let i = 0; i < 20; i++) await Promise.resolve()
            }
            now = end
        },
        count: () => timers.size,
    }
}

const setup = (watchAnswers: ScreenWatch[] | (() => ScreenWatch) = () => 'free') => {
    const clock = fakeTimers()
    const slept: Array<{ sessionId: string; at: number }> = []
    const watched: number[] = []
    const answers = Array.isArray(watchAnswers) ? [...watchAnswers] : null
    const sleeper = createScreenSleeper({
        watch: async () => {
            watched.push(clock.now())
            if (answers) return answers.shift() ?? 'free'
            return (watchAnswers as () => ScreenWatch)()
        },
        sleep: async (sessionId) => {
            slept.push({ sessionId, at: clock.now() })
        },
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
    })
    return { clock, sleeper, slept, watched }
}

describe('screen sleep timer (DT10-A)', () => {
    it('sleeps ten minutes after the last agent step when nobody watches', async () => {
        const { clock, sleeper, slept } = setup()
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS - 1)
        expect(slept).toHaveLength(0)
        await clock.advance(1)
        expect(slept).toEqual([{ sessionId: 's1', at: SCREEN_SLEEP_MS }])
        // once asleep, nothing is pending
        expect(sleeper.pending()).toEqual([])
        expect(clock.count()).toBe(0)
    })

    it('a new step starts the ten minutes again', async () => {
        const { clock, sleeper, slept } = setup()
        sleeper.touch('s1')
        await clock.advance(8 * MINUTE)
        sleeper.touch('s1')
        await clock.advance(8 * MINUTE)
        expect(slept).toHaveLength(0)
        await clock.advance(2 * MINUTE)
        expect(slept.map((entry) => entry.at)).toEqual([18 * MINUTE])
        expect(clock.count()).toBe(0)
    })

    it('stays awake while someone watches, and sleeps ten minutes after they leave', async () => {
        // watched at 10 and 11 min, gone from 12
        const { clock, sleeper, slept, watched } = setup(['viewed', 'viewed', 'free', 'free'])
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        expect(slept).toHaveLength(0)
        await clock.advance(SCREEN_SLEEP_RECHECK_MS)
        expect(slept).toHaveLength(0)
        // last seen watching at 11 min: asleep at 21 min
        await clock.advance(9 * MINUTE)
        expect(slept).toHaveLength(0)
        await clock.advance(MINUTE)
        expect(slept.map((entry) => entry.at)).toEqual([21 * MINUTE])
        expect(watched).toEqual([10 * MINUTE, 11 * MINUTE, 12 * MINUTE, 21 * MINUTE])
    })

    it('drops the timer when there is no screen (off, paused, another worker)', async () => {
        const { clock, sleeper, slept } = setup(() => 'off')
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        expect(slept).toHaveLength(0)
        expect(sleeper.pending()).toEqual([])
        expect(clock.count()).toBe(0)
    })

    it('forget stops the timer (pause, stop)', async () => {
        const { clock, sleeper, slept } = setup()
        sleeper.touch('s1')
        sleeper.touch('s2')
        sleeper.forget('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        expect(slept.map((entry) => entry.sessionId)).toEqual(['s2'])
    })

    it('a watch that fails reads as no screen', async () => {
        const clock = fakeTimers()
        const slept: string[] = []
        const sleeper = createScreenSleeper({
            watch: async () => {
                throw new Error('sandbox gone')
            },
            sleep: async (sessionId) => {
                slept.push(sessionId)
            },
            now: clock.now,
            setTimer: clock.setTimer,
            clearTimer: clock.clearTimer,
        })
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        expect(slept).toEqual([])
        expect(sleeper.pending()).toEqual([])
    })
})

describe('screen sleep in the sandbox', () => {
    it('reads the watch script answer', () => {
        expect(parseScreenWatch('DECEMBER_SCREEN_WATCH:viewed\n')).toBe('viewed')
        expect(parseScreenWatch('noise\nDECEMBER_SCREEN_WATCH:free\n')).toBe('free')
        expect(parseScreenWatch('DECEMBER_SCREEN_WATCH:off\n')).toBe('off')
        expect(parseScreenWatch('')).toBe('off')
        // the VNC port (5900) and websockify (6080), established connections only
        expect(SCREEN_WATCH_SCRIPT).toContain(':170C$')
        expect(SCREEN_WATCH_SCRIPT).toContain(':17C0$')
        expect(SCREEN_WATCH_SCRIPT).toContain('$4 == "01"')
    })

    const fakeRedis = (control: string | null = null) => {
        const values = new Map<string, string>()
        const lists = new Map<string, string[]>()
        const published: Array<{ channel: string; message: any }> = []
        values.set('screen_state:s1', '{"status":"live"}')
        if (control) values.set(screenKeys.control('s1'), control)
        return {
            values,
            lists,
            published,
            get: async (key: string) => values.get(key) ?? null,
            set: async (key: string, value: string) => {
                values.set(key, value)
                return 'OK'
            },
            del: async (...keys: string[]) => {
                for (const key of keys) values.delete(key)
                return keys.length
            },
            rpush: async (key: string, value: string) => {
                const list = lists.get(key) ?? []
                list.push(value)
                lists.set(key, list)
                return list.length
            },
            publish: async (channel: string, message: string) => {
                published.push({ channel, message: JSON.parse(message) })
                return 1
            },
        }
    }

    const fakeSandbox = (watch: string) => {
        const commands: string[] = []
        return {
            commands,
            sandbox: {
                sandboxId: 'sbx-1',
                commands: {
                    run: async (command: string) => {
                        commands.push(command)
                        if (command === SCREEN_WATCH_SCRIPT) {
                            return { stdout: `DECEMBER_SCREEN_WATCH:${watch}\n` }
                        }
                        if (command.includes(SLEEP_SHOT_PATH)) {
                            return { stdout: 'DECEMBER_SCREEN_SHOT:ok\n' }
                        }
                        return { stdout: '' }
                    },
                },
                files: {
                    read: async (path: string) => {
                        expect(path).toBe(SLEEP_SHOT_PATH)
                        return new Uint8Array([0xff, 0xd8, 0xff, 1])
                    },
                },
            },
        }
    }

    const memoryStore = () => {
        const rows: NewComputerStepRow[] = []
        const objects = new Map<string, Uint8Array>()
        const store: ComputerStepStore = {
            createStep: async (row) => {
                rows.push(row)
            },
            clearPicture: async () => undefined,
            trimSteps: async () => [],
            putBytes: async ({ key, bytes }) => {
                objects.set(key, bytes)
            },
            deleteBytes: async () => undefined,
        }
        return { store, rows, objects }
    }

    it('keeps the last picture as a step, stops the desktop and tells the web', async () => {
        const clock = fakeTimers()
        const redis = fakeRedis()
        const { sandbox, commands } = fakeSandbox('free')
        const { store, rows, objects } = memoryStore()
        const sleeper = createSandboxScreenSleeper({
            getSandbox: (sessionId) => (sessionId === 's1' ? sandbox : null),
            redis,
            store,
            now: clock.now,
            setTimer: clock.setTimer,
            clearTimer: clock.clearTimer,
        })
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        // let the sleep's own awaits finish
        for (let i = 0; i < 50; i++) await Promise.resolve()

        expect(commands[0]).toBe(SCREEN_WATCH_SCRIPT)
        expect(commands.at(-1)).toContain('december-screen stop')
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ action: 'screen_sleep', label: SLEEP_STEP_LABEL })
        expect(objects.get(rows[0]!.imageKey!)).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 1]))
        const stepId = rows[0]!.id
        expect(redis.lists.get(browserStepsKey('s1'))).toHaveLength(1)

        expect(redis.values.has('screen_state:s1')).toBe(false)
        expect(JSON.parse(redis.values.get(screenKeys.sleeping('s1'))!)).toEqual({
            sandboxId: 'sbx-1',
            at: SCREEN_SLEEP_MS,
            stepId,
        })
        expect(redis.published).toEqual([
            { channel: SCREEN_SIGNAL_CHANNEL, message: { sessionId: 's1', closed: true } },
            {
                channel: 'session_events:s1',
                message: { type: 'ScreenStatus', sessionId: 's1', status: 'sleeping', stepId },
            },
        ])
        // the sleep picture does not wake the timer again
        expect(sleeper.pending()).toEqual([])
    })

    it('does not sleep while the user holds the screen or a viewer is connected', async () => {
        for (const [control, watch] of [
            ['user', 'free'],
            [null, 'viewed'],
        ] as const) {
            const clock = fakeTimers()
            const redis = fakeRedis(control)
            const { sandbox, commands } = fakeSandbox(watch)
            const sleeper = createSandboxScreenSleeper({
                getSandbox: () => sandbox,
                redis,
                store: memoryStore().store,
                now: clock.now,
                setTimer: clock.setTimer,
                clearTimer: clock.clearTimer,
            })
            sleeper.touch('s1')
            await clock.advance(SCREEN_SLEEP_MS)
            expect(commands.some((command) => command.includes('december-screen stop'))).toBe(false)
            expect(redis.values.has(screenKeys.sleeping('s1'))).toBe(false)
            expect(sleeper.pending()).toEqual(['s1'])
            sleeper.stop()
        }
    })

    // Q10: nothing stops the desktop under an agent step or a viewer that came meanwhile
    const sleepWith = (data: {
        watches: string[]
        redis?: ReturnType<typeof fakeRedis>
        onShot?: (sleeper: ReturnType<typeof createSandboxScreenSleeper>) => void
    }) => {
        const clock = fakeTimers()
        const redis = data.redis ?? fakeRedis()
        const commands: string[] = []
        const order: string[] = []
        const watches = [...data.watches]
        let sleeper: ReturnType<typeof createSandboxScreenSleeper>
        const sandbox = {
            sandboxId: 'sbx-1',
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    if (command === SCREEN_WATCH_SCRIPT) {
                        return { stdout: `DECEMBER_SCREEN_WATCH:${watches.shift() ?? 'free'}\n` }
                    }
                    if (command.includes(SLEEP_SHOT_PATH)) {
                        data.onShot?.(sleeper)
                        return { stdout: 'DECEMBER_SCREEN_SHOT:none\n' }
                    }
                    if (command.includes('december-screen stop')) order.push('stop')
                    return { stdout: '' }
                },
            },
        }
        const publish = redis.publish
        redis.publish = async (channel: string, message: string) => {
            order.push(channel === SCREEN_SIGNAL_CHANNEL ? 'closed' : 'event')
            return publish(channel, message)
        }
        sleeper = createSandboxScreenSleeper({
            getSandbox: () => sandbox,
            redis,
            now: clock.now,
            setTimer: clock.setTimer,
            clearTimer: clock.clearTimer,
        })
        return { clock, redis, commands, order, sleeper: () => sleeper }
    }

    const settle = async () => {
        for (let i = 0; i < 50; i++) await Promise.resolve()
    }

    it('closes the sockets before the desktop stops, and holds the start lock (Q10)', async () => {
        const redis = fakeRedis()
        const locks: string[] = []
        const set = redis.set
        redis.set = async (key: string, value: string, ...rest: unknown[]) => {
            if (key === screenKeys.startLock('s1')) locks.push(value)
            return set(key, value, ...(rest as []))
        }
        const run = sleepWith({ watches: ['free', 'free'], redis })
        run.sleeper().touch('s1')
        await run.clock.advance(SCREEN_SLEEP_MS)
        await settle()
        expect(run.order).toEqual(['closed', 'stop', 'event'])
        expect(locks).toHaveLength(1)
    })

    it('stays awake when an agent step comes while the picture is taken (Q10)', async () => {
        const run = sleepWith({
            watches: ['free', 'free'],
            onShot: (sleeper) => sleeper.touch('s1'),
        })
        run.sleeper().touch('s1')
        await run.clock.advance(SCREEN_SLEEP_MS)
        await settle()
        expect(run.order).not.toContain('stop')
        expect(run.redis.values.has(screenKeys.sleeping('s1'))).toBe(false)
        expect(run.sleeper().pending()).toEqual(['s1'])
        run.sleeper().stop()
    })

    it('stays awake when a viewer connects while the picture is taken, and looks again (Q10)', async () => {
        const run = sleepWith({ watches: ['free', 'viewed'] })
        run.sleeper().touch('s1')
        await run.clock.advance(SCREEN_SLEEP_MS)
        await settle()
        expect(run.order).not.toContain('stop')
        expect(run.redis.values.has('screen_state:s1')).toBe(true)
        expect(run.sleeper().pending()).toEqual(['s1'])
        run.sleeper().stop()
    })

    it('never reaches a sandbox this worker does not hold', async () => {
        const clock = fakeTimers()
        const sleeper = createSandboxScreenSleeper({
            getSandbox: () => null,
            redis: fakeRedis(),
            now: clock.now,
            setTimer: clock.setTimer,
            clearTimer: clock.clearTimer,
        })
        sleeper.touch('s1')
        await clock.advance(SCREEN_SLEEP_MS)
        expect(sleeper.pending()).toEqual([])
    })
})
