import { agentScreenSize, screenKeys, toRealScreenPoint } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import { browserStepShotKey, browserStepsKey } from '../../src/browser-steps'
import {
    COMPUTER_TOOL_NAME,
    USER_HAS_SCREEN_TEXT,
    USER_USED_COMPUTER_TEXT,
    computerToolFor,
    createComputerTool,
    READ_SIZE_COMMAND,
    parseSizeReading,
    planComputerStep,
    screenControlKey,
    screenMapFor,
    screenUserUsedKey,
} from '../../src/computer-tool'
import { RemotePlatformAdapter } from '../../src/remote-operations'

const SESSION = 'sess-computer-1'
const SHOT_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const SHOT_BASE64 = Buffer.from(SHOT_BYTES).toString('base64')

/** an in-memory Redis with the calls the tool and the step list make */
const fakeRedis = (initial: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...initial }
    const lists: Record<string, string[]> = {}
    const published: Array<{ channel: string; message: string }> = []
    return {
        values,
        lists,
        published,
        get: mock(async (key: string) => values[key] ?? null),
        getdel: mock(async (key: string) => {
            const value = values[key] ?? null
            delete values[key]
            return value
        }),
        set: mock(async (key: string, value: string) => {
            values[key] = value
            return 'OK'
        }),
        del: mock(async (...keys: string[]) => {
            for (const key of keys) delete values[key]
            return keys.length
        }),
        rpush: mock(async (key: string, value: string) => {
            lists[key] = [...(lists[key] ?? []), value]
            return lists[key].length
        }),
        expire: mock(async () => 1),
        lpop: mock(async () => null),
        publish: mock(async (channel: string, message: string) => {
            published.push({ channel, message })
            return 1
        }),
    }
}

/** a sandbox that records each command and answers 0, and a screenshot file */
const setup = (
    options: {
        redis?: ReturnType<typeof fakeRedis>
        failOn?: string
        /** what READ_SIZE_COMMAND prints (xdotool's size, then the size file) */
        size?: () => string
    } = {}
) => {
    const redis = options.redis ?? fakeRedis()
    /** every command but the size reads */
    const commands: string[] = []
    const sizeReads: string[] = []
    const events: Array<Record<string, unknown>> = []
    const sleeps: number[] = []
    const ensureScreen = mock(async () => undefined)
    const tool = createComputerTool({
        sessionId: SESSION,
        exec: async (command) => {
            if (command === READ_SIZE_COMMAND) {
                sizeReads.push(command)
                return { exitCode: 0, output: options.size?.() ?? '' }
            }
            commands.push(command)
            if (options.failOn && command.includes(options.failOn)) {
                return { exitCode: 1, output: 'xdotool: no display' }
            }
            return { exitCode: 0, output: '' }
        },
        readBytes: async () => SHOT_BYTES,
        ensureScreen,
        publish: async (event) => {
            events.push(event)
        },
        redis,
        sleep: async (ms) => {
            sleeps.push(ms)
        },
    })
    const run = (input: Record<string, unknown>) =>
        tool.execute(input as any, { toolCallId: 'call-1' } as any) as any
    return { tool, run, redis, commands, sizeReads, events, sleeps, ensureScreen }
}

describe('computer tool', () => {
    it('clicks with xdotool on DISPLAY=:0, then returns a screenshot', async () => {
        const { run, commands, sizeReads, ensureScreen } = setup()
        const result = await run({ action: 'left_click', x: 412, y: 300 })

        expect(ensureScreen).toHaveBeenCalledTimes(1)
        // the real size is read from the screen first
        expect(sizeReads).toHaveLength(1)
        expect(commands[0]).toBe('DISPLAY=:0 timeout 30 xdotool mousemove --sync 412 300 click 1')
        expect(commands[1]).toContain('DISPLAY=:0')
        expect(commands[1]).toContain('import -window root -quality 80 jpeg:')
        expect(result).toEqual({
            text: 'Clicked at 412, 300.',
            images: [{ mediaType: 'image/jpeg', data: SHOT_BASE64 }],
        })
    })

    it('builds the right xdotool command for each action', () => {
        const command = (input: Record<string, unknown>) => {
            const plan = planComputerStep(input)
            if ('error' in plan) throw new Error(plan.error)
            return plan.command
        }
        expect(command({ action: 'double_click', x: 5, y: 6 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 5 6 click --repeat 2 --delay 120 1'
        )
        expect(command({ action: 'right_click', x: 5, y: 6 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 5 6 click 3'
        )
        expect(command({ action: 'move', x: 5, y: 6 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 5 6'
        )
        expect(command({ action: 'drag', x: 1, y: 2, to_x: 30, to_y: 40 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 1 2 mousedown 1 sleep 0.1 mousemove --sync 30 40 sleep 0.1 mouseup 1'
        )
        expect(command({ action: 'type', text: 'hello' })).toBe(
            "DISPLAY=:0 timeout 30 xdotool type --delay 12 -- 'hello'"
        )
        expect(command({ action: 'key', keys: 'ctrl+l Return' })).toBe(
            "DISPLAY=:0 timeout 30 xdotool key --clearmodifiers -- 'ctrl+l' 'Return'"
        )
        expect(command({ action: 'scroll', direction: 'down', amount: 3 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool click --repeat 3 --delay 60 5'
        )
        expect(command({ action: 'scroll', direction: 'up', amount: 99, x: 10, y: 20 })).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 10 20 click --repeat 10 --delay 60 4'
        )
        expect(command({ action: 'open_app', app: 'files', target: '/workspace' })).toBe(
            "DISPLAY=:0 timeout 30 december-open 'files' '/workspace'"
        )
        expect(command({ action: 'open_app', app: 'chromium' })).toBe(
            "DISPLAY=:0 timeout 30 december-open 'chromium'"
        )
        expect(command({ action: 'screenshot' })).toBeUndefined()
    })

    it('clamps coordinates to the 1024x768 screen', () => {
        const plan = planComputerStep({ action: 'drag', x: -50, y: 9000, to_x: 1024.6, to_y: 3.4 })
        if ('error' in plan) throw new Error(plan.error)
        expect(plan.command).toContain('mousemove --sync 0 767 ')
        expect(plan.command).toContain('mousemove --sync 1023 3 ')
        expect(plan.label).toBe('Dragged from 0, 767 to 1023, 3')
        expect(plan.pointer).toEqual({ x: 1023, y: 3 })
    })

    it('shell-quotes typed text and app targets', () => {
        const typed = planComputerStep({ action: 'type', text: "it's $(rm -rf /) `x`; echo" })
        if ('error' in typed) throw new Error(typed.error)
        expect(typed.command).toBe(
            "DISPLAY=:0 timeout 30 xdotool type --delay 12 -- 'it'\\''s $(rm -rf /) `x`; echo'"
        )

        const opened = planComputerStep({
            action: 'open_app',
            app: 'chromium',
            target: "http://localhost:3000/?q=';reboot",
        })
        if ('error' in opened) throw new Error(opened.error)
        expect(opened.command).toBe(
            "DISPLAY=:0 timeout 30 december-open 'chromium' 'http://localhost:3000/?q='\\'';reboot'"
        )
    })

    it('refuses bad input without running anything', async () => {
        const { run, commands, sizeReads } = setup()
        expect(await run({ action: 'left_click' })).toContain('Error: give "x" and "y"')
        expect(await run({ action: 'key', keys: 'ctrl+l; reboot' })).toContain('is not a key')
        expect(await run({ action: 'open_app', app: 'firefox' })).toContain('"app" is one of')
        expect(await run({ action: 'scroll', direction: 'sideways' })).toContain('"direction"')
        expect(await run({ action: 'type', text: '' })).toContain('Error')
        expect(await run({ action: 'fly' })).toContain('"action" is one of')
        expect(commands).toEqual([])
        expect(sizeReads).toEqual([])
    })

    it('does nothing while the user holds the screen', async () => {
        const redis = fakeRedis({ [screenControlKey(SESSION)]: 'user' })
        const { run, commands, events, ensureScreen } = setup({ redis })
        expect(await run({ action: 'left_click', x: 1, y: 1 })).toBe(USER_HAS_SCREEN_TEXT)
        expect(await run({ action: 'screenshot' })).toBe(USER_HAS_SCREEN_TEXT)
        expect(commands).toEqual([])
        expect(events).toEqual([])
        expect(ensureScreen).not.toHaveBeenCalled()
    })

    it('can wait while the user holds the screen', async () => {
        const redis = fakeRedis({ [screenControlKey(SESSION)]: 'user' })
        const { run, commands, sleeps } = setup({ redis })
        expect(await run({ action: 'wait', seconds: 3 })).toBe(
            'Waited 3 s. The user still has the screen.'
        )
        expect(sleeps).toEqual([3000])
        expect(commands).toEqual([])
    })

    it('says the user used the computer once, after a give back', async () => {
        const redis = fakeRedis({
            [screenControlKey(SESSION)]: 'agent',
            [screenUserUsedKey(SESSION)]: '1',
        })
        const { run } = setup({ redis })
        const first = await run({ action: 'screenshot' })
        expect(first.text).toBe(`${USER_USED_COMPUTER_TEXT}\nTook a screenshot.`)
        const second = await run({ action: 'screenshot' })
        expect(second.text).toBe('Took a screenshot.')
    })

    it('publishes a ComputerStep and records it in the browser steps list', async () => {
        const { run, redis, events } = setup()
        await run({ action: 'right_click', x: 2000, y: 10 })

        expect(events).toHaveLength(1)
        const event = events[0]!
        expect(event).toMatchObject({
            type: 'ComputerStep',
            action: 'right_click',
            label: 'Right-clicked at 1023, 10',
            x: 1023,
            y: 10,
            screenWidth: 1024,
            screenHeight: 768,
            toolCallId: 'call-1',
            hasPicture: true,
        })
        expect(typeof event.at).toBe('number')

        const rows = redis.lists[browserStepsKey(SESSION)] ?? []
        expect(rows).toHaveLength(1)
        const step = JSON.parse(rows[0]!)
        expect(step).toMatchObject({
            action: 'computer_right_click',
            label: 'Right-clicked at 1023, 10',
            toolCallId: 'call-1',
            x: 1023,
            y: 10,
            hasPicture: true,
        })
        expect(event.stepId).toBe(step.id)
        expect(redis.values[browserStepShotKey(SESSION, step.id)]).toBe(
            `data:image/jpeg;base64,${SHOT_BASE64}`
        )
    })

    it('labels type, key and open_app steps for the strip', async () => {
        const { run, events, sleeps } = setup()
        await run({ action: 'type', text: 'hello' })
        await run({ action: 'key', keys: 'ctrl+l' })
        await run({ action: 'open_app', app: 'files' })
        expect(events.map((event) => event.label)).toEqual([
            "Typed 'hello'",
            'Pressed ctrl+l',
            'Opened Files',
        ])
        expect(events.every((event) => event.x === undefined)).toBe(true)
        // the app gets longer to open before the picture
        expect(sleeps).toEqual([400, 400, 1500])
    })

    it('reports a failed action and publishes nothing', async () => {
        const { run, events } = setup({ failOn: 'xdotool' })
        expect(await run({ action: 'left_click', x: 1, y: 1 })).toBe(
            'Error: Clicked at 1, 1 failed: xdotool: no display'
        )
        expect(events).toEqual([])
    })

    it('reports a screen that cannot start', async () => {
        const tool = createComputerTool({
            sessionId: SESSION,
            exec: async () => ({ exitCode: 0, output: '' }),
            readBytes: async () => SHOT_BYTES,
            ensureScreen: async () => {
                throw new Error('Xvfb did not start')
            },
            publish: async () => undefined,
            redis: fakeRedis(),
        })
        expect(await tool.execute({ action: 'screenshot' } as any, {} as any)).toBe(
            'Error: the screen could not start: Xvfb did not start'
        )
    })

    it('is offered only to models that read images', () => {
        const deps = {
            sessionId: SESSION,
            exec: async () => ({ exitCode: 0, output: '' }),
            readBytes: async () => SHOT_BYTES,
            ensureScreen: async () => undefined,
            publish: async () => undefined,
        }
        expect(computerToolFor({ ...deps, readsImages: false })).toBeNull()
        expect(computerToolFor({ ...deps, readsImages: true })?.name).toBe(COMPUTER_TOOL_NAME)
    })
})

describe('browser_action and the screen', () => {
    const runnerOutput = (result: Record<string, unknown>) =>
        `DECEMBER_BROWSER_RESULT:${JSON.stringify(result)}\n`

    it('waits while the user holds the screen', async () => {
        const redis = fakeRedis({ [screenControlKey(SESSION)]: 'user' })
        const ensureScreen = mock(async () => undefined)
        const adapter = new RemotePlatformAdapter('vm-1', {
            sessionId: SESSION,
            redisClient: redis,
            ensureScreen,
        })
        const exec = mock(async () => ({ exitCode: 0, output: '' }))
        adapter.bash.exec = exec as any

        const action = await adapter.browser.action!({ action: 'click', selector: '#go' })
        expect(action.output).toBe(USER_HAS_SCREEN_TEXT)
        const navigated = await adapter.browser.navigate('http://localhost:3000')
        expect(navigated.text).toBe(USER_HAS_SCREEN_TEXT)
        expect(exec).not.toHaveBeenCalled()
        expect(ensureScreen).not.toHaveBeenCalled()
    })

    it('starts the screen once, before the first step, and passes on the give back', async () => {
        const redis = fakeRedis({ [screenUserUsedKey(SESSION)]: '1' })
        const order: string[] = []
        const ensureScreen = mock(async () => {
            order.push('screen')
            // as the real start: the live state, so the next step skips the start
            Object.assign(redis.values, liveScreen())
        })
        const adapter = new RemotePlatformAdapter('vm-2', {
            sessionId: SESSION,
            redisClient: redis,
            ensureScreen,
        })
        adapter.bash.exec = mock(async (command: string) => {
            order.push(command.includes('december-browser-runner.mjs ') ? 'step' : 'install')
            return {
                exitCode: 0,
                output: runnerOutput({ success: true, action: 'click', output: 'Clicked #go.' }),
            }
        }) as any

        const first = await adapter.browser.action!({ action: 'click', selector: '#go' })
        expect(first.output).toBe(`${USER_USED_COMPUTER_TEXT}\nClicked #go.`)
        const second = await adapter.browser.action!({ action: 'click', selector: '#go' })
        expect(second.output).toBe('Clicked #go.')

        expect(ensureScreen).toHaveBeenCalledTimes(1)
        expect(order[0]).toBe('screen')
    })
})

/** a live screen as the worker saves it, and its saved size */
const liveScreen = (data: { at?: number; size?: Record<string, unknown> } = {}) => {
    const { at = 1000, size } = data
    return {
        [screenKeys.state(SESSION)]: JSON.stringify({ status: 'live', sandboxId: 'sbx', at }),
        ...(size ? { [screenKeys.size(SESSION)]: JSON.stringify({ at: at + 1, ...size }) } : {}),
    }
}

describe('any screen size (SZ1-C): scaled screenshots, points scaled back', () => {
    const shotCommand = (commands: string[]) =>
        commands.find((command) => command.includes('import -window root'))!

    it('the agent size fits inside 1280x800 and keeps the aspect', () => {
        expect(agentScreenSize({ width: 1024, height: 768 })).toEqual({ width: 1024, height: 768 })
        expect(agentScreenSize({ width: 1280, height: 800 })).toEqual({ width: 1280, height: 800 })
        expect(agentScreenSize({ width: 1280, height: 880 })).toEqual({ width: 1164, height: 800 })
        expect(agentScreenSize({ width: 1600, height: 1000 })).toEqual({ width: 1280, height: 800 })
        expect(agentScreenSize({ width: 1600, height: 1200 })).toEqual({ width: 1067, height: 800 })
        expect(agentScreenSize({ width: 1024, height: 640 })).toEqual({ width: 1024, height: 640 })
    })

    it('1024x768: no scaling, no size line', async () => {
        const { run, commands } = setup({
            redis: fakeRedis(liveScreen()),
            size: () => '1024 768\n1024x768 tab 1\n',
        })
        const result = await run({ action: 'left_click', x: 1023, y: 767 })
        expect(commands[0]).toBe('DISPLAY=:0 timeout 30 xdotool mousemove --sync 1023 767 click 1')
        expect(shotCommand(commands)).toContain('import -window root -quality 80 jpeg:')
        expect(result.text).toBe('Clicked at 1023, 767.')
    })

    it('1280x880: the screenshot is 1164x800 and points scale back up', async () => {
        const { run, commands, events } = setup({
            redis: fakeRedis(liveScreen({ size: { width: 1280, height: 880, source: 'tab' } })),
            size: () => '1280 880\n1280x880 tab 1\n',
        })
        const shot = await run({ action: 'screenshot' })
        expect(shot.text).toBe('Took a screenshot. The screen is 1164x800.')
        expect(shotCommand(commands)).toContain('import -window root -resize 1164x800! -quality 80')

        const click = await run({ action: 'left_click', x: 582, y: 400 })
        expect(commands).toContain('DISPLAY=:0 timeout 30 xdotool mousemove --sync 640 440 click 1')
        expect(click.text).toBe('Clicked at 582, 400. The screen is 1164x800.')
        // the Computer tab draws the pointer in real screen pixels
        expect(events.at(-1)).toMatchObject({
            x: 640,
            y: 440,
            screenWidth: 1280,
            screenHeight: 880,
        })

        await run({ action: 'left_click', x: 1163, y: 799 })
        expect(commands).toContain(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 1279 879 click 1'
        )
        // past the edge of the screenshot: the last pixel of the screen
        await run({ action: 'move', x: 5000, y: 5000 })
        expect(commands).toContain('DISPLAY=:0 timeout 30 xdotool mousemove --sync 1279 879')
    })

    it('1600x1000: the screenshot is 1280x800, a drag maps both ends', async () => {
        const { run, commands } = setup({
            redis: fakeRedis(liveScreen({ size: { width: 1600, height: 1000, source: 'user' } })),
            size: () => '1600 1000\n1600x1000 user 1\n',
        })
        const result = await run({ action: 'drag', x: 640, y: 400, to_x: 1279, to_y: 799 })
        expect(commands[0]).toBe(
            'DISPLAY=:0 timeout 30 xdotool mousemove --sync 800 500 mousedown 1 sleep 0.1 mousemove --sync 1599 999 sleep 0.1 mouseup 1'
        )
        expect(shotCommand(commands)).toContain('-resize 1280x800!')
        expect(result.text).toBe('Dragged from 640, 400 to 1279, 799. The screen is 1280x800.')
    })

    it('the map is a pure function too', () => {
        const plan = planComputerStep(
            { action: 'scroll', x: 100, y: 100, direction: 'down' },
            screenMapFor({ width: 1600, height: 1000 })
        )
        if ('error' in plan) throw new Error(plan.error)
        expect(plan.command).toContain('mousemove --sync 125 125 click --repeat 3')
        expect(plan.pointer).toEqual({ x: 125, y: 125 })
        expect(
            toRealScreenPoint(
                { x: 0, y: 0 },
                { width: 1600, height: 1000 },
                { width: 1280, height: 800 }
            )
        ).toEqual({ x: 0, y: 0 })
    })

    it('the error names the size the agent sees', () => {
        const plan = planComputerStep(
            { action: 'left_click' },
            screenMapFor({ width: 1280, height: 880 })
        )
        expect(plan).toEqual({
            error: 'Error: give "x" and "y" (screen pixels, 0-1163 and 0-799) for left_click.',
        })
    })

    it('reads the real size each action: Redis only fills in when the screen cannot say', async () => {
        let real = '1024 768'
        const redis = fakeRedis(liveScreen({ size: { width: 1280, height: 800, source: 'tab' } }))
        const { run, commands, sizeReads, events } = setup({
            redis,
            size: () => `${real}\n`,
        })
        // Redis says 1280x800, the screen says 1024x768: the screen wins, and Redis learns it
        const first = await run({ action: 'screenshot' })
        expect(first.text).toBe('Took a screenshot.')
        expect(JSON.parse(redis.values[screenKeys.size(SESSION)]!)).toMatchObject({
            width: 1024,
            height: 768,
            source: 'user',
        })
        expect(events.filter((event) => event.type === 'ScreenSize')).toEqual([
            { type: 'ScreenSize', sessionId: SESSION, width: 1024, height: 768, source: 'user' },
        ])

        real = ''
        const second = await run({ action: 'screenshot' })
        expect(second.text).toBe('Took a screenshot.')
        expect(sizeReads).toHaveLength(2)
        expect(commands.filter((command) => command.includes('-resize'))).toEqual([])
    })

    it("a size set on the desktop is saved as the user's, with the ScreenSize event", async () => {
        const redis = fakeRedis(liveScreen())
        const { run, events } = setup({
            redis,
            size: () => '1280 800\n1280x800 user 1765630000000\n',
        })
        await run({ action: 'screenshot' })
        expect(JSON.parse(redis.values[screenKeys.size(SESSION)]!)).toMatchObject({
            width: 1280,
            height: 800,
            source: 'user',
        })
        expect(events[0]).toEqual({
            type: 'ScreenSize',
            sessionId: SESSION,
            width: 1280,
            height: 800,
            source: 'user',
        })
        // the same size next time: nothing more to tell
        await run({ action: 'screenshot' })
        expect(events.filter((event) => event.type === 'ScreenSize')).toHaveLength(1)
    })

    it('a point given before the screen changed size is not used', async () => {
        let real = '1024 768'
        const { run, commands } = setup({ redis: fakeRedis(liveScreen()), size: () => `${real}\n` })
        await run({ action: 'screenshot' })
        real = '1600 1000'
        const result = await run({ action: 'left_click', x: 500, y: 300 })
        expect(commands.some((command) => command.includes('click 1'))).toBe(false)
        expect(result.text).toBe(
            'The screen changed size since your last screenshot: it is now 1280x800. Nothing was done; find the point again on this screenshot.'
        )
        expect(result.images).toHaveLength(1)
        // with the new screenshot seen, the next point is used
        await run({ action: 'left_click', x: 640, y: 400 })
        expect(commands).toContain('DISPLAY=:0 timeout 30 xdotool mousemove --sync 800 500 click 1')
        // typing has no point: a size change does not stop it
        real = '1024 768'
        await run({ action: 'type', text: 'hi' })
        expect(commands).toContain("DISPLAY=:0 timeout 30 xdotool type --delay 12 -- 'hi'")
    })

    it('reads xdotool and the size file', () => {
        expect(parseSizeReading('1280 880\n1280x880 tab 1\n')).toEqual({
            size: { width: 1280, height: 880 },
            source: 'tab',
        })
        // the file is of another size: someone else changed it
        expect(parseSizeReading('1600 1000\n1280x880 tab 1\n')).toEqual({
            size: { width: 1600, height: 1000 },
            source: 'user',
        })
        expect(parseSizeReading('1024 768\n')).toEqual({
            size: { width: 1024, height: 768 },
            source: 'user',
        })
        expect(parseSizeReading('')).toBeNull()
        expect(parseSizeReading('Error: no display')).toBeNull()
    })
})

describe('the screen wakes before each step (DT10-A)', () => {
    it('a live screen costs no start; a sleeping one (no state) starts again', async () => {
        const redis = fakeRedis(liveScreen())
        const { run, ensureScreen } = setup({ redis })
        await run({ action: 'screenshot' })
        expect(ensureScreen).not.toHaveBeenCalled()

        // the screen went to sleep: its state is gone
        delete redis.values[screenKeys.state(SESSION)]
        await run({ action: 'screenshot' })
        expect(ensureScreen).toHaveBeenCalledTimes(1)
    })

    it('browser steps start a sleeping screen again, and a live one costs nothing', async () => {
        const redis = fakeRedis(liveScreen())
        const ensureScreen = mock(async () => undefined)
        const adapter = new RemotePlatformAdapter('vm-3', {
            sessionId: SESSION,
            redisClient: redis,
            ensureScreen,
        })
        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'DECEMBER_BROWSER_RESULT:{"success":true,"action":"click","output":"ok"}\n',
        })) as any

        await adapter.browser.action!({ action: 'click', selector: '#a' })
        await adapter.browser.action!({ action: 'click', selector: '#b' })
        expect(ensureScreen).not.toHaveBeenCalled()

        delete redis.values[screenKeys.state(SESSION)]
        await adapter.browser.action!({ action: 'click', selector: '#c' })
        await adapter.browser.navigate('http://localhost:3000')
        // no state written by the fake start: each step tries again
        expect(ensureScreen).toHaveBeenCalledTimes(2)
    })

    it('a screen that cannot start is not tried again in the run: the browser runs headless', async () => {
        const redis = fakeRedis()
        const ensureScreen = mock(async () => {
            throw new Error('this computer has no screen')
        })
        const adapter = new RemotePlatformAdapter('vm-4', {
            sessionId: SESSION,
            redisClient: redis,
            ensureScreen,
        })
        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'DECEMBER_BROWSER_RESULT:{"success":true,"action":"click","output":"ok"}\n',
        })) as any
        const first = await adapter.browser.action!({ action: 'click', selector: '#a' })
        const second = await adapter.browser.action!({ action: 'click', selector: '#b' })
        expect(first.output).toBe('ok')
        expect(second.output).toBe('ok')
        expect(ensureScreen).toHaveBeenCalledTimes(1)
    })
})
