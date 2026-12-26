import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { DEFAULT_COMPUTER_SPEED } from '../../src/computer-speed'
import { parseBenchArgs, runFileName } from '../../src/screen-bench/args'
import { benchSandbox, screenStarter } from '../../src/screen-bench/computer'
import {
    benchMarkdown,
    compareMarkdown,
    compareRuns,
    median,
    preflightMarkdown,
    summarize,
} from '../../src/screen-bench/report'
import {
    preflightScreenBench,
    runScreenBench,
    stepFromTiming,
    usageCostUsd,
} from '../../src/screen-bench/runner'
import {
    BENCH_DIR,
    CLEANUP_COMMAND,
    SCREEN_TASKS,
    SERVER_START_COMMAND,
} from '../../src/screen-bench/tasks'

import { fakeScreen, isScreenScript } from './computer-fake-screen'

import type { ComputerSpeed } from '../../src/computer-speed'
import type { ScreenTask } from '../../src/screen-bench/tasks'
import type { BenchRun } from '../../src/screen-bench/types'
import type { LLMProvider } from '@december/providers'

const MODEL = 'claude-3-7-sonnet'

const task = (id: string, extra: Partial<ScreenTask> = {}): ScreenTask => ({
    id,
    about: 'a test task',
    prompt: `do ${id}`,
    setup: `SETUP ${id}`,
    check: `CHECK ${id}`,
    solve: `SOLVE ${id}`,
    ...extra,
})

/**
 * A sandbox with no screen: the script of the computer tool is answered as the real one
 * answers, and a check passes once a click reached the screen (or the task was solved).
 */
const fakeSandbox = (options: { failSetup?: string; passBefore?: boolean } = {}) => {
    const screen = fakeScreen()
    const other: string[] = []
    let solved = false
    const sandbox = {
        exec: async (command: string) => {
            if (isScreenScript(command)) return screen.exec(command)
            other.push(command)
            if (command === CLEANUP_COMMAND) {
                screen.commands.length = 0
                solved = false
                return { exitCode: 0, output: '' }
            }
            if (command.startsWith('SETUP')) {
                return command === options.failSetup
                    ? { exitCode: 1, output: 'no window: notes.txt\n' }
                    : { exitCode: 0, output: '' }
            }
            if (command.startsWith('SOLVE')) {
                solved = true
                return { exitCode: 0, output: '' }
            }
            if (command.startsWith('CHECK')) {
                const clicked = screen.commands.some((line) => line.includes('click 1'))
                return { exitCode: options.passBefore || solved || clicked ? 0 : 1, output: '' }
            }
            return { exitCode: 0, output: '' }
        },
        readBytes: async () => new Uint8Array([1, 2]),
    }
    return { sandbox, screen, other }
}

type Turn = { input?: unknown; promptTokens?: number; cacheRead?: number }

/** a model that sends one computer call a turn, then answers; each turn reports its tokens */
const scriptedModel = (turns: Turn[]) => {
    let call = 0
    let calls = 0
    const tools: unknown[] = []
    const prompts: string[] = []
    const llm: LLMProvider = {
        id: 'anthropic',
        stream: async function* (_messages, toolList, systemPrompt) {
            calls += 1
            tools.push(toolList)
            prompts.push(String(systemPrompt))
            const turn = turns[call++ % turns.length]!
            if (turn.input) {
                yield {
                    type: 'tool_call',
                    toolCall: {
                        id: `call_${calls}`,
                        name: 'computer',
                        input: JSON.stringify(turn.input),
                    },
                }
            } else {
                yield { type: 'text', text: 'Done.' }
            }
            yield {
                type: 'usage',
                promptTokens: turn.promptTokens ?? 1000,
                completionTokens: 100,
                cacheReadInputTokens: turn.cacheRead ?? 0,
                promptTokensExcludeCache: true,
            }
        },
    }
    return { llm, tools, prompts, calls: () => calls }
}

const CLICK_RUN: Turn[] = [
    { input: { action: 'screenshot' } },
    {
        input: {
            actions: [
                { action: 'left_click', x: 10, y: 20 },
                { action: 'type', text: 'hello' },
            ],
        },
    },
    {},
]

const options = (extra: Record<string, unknown> = {}) => ({
    llm: scriptedModel(CLICK_RUN).llm,
    model: MODEL,
    provider: 'anthropic',
    template: 'december-dev',
    costLimitUsd: 5,
    now: () => new Date('2026-12-25T10:00:00.000Z'),
    ...extra,
})

const depsFor = (
    sandbox: ReturnType<typeof fakeSandbox>['sandbox'],
    speed?: Partial<ComputerSpeed>
) => ({
    sandbox,
    ensureScreen: async () => undefined,
    speed: { ...DEFAULT_COMPUTER_SPEED, ...speed },
})

afterEach(() => {
    mock.restore()
})

const quiet = () => spyOn(console, 'log').mockImplementation(() => {})

describe('the command refuses to cost money without a limit', () => {
    it('no --max-cost is an error, with any other argument', () => {
        for (const argv of [
            [],
            ['--model', MODEL],
            ['--model', MODEL, '--task', 'canvas-buttons'],
        ]) {
            const args = parseBenchArgs(argv)
            expect(args.mode).toBe('error')
            expect((args as { message: string }).message).toContain('--max-cost')
        }
    })

    it('a limit that is no amount above 0 is an error', () => {
        for (const cost of ['0', '-1', 'abc', '', 'Infinity']) {
            expect(parseBenchArgs(['--model', MODEL, '--max-cost', cost]).mode).toBe('error')
        }
    })

    it('a model with no known price is an error: its limit could not hold', () => {
        const args = parseBenchArgs(['--model', 'my-own-model', '--max-cost', '2'])
        expect(args).toEqual({
            mode: 'error',
            message: 'The price of my-own-model is not known, so --max-cost cannot hold.',
        })
    })

    it('the runner itself does not start without a limit', async () => {
        const { sandbox, other } = fakeSandbox()
        const model = scriptedModel(CLICK_RUN)
        for (const costLimitUsd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
            await expect(
                runScreenBench(
                    [task('a')],
                    depsFor(sandbox),
                    options({ llm: model.llm, costLimitUsd }) as never
                )
            ).rejects.toThrow('does not run without a cost limit')
        }
        expect(other).toEqual([])
        expect(model.calls()).toBe(0)
    })

    it('reads the switches, and the limit in dollars', () => {
        const args = parseBenchArgs([
            ...['--model', MODEL, '--max-cost', '2.5', '--label', 'quality 60!'],
            ...['--settle', 'fixed', '--quality', '60', '--screenshot-tool', 'ffmpeg'],
            ...['--actions', 'off', '--task', 'canvas-buttons', '--task', 'editor-settings'],
        ])
        expect(args).toMatchObject({
            mode: 'run',
            model: MODEL,
            provider: 'anthropic',
            costLimitUsd: 2.5,
            label: 'quality-60-',
            speed: { settle: 'fixed', quality: 60, screenshotTool: 'ffmpeg', batch: false },
        })
        expect((args as { tasks: ScreenTask[] }).tasks.map((item) => item.id)).toEqual([
            'editor-settings',
            'canvas-buttons',
        ])
    })

    it('with no switch a run uses the tool as it is', () => {
        const args = parseBenchArgs(['--model', MODEL, '--max-cost', '1'])
        expect(args).toMatchObject({ mode: 'run', speed: DEFAULT_COMPUTER_SPEED })
        expect((args as { tasks: ScreenTask[] }).tasks).toHaveLength(SCREEN_TASKS.length)
    })

    it('refuses a switch value it does not know, and a task it does not have', () => {
        const base = ['--model', MODEL, '--max-cost', '1']
        for (const extra of [
            ['--settle', 'never'],
            ['--quality', '5'],
            ['--screenshot-tool', 'xwd'],
            ['--actions', 'maybe'],
            ['--task', 'nothing'],
            ['--provider', 'other'],
            ['--max-turns', '0'],
            ['stray'],
        ]) {
            expect(parseBenchArgs([...base, ...extra]).mode).toBe('error')
        }
    })

    it('the run without a model and the compare need no limit', () => {
        expect(parseBenchArgs(['--no-model'])).toMatchObject({ mode: 'preflight', costLimitUsd: 0 })
        expect(parseBenchArgs(['--compare', 'a.json', 'b.json'])).toEqual({
            mode: 'compare',
            first: 'a.json',
            second: 'b.json',
        })
        expect(parseBenchArgs(['--compare', 'a.json']).mode).toBe('error')
    })
})

describe('the price of a model call', () => {
    it('is in dollars: a million input tokens cost the input price of the model', () => {
        expect(usageCostUsd(MODEL, { promptTokens: 1_000_000, completionTokens: 0 })).toBeCloseTo(
            3,
            6
        )
        expect(usageCostUsd(MODEL, { promptTokens: 0, completionTokens: 1_000_000 })).toBeCloseTo(
            15,
            6
        )
    })
})

describe('a run with a fake computer and a fake model', () => {
    it('records pass, steps, time, tokens, cost and the three numbers of each step', async () => {
        quiet()
        const { sandbox, other } = fakeSandbox()
        const run = await runScreenBench([task('a')], depsFor(sandbox), options())
        expect(run).toMatchObject({
            version: 1,
            startedAt: '2026-12-25T10:00:00.000Z',
            model: MODEL,
            template: 'december-dev',
            speed: DEFAULT_COMPUTER_SPEED,
            costLimitUsd: 5,
            notRun: [],
        })
        const [result] = run.tasks
        expect(result).toMatchObject({
            id: 'a',
            passed: true,
            steps: 2,
            turns: 3,
            inputTokens: 3000,
            outputTokens: 300,
        })
        expect(result!.reason).toBeUndefined()
        // 3 calls of 1000 input and 100 output tokens at $3 and $15 a million
        expect(result!.costUsd).toBeCloseTo(0.0135, 6)
        expect(run.costUsd).toBeCloseTo(0.0135, 6)

        const [look, batch] = result!.stepList
        // the fake screen says 5 ms for each action and 80 ms for its settle, also for a look
        expect(look).toMatchObject({
            action: 'screenshot',
            actions: 1,
            stableMs: 85,
            failed: false,
        })
        expect(look!.pictureBytes).toBe(5)
        // a 1024x768 picture: 1024 * 768 / 750
        expect(look!.pictureTokens).toBe(1049)
        expect(look!.captureSendMs).toBeGreaterThanOrEqual(20)
        expect(batch).toMatchObject({ action: 'batch', actions: 2, stableMs: 170 })
        expect(batch!.parts).toMatchObject({
            actionMs: 10,
            settleMs: 160,
            captureMs: 20,
            commands: 1,
        })
        expect(result!.stableMs).toBe(255)
        expect(result!.pictureTokens).toBe(2098)
        for (const step of result!.stepList) expect(step.modelMs).toBeGreaterThanOrEqual(0)

        // the order in the sandbox: clean, set up, the steps, the check, clean
        expect(other).toEqual([CLEANUP_COMMAND, 'SETUP a', 'CHECK a', CLEANUP_COMMAND])
    })

    it('a task whose check does not pass fails, with the reason', async () => {
        quiet()
        const { sandbox } = fakeSandbox()
        const model = scriptedModel([{ input: { action: 'screenshot' } }, {}])
        const run = await runScreenBench([task('a')], depsFor(sandbox), options({ llm: model.llm }))
        expect(run.tasks[0]).toMatchObject({
            passed: false,
            reason: 'the check did not pass',
            steps: 1,
        })
    })

    it('a setup that fails is a failed task, and the model is not called', async () => {
        const { sandbox } = fakeSandbox({ failSetup: 'SETUP a' })
        const model = scriptedModel(CLICK_RUN)
        const run = await runScreenBench([task('a')], depsFor(sandbox), options({ llm: model.llm }))
        expect(run.tasks[0]).toMatchObject({
            passed: false,
            reason: 'the setup failed: no window: notes.txt',
            steps: 0,
        })
        expect(model.calls()).toBe(0)
    })

    it('stops at the cost limit, does not pass that task and starts no other', async () => {
        quiet()
        const { sandbox, other } = fakeSandbox()
        // each call: 100 000 input tokens = $0.30 and 100 output tokens
        const model = scriptedModel(CLICK_RUN.map((turn) => ({ ...turn, promptTokens: 100_000 })))
        const run = await runScreenBench(
            [task('a'), task('b'), task('c')],
            depsFor(sandbox),
            options({ llm: model.llm, costLimitUsd: 0.5 })
        )
        expect(run.tasks).toHaveLength(1)
        expect(run.tasks[0]).toMatchObject({ passed: false, reason: 'it reached the cost limit' })
        expect(model.calls()).toBe(2)
        expect(run.costUsd).toBeGreaterThanOrEqual(0.5)
        expect(run.costUsd).toBeLessThan(0.7)
        expect(run.notRun).toEqual(['b', 'c'])
        expect(other.filter((command) => command.startsWith('SETUP'))).toEqual(['SETUP a'])
        expect(benchMarkdown(run)).toContain('Not run, the cost limit was reached: b, c.')
    })

    it('a task that ends before the limit leaves the rest of it to the next task', async () => {
        quiet()
        const { sandbox } = fakeSandbox()
        const run = await runScreenBench(
            [task('a'), task('b')],
            depsFor(sandbox),
            options({ costLimitUsd: 0.02 })
        )
        expect(run.tasks.map((item) => item.passed)).toEqual([true, false])
        expect(run.tasks[1]!.reason).toBe('it reached the cost limit')
    })

    it('the switches reach the computer tool and the model', async () => {
        quiet()
        const { sandbox, screen } = fakeSandbox()
        const model = scriptedModel([{ input: { action: 'left_click', x: 1, y: 1 } }, {}])
        const run = await runScreenBench(
            [task('a')],
            depsFor(sandbox, {
                settle: 'fixed',
                quality: 60,
                screenshotTool: 'ffmpeg',
                batch: false,
            }),
            options({ llm: model.llm })
        )
        expect(screen.scripts[0]).toContain('_dec_pause 400')
        expect(screen.scripts[0]).toContain('-quality 60 jpeg:')
        expect(screen.scripts[0]).toContain('command -v ffmpeg')
        const offered = (model.tools[0] as Array<{ inputSchema: { properties: object } }>)[0]!
        expect(Object.keys(offered.inputSchema.properties)).not.toContain('actions')
        expect(model.prompts[0]).not.toContain('actions')
        expect(run.speed).toMatchObject({ settle: 'fixed', quality: 60, batch: false })
        // the fake computer has no ffmpeg: the report says that import took the pictures
        expect(run.tasks[0]!.stepList[0]!.shotFallback).toBe(true)
        expect(benchMarkdown(run)).toContain('In 1 steps import took the picture')
    })

    it('with actions on, the model is told when to use them', async () => {
        quiet()
        const { sandbox } = fakeSandbox()
        const model = scriptedModel(CLICK_RUN)
        await runScreenBench([task('a')], depsFor(sandbox), options({ llm: model.llm }))
        expect(model.prompts[0]).toContain('in one computer call with actions')
    })
})

describe('the three numbers of a step', () => {
    it('come from the parts the tool measured', () => {
        const step = stepFromTiming({
            input: '{"action":"left_click","x":1,"y":2}',
            modelMs: 2100,
            toolMs: 700,
            failed: false,
            timing: {
                sizeMs: 10,
                actionMs: 30,
                settleMs: 120,
                captureMs: 200,
                execMs: 600,
                readMs: 0,
                pictureBytes: 90_000,
                pictureWidth: 1280,
                pictureHeight: 800,
                totalMs: 640,
            },
        })
        expect(step).toMatchObject({
            action: 'left_click',
            modelMs: 2100,
            stableMs: 150,
            // 600 ms in the command, less the size read and the 150 ms to the still screen
            captureSendMs: 440,
            pictureBytes: 90_000,
            pictureTokens: 1366,
            shotFallback: false,
        })
    })

    it('a step with no numbers (a refused input) counts as zeros', () => {
        expect(
            stepFromTiming({ input: 'not json', modelMs: 5, toolMs: 1, failed: true })
        ).toMatchObject({
            action: 'unknown',
            stableMs: 0,
            captureSendMs: 0,
            pictureTokens: 0,
            failed: true,
        })
    })
})

const savedRun = (label: string, tasks: Array<[string, boolean, number, number]>): BenchRun => ({
    version: 1,
    label,
    startedAt: '2026-12-25T10:00:00.000Z',
    model: MODEL,
    provider: 'anthropic',
    template: 'december-dev',
    speed: DEFAULT_COMPUTER_SPEED,
    costLimitUsd: 5,
    costUsd: 0.4,
    notRun: [],
    tasks: tasks.map(([id, passed, seconds, bytes]) => ({
        id,
        passed,
        ...(passed ? {} : { reason: 'the check did not pass' }),
        steps: 2,
        turns: 3,
        seconds,
        modelMs: 4000,
        stableMs: 300,
        captureSendMs: 500,
        pictureBytes: bytes * 2,
        pictureTokens: 2098,
        inputTokens: 9000,
        cacheReadTokens: 0,
        outputTokens: 300,
        costUsd: 0.2,
        stepList: [1, 2].map(() => ({
            action: 'left_click',
            actions: 1,
            modelMs: 2000,
            stableMs: 150,
            captureSendMs: 250,
            toolMs: 420,
            pictureBytes: bytes,
            pictureTokens: 1049,
            shotFallback: false,
            parts: {},
            failed: false,
        })),
    })),
})

describe('the report and the compare', () => {
    const before = savedRun('quality 80', [
        ['a', true, 40, 90_000],
        ['b', true, 60, 90_000],
        ['c', false, 80, 90_000],
    ])

    it('the report is one markdown table with a line for each task', () => {
        const text = benchMarkdown(before)
        expect(text).toContain('# Screen benchmark: quality 80')
        expect(text).toContain('settle still, quality 80, screenshot tool import, actions on')
        expect(text).toContain(
            '| a | pass | 2 | 3 | 40.0 s | 4.0 s | 0.3 s | 0.5 s | 176 kB | 2098 | 9000 | $0.200 |'
        )
        expect(text).toContain('| c | fail: the check did not pass |')
        expect(text).toContain('2 of 3 passed. Median time of a task: 60.0 s.')
        expect(text).toContain(
            'model 2.0 s, input to still screen 150 ms, capture and send 250 ms, picture 88 kB.'
        )
        expect(text).not.toContain('\u2014')
    })

    it('the median of no values and of an even count', () => {
        expect(median([])).toBe(0)
        expect(median([4, 1, 3, 2])).toBe(2.5)
        expect(summarize(before)).toMatchObject({
            passed: 2,
            total: 3,
            steps: 6,
            medianSeconds: 60,
        })
    })

    it('a faster run with the same passes holds', () => {
        const after = savedRun('quality 60', [
            ['a', true, 30, 60_000],
            ['b', true, 50, 60_000],
            ['c', true, 70, 60_000],
        ])
        expect(compareRuns(before, after)).toEqual({
            passRateHolds: true,
            fasterTasks: true,
            fewerPictureTokens: false,
            smallerPictures: true,
            lost: [],
        })
        const text = compareMarkdown(before, after)
        expect(text).toContain('# Screen benchmark: quality 80 against quality 60')
        expect(text).toContain('| tasks passed | 2 of 3 | 3 of 3 | +50% |')
        expect(text).toContain('| median time of a task | 60.0 s | 50.0 s | -17% |')
        expect(text).toContain('| one picture | 88 kB | 59 kB | -33% |')
        expect(text).toContain('| c | fail | pass | 2 to 2 | 80.0 s to 70.0 s |')
        expect(text).toContain('The pass rate is the same or better.')
        expect(text).toContain('The median time of a task is lower.')
    })

    it('a task that passed before and fails now is named, whatever the count', () => {
        const after = savedRun('quality 60', [
            ['a', false, 30, 60_000],
            ['b', true, 50, 60_000],
            ['c', true, 70, 60_000],
        ])
        expect(compareRuns(before, after)).toMatchObject({ passRateHolds: false, lost: ['a'] })
        expect(compareMarkdown(before, after)).toContain(
            'The pass rate is worse: a passed before and not now. Do not keep the change.'
        )
    })

    it('says when the two runs used different models', () => {
        const other = { ...before, model: 'claude-3-5-sonnet' }
        expect(compareMarkdown(before, other)).toContain('different models')
    })

    it('a run survives the json file and gets a file name from its time and label', () => {
        const again = JSON.parse(JSON.stringify(before)) as BenchRun
        expect(benchMarkdown(again)).toBe(benchMarkdown(before))
        expect(runFileName(before.startedAt, 'q60')).toBe('2026-12-25T10-00-00-000Z-q60')
        expect(runFileName(before.startedAt, '')).toBe('2026-12-25T10-00-00-000Z')
    })
})

describe('the run without a model', () => {
    it('sets up, takes one picture with the real tool, solves and checks', async () => {
        quiet()
        const { sandbox, other } = fakeSandbox()
        const results = await preflightScreenBench([task('a')], depsFor(sandbox))
        expect(results).toEqual([
            { id: 'a', ok: true, setupSeconds: expect.any(Number), pictureBytes: 5, captureMs: 20 },
        ])
        expect(other).toEqual([
            CLEANUP_COMMAND,
            'SETUP a',
            'CHECK a',
            'SOLVE a',
            'CHECK a',
            CLEANUP_COMMAND,
        ])
        expect(preflightMarkdown(results)).toContain('| a | ok |')
    })

    it('a check that passes before the work is a broken task', async () => {
        const { sandbox } = fakeSandbox({ passBefore: true })
        const results = await preflightScreenBench([task('a')], depsFor(sandbox))
        expect(results[0]).toMatchObject({ ok: false, problem: 'the check passes before the work' })
    })

    it('a setup that fails is said, and the next task still runs', async () => {
        quiet()
        const { sandbox } = fakeSandbox({ failSetup: 'SETUP a' })
        const results = await preflightScreenBench([task('a'), task('b')], depsFor(sandbox))
        expect(results.map((result) => result.ok)).toEqual([false, true])
        expect(results[0]!.problem).toBe('the setup failed: no window: notes.txt')
    })
})

describe('the E2B computer of a run', () => {
    it('an exit code that E2B throws is a result; a lost computer still throws', async () => {
        const sandbox = benchSandbox({
            commands: {
                run: async (command: string) => {
                    if (command === 'ok') return { exitCode: 0, stdout: 'out', stderr: 'err' }
                    if (command === 'lost') throw new Error('the sandbox is gone')
                    throw Object.assign(new Error('exit'), {
                        exitCode: 3,
                        stdout: 'a',
                        stderr: 'b',
                    })
                },
            },
            files: { read: async () => new Uint8Array([7]) },
        })
        expect(await sandbox.exec('ok')).toEqual({ exitCode: 0, output: 'outerr' })
        expect(await sandbox.exec('bad')).toEqual({ exitCode: 3, output: 'ab' })
        await expect(sandbox.exec('lost')).rejects.toThrow('the sandbox is gone')
        expect(await sandbox.readBytes('/x')).toEqual(new Uint8Array([7]))
    })

    it('starts the screen once, with the two secret files the screen command wants', async () => {
        const commands: string[] = []
        const start = screenStarter({
            exec: async (command) => {
                commands.push(command)
                return { exitCode: 0, output: '' }
            },
            readBytes: async () => new Uint8Array(),
        })
        await Promise.all([start(), start()])
        await start()
        expect(commands).toHaveLength(1)
        expect(commands[0]).toContain("> '/home/user/.december/vnc.pass'")
        expect(commands[0]).toMatch(
            /printf %s '[A-Za-z0-9_-]{32}' > '\/home\/user\/.december\/screen.token'/
        )
        expect(commands[0]).toEndWith('/usr/local/bin/december-screen start')
    })

    it('a screen that does not start is an error, and the next call tries again', async () => {
        let exitCode = 1
        const start = screenStarter({
            exec: async () => ({ exitCode, output: 'DECEMBER_SCREEN_ERROR: no X\n' }),
            readBytes: async () => new Uint8Array(),
        })
        await expect(start()).rejects.toThrow('no X')
        exitCode = 0
        await start()
    })
})

describe('the task set', () => {
    it('has 4 to 6 tasks with a prompt, a setup, a check and a solve, and one poor tree', () => {
        expect(SCREEN_TASKS.length).toBeGreaterThanOrEqual(4)
        expect(SCREEN_TASKS.length).toBeLessThanOrEqual(6)
        expect(new Set(SCREEN_TASKS.map((item) => item.id)).size).toBe(SCREEN_TASKS.length)
        for (const item of SCREEN_TASKS) {
            for (const text of [item.prompt, item.setup, item.check, item.solve, item.about]) {
                expect(text.trim().length).toBeGreaterThan(10)
                expect(text).not.toContain('\u2014')
            }
        }
        expect(SCREEN_TASKS.filter((item) => item.poorTree).map((item) => item.id)).toEqual([
            'canvas-buttons',
        ])
        expect(SCREEN_TASKS.map((item) => item.id)).toEqual([
            'file-picker-upload',
            'editor-find-replace',
            'editor-settings',
            'libreoffice-edit',
            'canvas-buttons',
        ])
    })

    it('the cleanup does not kill the bash that runs it', () => {
        const patterns = [...CLEANUP_COMMAND.matchAll(/pkill -f '([^']+)'/g)].map((m) => m[1]!)
        expect(patterns).toHaveLength(3)
        expect(CLEANUP_COMMAND.match(/pkill -f/g)).toHaveLength(3)
        for (const pattern of patterns) {
            expect(CLEANUP_COMMAND).not.toMatch(new RegExp(pattern))
        }
        expect(`${BENCH_DIR}/chrome`).toMatch(new RegExp(patterns[1]!))
        expect(`python3 ${BENCH_DIR}/server.py`).toMatch(new RegExp(patterns[2]!))
    })

    it('every setup, check and solve is bash that parses', () => {
        for (const item of [...SCREEN_TASKS, task('cleanup', { setup: CLEANUP_COMMAND })]) {
            for (const script of [item.setup, item.check, item.solve]) {
                const parsed = Bun.spawnSync(['bash', '-n', '-c', script])
                expect(parsed.stderr.toString()).toBe('')
                expect(parsed.exitCode).toBe(0)
            }
        }
    })
})

/**
 * The checks of the tasks in real bash, with the folder of the tasks moved to a temporary
 * one. The two web tasks run against their real test server; no screen is needed for that.
 */
describe('the checks of the tasks, in a real shell', () => {
    const dir = mkdtempSync(join(tmpdir(), 'screen-bench-test-'))
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const here = (script: string) =>
        script
            .replaceAll(BENCH_DIR, dir)
            .replaceAll('127.0.0.1:8765', `127.0.0.1:${port}`)
            .replaceAll("('127.0.0.1', 8765)", `('127.0.0.1', ${port})`)
    const bash = (script: string) => Bun.spawnSync(['bash', '-c', here(script)])
    const byId = (id: string) => SCREEN_TASKS.find((item) => item.id === id)!

    afterAll(() => {
        Bun.spawnSync(['pkill', '-f', `${dir}/server.py`])
        rmSync(dir, { recursive: true, force: true })
    })

    it('find and replace: fails before the work, passes after it, fails on a half done one', () => {
        const item = byId('editor-find-replace')
        const makeFile = item.setup.split('\n').find((line) => line.startsWith('printf'))!
        expect(bash(makeFile).exitCode).toBe(0)
        expect(bash(item.check).exitCode).not.toBe(0)
        expect(bash(`sed -i '0,/draft/s//final/' ${BENCH_DIR}/notes.txt`).exitCode).toBe(0)
        expect(bash(item.check).exitCode).not.toBe(0)
        expect(bash(item.solve).exitCode).toBe(0)
        expect(bash(item.check).exitCode).toBe(0)
    })

    const hasServerTools = Boolean(Bun.which('python3') && Bun.which('curl'))

    it.skipIf(!hasServerTools)('the upload and the canvas task, against their test server', () => {
        expect(bash(SERVER_START_COMMAND).exitCode).toBe(0)
        const page = Bun.spawnSync(['curl', '-s', `http://127.0.0.1:${port}/`]).stdout.toString()
        expect(page).toContain('<title>Upload test</title>')
        expect(page).toContain('type="file"')
        const canvas = Bun.spawnSync([
            'curl',
            '-s',
            `http://127.0.0.1:${port}/canvas`,
        ]).stdout.toString()
        expect(canvas).toContain('<title>Canvas test</title>')
        expect(canvas).toContain("'Deploy'")

        const upload = byId('file-picker-upload')
        const files = upload.setup.split('\n').filter((line) => /^(mkdir|printf)/.test(line))
        expect(bash(files.join('\n')).exitCode).toBe(0)
        expect(bash(upload.check).exitCode).not.toBe(0)
        // another file of the folder is not the one the task asks for
        bash(
            `curl -s -X POST -H 'X-Name: report-2025.txt' --data-binary @${BENCH_DIR}/in/report-2025.txt http://127.0.0.1:8765/upload`
        )
        expect(bash(upload.check).exitCode).not.toBe(0)
        expect(bash(upload.solve).exitCode).toBe(0)
        expect(bash(upload.check).exitCode).toBe(0)
        expect(readFileSync(join(dir, 'out/report-2026.txt'), 'utf8')).toStartWith(
            'report of 2026 '
        )

        const buttons = byId('canvas-buttons')
        expect(bash(buttons.check).exitCode).not.toBe(0)
        bash(`curl -s -X POST --data-binary Delete http://127.0.0.1:8765/pick`)
        expect(bash(buttons.check).exitCode).not.toBe(0)
        bash(`rm -f ${BENCH_DIR}/picks.txt`)
        expect(bash(buttons.solve).exitCode).toBe(0)
        expect(bash(buttons.check).exitCode).toBe(0)
    })
})
