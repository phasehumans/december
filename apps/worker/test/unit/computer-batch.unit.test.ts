import { screenKeys } from '@december/shared'
import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { DEFAULT_COMPUTER_SPEED, readComputerSpeed } from '../../src/computer-speed'
import { COMPUTER_PROMPT_LINE, createComputerTool } from '../../src/computer-tool'
import { END_WAIT_MS, createStepQueue, reportedBeforeEnd } from '../../src/step-queue'

import { fakeScreen } from './computer-fake-screen'

import type { ComputerToolDeps } from '../../src/computer-tool'

const SESSION = 'sess-batch-1'
const SHOT = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9])

const setup = (
    options: Parameters<typeof fakeScreen>[0] = {},
    deps: Partial<ComputerToolDeps> = {}
) => {
    const screen = fakeScreen({ shot: SHOT, ...options })
    const events: Array<Record<string, unknown>> = []
    const reads: string[] = []
    const tool = createComputerTool({
        sessionId: SESSION,
        exec: screen.exec,
        readBytes: async (path) => {
            reads.push(path)
            return new Uint8Array([1, 2])
        },
        ensureScreen: async () => undefined,
        publish: async (event) => {
            events.push(event)
        },
        ...deps,
    })
    const run = (input: unknown) =>
        tool.execute(input as any, { toolCallId: 'call-9' } as any) as any
    return { ...screen, tool, run, events, reads }
}

afterEach(() => {
    mock.restore()
})

const FORM = [
    { action: 'left_click', x: 10, y: 20 },
    { action: 'type', text: 'hello' },
    { action: 'key', keys: 'Return' },
]

describe('actions: several in one call', () => {
    it('one command, one screenshot, one step for each action with the picture on the last', async () => {
        const { run, tool, scripts, commands, events } = setup()
        const result = await run({ actions: FORM })
        await tool.drainSteps()
        expect(scripts).toHaveLength(1)
        expect(commands).toHaveLength(4)
        expect(result.text).toBe(
            "Ran 3 of 3 actions: Clicked at 10, 20. Typed 'hello'. Pressed Return."
        )
        expect(result.images).toHaveLength(1)
        expect(events.map((event) => [event.action, event.hasPicture, event.x])).toEqual([
            ['left_click', false, 10],
            ['type', false, undefined],
            ['key', true, undefined],
        ])
        expect(events.every((event) => event.toolCallId === 'call-9')).toBe(true)
        const times = events.map((event) => event.at as number)
        expect(times).toEqual([...times].sort((a, b) => a - b))
        expect(new Set(times).size).toBe(3)
    })

    it('stops at a failure and says what ran', async () => {
        const { run, tool, events } = setup({ failOn: 'type' })
        const result = await run({ actions: FORM })
        await tool.drainSteps()
        expect(result.text).toBe(
            "Ran 1 of 3 actions: Clicked at 10, 20. Stopped at action 2 of 3 (Typed 'hello'): it failed: xdotool: no display. 1 action after it did not run."
        )
        expect(result.images).toHaveLength(1)
        expect(events.map((event) => [event.action, event.hasPicture])).toEqual([
            ['left_click', true],
        ])
    })

    it('stops at a check that does not hold', async () => {
        const { run } = setup({ failCheckAt: 0 })
        const result = await run({
            actions: [{ ...FORM[0], check: { title_contains: 'Open' } }, FORM[1], FORM[2]],
        })
        expect(result.text).toBe(
            'Ran 1 of 3 actions: Clicked at 10, 20. Stopped after action 1 of 3: its check failed: the title of the active window is "Untitled 1", without "Open". 2 actions after it did not run.'
        )
    })

    it('stops when the size changes, and the picture is of the new size', async () => {
        const { run, scripts, commands } = setup({
            resizeAfter: { index: 0, size: '1600 1000' },
        })
        const result = await run({ actions: FORM })
        expect(scripts).toHaveLength(2)
        expect(commands.at(-1)).toContain('-resize 1280x800!')
        expect(commands.some((command) => command.includes('type'))).toBe(false)
        expect(result.text).toBe(
            'Ran 1 of 3 actions: Clicked at 10, 20. Stopped after action 1 of 3: the screen changed size. 2 actions after it did not run. The screen is 1280x800.'
        )
    })

    it('a bad item stops the call before anything runs', async () => {
        const { run, scripts } = setup()
        expect(await run({ actions: [FORM[0]] })).toContain('2 to 8 items')
        expect(await run({ actions: Array(9).fill(FORM[0]) })).toContain('2 to 8 items')
        expect(await run({ actions: 'click' })).toContain('2 to 8 items')
        expect(await run({ actions: [FORM[0], { action: 'left_click' }] })).toStartWith(
            'Error: action 2: give "x" and "y"'
        )
        expect(await run({ actions: [FORM[0], null] })).toStartWith('Error: action 2: "action" is')
        expect(await run({ actions: [{ action: 'screenshot' }, FORM[0]] })).toContain('at the end')
        expect(await run({ actions: [FORM[0], { action: 'stop_recording' }] })).toContain(
            'Call it alone'
        )
        expect(await run({ actions: [{ ...FORM[0], check: {} }, FORM[1]] })).toContain('"check"')
        expect(
            await run({ actions: [{ ...FORM[0], check: { screen: 'blue' } }, FORM[1]] })
        ).toContain('"check"')
        expect(await run({ action: 'screenshot', actions: FORM })).toContain('not both')
        expect(scripts).toHaveLength(0)
        // a model that fills every field
        expect((await run({ action: 'screenshot', actions: [] })).text).toBe('Took a screenshot.')
    })

    it('a secret goes by its $NAME, and its value is in no text', async () => {
        const lines: string[] = []
        spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
            lines.push(args.join(' '))
        })
        const { run, commands } = setup({}, { secretEnvs: { TEST_PW: 'hunter22!' } })
        const result = await run({
            actions: [
                { action: 'type', text: '$TEST_PW' },
                { action: 'type', text: 'hunter22!' },
                { action: 'wait', seconds: 1 },
            ],
        })
        expect(commands[0]).toContain('xdotool type --delay 12 -- "$TEST_PW"')
        expect(commands[2]).toBe('sleep 1')
        expect(result.text).toBe(
            "Ran 3 of 3 actions: Typed $TEST_PW. Typed '$TEST_PW'. Waited 1 s."
        )
        expect(lines.join('\n')).not.toContain('hunter22!')
        expect(lines.join('\n')).not.toContain('TEST_PW')
    })

    it('the prompt tells the agent when to use it', () => {
        expect(COMPUTER_PROMPT_LINE).toContain('in one computer call with actions')
        expect(COMPUTER_PROMPT_LINE).toContain('Send one action when you must look first.')
    })
})

describe('the picture', () => {
    it('is read from its file when the printed one is not whole', async () => {
        const { run, reads } = setup({ shotLine: 'shot 20 5000 /9j/4AAA' })
        const result = await run({ action: 'screenshot' })
        expect(reads).toEqual(['/tmp/december-computer-shot.jpg'])
        expect(result.images[0].data).toBe(Buffer.from([1, 2]).toString('base64'))
    })

    it('a lost sandbox: a screenshot says so, an action throws', async () => {
        const { run } = setup(
            {},
            {
                exec: async () => {
                    throw new Error('the sandbox is not connected')
                },
            }
        )
        expect(await run({ action: 'screenshot' })).toBe(
            'Took a screenshot. The screenshot failed: the sandbox is not connected'
        )
        expect(run({ action: 'left_click', x: 1, y: 1 })).rejects.toThrow('not connected')
    })

    it('a command that ended early is a failed action, not a done one', async () => {
        const { run } = setup({}, { exec: async () => ({ exitCode: 137, output: '' }) })
        expect(await run({ action: 'left_click', x: 1, y: 1 })).toBe(
            'Error: Clicked at 1, 1 failed: the command ended early (exit code 137)'
        )
        expect((await run({ actions: FORM })) as string).toContain('Ran 0 of 3 actions. Stopped')
    })
})

describe('one command for a step', () => {
    it('a second one only when the screen has another size than the saved one', async () => {
        const values: Record<string, string> = {}
        const redis = {
            get: async (key: string) => values[key] ?? null,
            set: async (key: string, value: string) => {
                values[key] = value
            },
        }
        const { run, scripts } = setup({ size: () => '1600 1000\n1600x1000 tab 1' }, { redis })
        await run({ action: 'type', text: 'a' })
        expect(scripts).toHaveLength(2)
        expect(values[screenKeys.size(SESSION)]).toContain('1600')
        await run({ action: 'left_click', x: 5, y: 5 })
        expect(scripts).toHaveLength(3)
    })

    /** the log lines of one call: a report of an earlier test can end late */
    const logLines = () => {
        const lines: unknown[][] = []
        spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
            lines.push(args)
        })
        return (name: string, toolCallId: string) =>
            lines
                .filter((line) => line[0] === `[ComputerTool] ${name}`)
                .map((line) => JSON.parse(line[1] as string))
                .filter((line) => line.toolCallId === toolCallId)
    }

    it('logs the times of the parts', async () => {
        const of = logLines()
        const { tool } = setup()
        await tool.execute({ action: 'left_click', x: 1, y: 1 }, { toolCallId: 'call-t1' } as any)
        expect(of('step', 'call-t1')).toEqual([
            {
                sessionId: SESSION,
                toolCallId: 'call-t1',
                action: 'left_click',
                sizeMs: 3,
                actionMs: 5,
                settleMs: 80,
                captureMs: 20,
                readMs: expect.any(Number),
                execMs: expect.any(Number),
                pictureBytes: SHOT.byteLength,
                pictureWidth: 1024,
                pictureHeight: 768,
                totalMs: expect.any(Number),
                commands: 1,
            },
        ])
        // the report ends after the result: its time has its own line
        expect(of('report', 'call-t1')).toEqual([])
        await tool.drainSteps()
        expect(of('report', 'call-t1')).toEqual([
            {
                sessionId: SESSION,
                toolCallId: 'call-t1',
                steps: 1,
                waitMs: expect.any(Number),
                reportMs: expect.any(Number),
            },
        ])
    })

    it('the time of the sandbox command and of a slow report are measured', async () => {
        const of = logLines()
        const screen = fakeScreen({ shot: SHOT })
        const { tool } = setup(
            {},
            {
                exec: async (command) => {
                    await Bun.sleep(30)
                    return screen.exec(command)
                },
                publish: async () => {
                    await Bun.sleep(30)
                },
            }
        )
        await tool.execute({ actions: FORM } as any, { toolCallId: 'call-t2' } as any)
        await tool.execute({ action: 'key', keys: 'Return' }, { toolCallId: 'call-t3' } as any)
        await tool.drainSteps()
        const [batch] = of('step', 'call-t2')
        expect(batch.execMs).toBeGreaterThanOrEqual(25)
        expect(batch.totalMs).toBeGreaterThanOrEqual(batch.execMs)
        expect(batch).toMatchObject({ action: 'batch', sizeMs: 3, actionMs: 15, settleMs: 240 })
        expect(of('step', 'call-t3')[0]).toMatchObject({
            action: 'key',
            actionMs: 5,
            settleMs: 80,
        })
        // three reports of 30 ms each, one after the other
        const [first] = of('report', 'call-t2')
        expect(first.steps).toBe(3)
        expect(first.reportMs).toBeGreaterThanOrEqual(75)
        // the report of the second call waited behind those of the first
        const [second] = of('report', 'call-t3')
        expect(second.steps).toBe(1)
        expect(second.waitMs).toBeGreaterThanOrEqual(25)
    })

    it('gives the numbers to the tracer of the call, and the model reads none of them', async () => {
        spyOn(console, 'log').mockImplementation(() => {})
        const { tool } = setup()
        const timings: Array<Record<string, number>> = []
        const result = (await tool.execute({ action: 'left_click', x: 1, y: 1 }, {
            toolCallId: 'call-9',
            onTiming: (parts: Record<string, number>) => timings.push(parts),
        } as any)) as any
        expect(timings).toEqual([
            {
                sizeMs: 3,
                actionMs: 5,
                settleMs: 80,
                captureMs: 20,
                readMs: expect.any(Number),
                execMs: expect.any(Number),
                pictureBytes: SHOT.byteLength,
                pictureWidth: 1024,
                pictureHeight: 768,
                totalMs: expect.any(Number),
                commands: 1,
            },
        ])
        expect(Object.keys(result).sort()).toEqual(['images', 'text'])
        expect(result.text).toBe('Clicked at 1, 1.')
    })

    it('a failed action is timed too, with no picture', async () => {
        spyOn(console, 'log').mockImplementation(() => {})
        const { tool } = setup({ failOn: 'click' })
        const timings: Array<Record<string, number>> = []
        const result = await tool.execute({ action: 'left_click', x: 1, y: 1 }, {
            onTiming: (parts: Record<string, number>) => timings.push(parts),
        } as any)
        expect(result).toStartWith('Error: Clicked at 1, 1 failed')
        expect(timings).toHaveLength(1)
        expect(timings[0]).toMatchObject({ actionMs: 0, pictureBytes: 0, commands: 1 })
    })
})

describe('steps are reported in the background', () => {
    it('the result does not wait; the order stays; drain waits for the last one', async () => {
        const seen: unknown[] = []
        let release = () => {}
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        const { run, tool } = setup(
            {},
            {
                publish: async (event) => {
                    if (seen.length === 0) await gate
                    seen.push(event.label)
                },
            }
        )
        await run({ action: 'type', text: 'one' })
        await run({ action: 'type', text: 'two' })
        expect(seen).toEqual([])
        let isDrained = false
        const drained = tool.drainSteps().then(() => {
            isDrained = true
        })
        await Bun.sleep(5)
        expect(isDrained).toBe(false)
        release()
        await drained
        expect(seen).toEqual(["Typed 'one'", "Typed 'two'"])
    })

    it('a report that fails is logged, and the action and the next report go on', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        let calls = 0
        const { run, tool } = setup(
            {},
            {
                publish: async () => {
                    calls += 1
                    if (calls === 1) throw new Error('redis is away')
                },
            }
        )
        expect((await run({ action: 'type', text: 'one' })).text).toBe("Typed 'one'.")
        await run({ action: 'type', text: 'two' })
        await tool.drainSteps()
        expect(calls).toBe(2)
        expect(warn.mock.calls.some((call) => call.includes('redis is away'))).toBe(true)
    })

    it('the queue goes on after a task that throws, and drain has a limit', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        const queue = createStepQueue('Test')
        const done: number[] = []
        queue.add(async () => {
            throw new Error('no')
        })
        queue.add(async () => {
            done.push(2)
        })
        await queue.drain()
        expect(done).toEqual([2])
        queue.add(() => new Promise(() => {}))
        await queue.drain(20)
        expect(warn.mock.calls.at(-1)?.[0]).toContain('did not end in time')
    })
})

describe('the end of a run waits for the steps', () => {
    /** a tool whose reports wait at a gate, and the labels that reached the tab */
    const gated = () => {
        const seen: unknown[] = []
        let release = () => {}
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        const { run, tool } = setup(
            {},
            {
                publish: async (event) => {
                    await gate
                    seen.push(event.label)
                },
            }
        )
        return { run, tool, seen, release }
    }
    async function* loop(events: Array<Record<string, unknown>>) {
        yield* events
    }
    /** the events that came out, in order, with the steps that were in the tab by then */
    const read = async (
        events: AsyncIterable<Record<string, unknown>>,
        seen: unknown[],
        out: Array<[unknown, number]>
    ) => {
        for await (const event of events) out.push([event.type, seen.length])
    }

    it('the last step is in the tab before the chat hears of the end', async () => {
        const { run, tool, seen, release } = gated()
        await run({ action: 'type', text: 'one' })
        await run({ action: 'type', text: 'last' })
        const out: Array<[unknown, number]> = []
        const done = read(
            reportedBeforeEnd({
                events: loop([{ type: 'TurnEnd' }, { type: 'AgentEnd' }]),
                drain: (maxMs) => tool.drainSteps(maxMs),
            }),
            seen,
            out
        )
        await Bun.sleep(10)
        // the events before the end do not wait
        expect(out).toEqual([['TurnEnd', 0]])
        release()
        await done
        expect(out).toEqual([
            ['TurnEnd', 0],
            ['AgentEnd', 2],
        ])
        expect(seen).toEqual(["Typed 'one'", "Typed 'last'"])
    })

    it('a stopped run ends at once, and the close of the run still waits', async () => {
        const { run, tool, seen, release } = gated()
        await run({ action: 'type', text: 'last' })
        const out: Array<[unknown, number]> = []
        await read(
            reportedBeforeEnd({
                events: loop([{ type: 'AgentInterrupt' }, { type: 'AgentEnd', stopped: true }]),
                drain: (maxMs) => tool.drainSteps(maxMs),
            }),
            seen,
            out
        )
        expect(out).toEqual([
            ['AgentInterrupt', 0],
            ['AgentEnd', 0],
        ])
        release()
        await tool.drainSteps()
        expect(seen).toEqual(["Typed 'last'"])
    })

    it('a report that hangs holds the end for the limit only', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        const { run, tool, seen } = gated()
        await run({ action: 'type', text: 'stuck' })
        const waits: number[] = []
        const out: Array<[unknown, number]> = []
        await read(
            reportedBeforeEnd({
                events: loop([{ type: 'AgentError', error: 'no' }, { type: 'AgentEnd' }]),
                drain: (maxMs) => {
                    waits.push(maxMs)
                    return tool.drainSteps(20)
                },
            }),
            seen,
            out
        )
        expect(waits).toEqual([END_WAIT_MS])
        expect(out.map(([type]) => type)).toEqual(['AgentError', 'AgentEnd'])
        expect(warn.mock.calls.at(-1)?.[0]).toContain('did not end in time')
    })

    it('a reader that leaves early closes the loop under it', async () => {
        let closed = false
        async function* events() {
            try {
                yield { type: 'TurnStart' }
                yield { type: 'AgentEnd' }
            } finally {
                closed = true
            }
        }
        for await (const event of reportedBeforeEnd({ events: events(), drain: async () => {} })) {
            if (event.type === 'TurnStart') break
        }
        expect(closed).toBe(true)
    })
})

describe('the switches of the tool', () => {
    it('with no switch a step is as before: still settle, quality 80, import, actions on', async () => {
        expect(readComputerSpeed({})).toEqual(DEFAULT_COMPUTER_SPEED)
        const { run, scripts, tool } = setup()
        await run({ action: 'left_click', x: 10, y: 20 })
        expect(scripts[0]).toContain('_dec_settle 400')
        expect(scripts[0]).toContain('-quality 80 jpeg:')
        expect(scripts[0]).not.toContain('_dec_tool')
        expect((tool.inputSchema as any).properties.actions).toBeDefined()
    })

    it('reads them from the environment, and leaves out a value it does not know', () => {
        expect(
            readComputerSpeed({
                COMPUTER_SETTLE: 'fixed',
                COMPUTER_JPEG_QUALITY: '60',
                COMPUTER_SCREENSHOT_TOOL: 'ffmpeg',
            })
        ).toEqual({ settle: 'fixed', quality: 60, screenshotTool: 'ffmpeg', batch: true })
        expect(
            readComputerSpeed({
                COMPUTER_SETTLE: 'never',
                COMPUTER_JPEG_QUALITY: '5',
                COMPUTER_SCREENSHOT_TOOL: 'rm -rf /',
            })
        ).toEqual(DEFAULT_COMPUTER_SPEED)
    })

    it('they reach the command of the step', async () => {
        const { run, scripts } = setup(
            {},
            { speed: { settle: 'fixed', quality: 60, screenshotTool: 'ffmpeg' } }
        )
        await run({ action: 'left_click', x: 10, y: 20 })
        expect(scripts[0]).toContain('_dec_pause 400')
        expect(scripts[0]).not.toContain('_dec_settle 400')
        expect(scripts[0]).toContain('-quality 60 jpeg:')
        expect(scripts[0]).toContain('command -v ffmpeg')
    })

    it('says when import took the picture in place of the faster program', async () => {
        const timings: Array<Record<string, number>> = []
        const { tool } = setup({}, { speed: { screenshotTool: 'maim' } })
        await tool.execute({ action: 'screenshot' }, {
            toolCallId: 'call-1',
            onTiming: (parts: Record<string, number>) => timings.push(parts),
        } as any)
        expect(timings[0]!.shotFallback).toBe(1)
    })

    it('with actions off the tool takes one action a call', async () => {
        const { run, scripts, tool } = setup({}, { speed: { batch: false } })
        expect((tool.inputSchema as any).properties.actions).toBeUndefined()
        expect((tool.inputSchema as any).properties.action).toBeDefined()
        expect(tool.description).not.toContain('actions runs')
        expect(await run({ actions: FORM })).toBe('Error: "actions" is off. Give one "action".')
        expect(scripts).toEqual([])
        const single = await run({ action: 'left_click', x: 10, y: 20 })
        expect(single.text).toBe('Clicked at 10, 20.')
    })
})
