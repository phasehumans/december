/**
 * Runs the screen tasks with the real computer tool and the real agent loop, and measures
 * each step (apps/worker/scripts/screen-bench.md). The sandbox and the model come from the caller: the
 * command gives an E2B computer and a provider, the tests give fakes.
 */
import { Agent, runAgentLoop } from '@december/agent'
import { calculateGenerationCost, readUsageTokens } from '@december/shared'

import { createComputerTool } from '../computer-tool'

import { CLEANUP_COMMAND, installCommand } from './tasks'

import type { ArtifactStore } from '../artifacts'
import type { ComputerSpeed } from '../computer-speed'
import type { ScreenTask } from './tasks'
import type { BenchRun, BenchSandbox, BenchStep, BenchTaskResult, PreflightResult } from './types'
import type { AgentTracer, GenerationTraceData, ToolTraceData } from '@december/agent'
import type { LLMProvider } from '@december/providers'
import type { AgentEvent, ToolOutput } from '@december/shared'

export const DEFAULT_TASK_TIMEOUT_MS = 5 * 60_000
export const DEFAULT_MAX_TURNS = 40
/** an install of LibreOffice takes minutes */
const SETUP_TIMEOUT_MS = 10 * 60_000
const CHECK_TIMEOUT_MS = 60_000
/** Anthropic's rule for the tokens of a picture: its pixels / 750 */
const PIXELS_PER_TOKEN = 750

/**
 * The benchmark has its own short prompt: the tasks have only the computer tool, and the
 * product's prompt names tools that are not here. So the model times are a lower bound of
 * the product's; two runs of the benchmark compare like with like.
 */
export const benchSystemPrompt = (batch: boolean): string =>
    [
        'You use a Linux desktop through the computer tool. Do the task the user gives, on the screen only.',
        'Take a screenshot first to see the screen.',
        ...(batch
            ? [
                  'Send steps that do not need a new look at the screen in one computer call with actions (click a field, type, press Return), with a check where a step can go wrong. Send one action when you must look first.',
              ]
            : []),
        'When the task is done, answer with one short sentence and call no tool.',
    ].join(' ')

/** the benchmark keeps no recordings and no screenshots */
const noArtifacts: ArtifactStore = {
    countArtifacts: async () => {
        throw new Error('the benchmark keeps no artifacts')
    },
    putBytes: async () => {
        throw new Error('the benchmark keeps no artifacts')
    },
    deleteBytes: async () => undefined,
    createArtifact: async () => {
        throw new Error('the benchmark keeps no artifacts')
    },
}

export type BenchDeps = {
    sandbox: BenchSandbox
    /** starts the screen when it is off */
    ensureScreen: () => Promise<unknown>
    speed: ComputerSpeed
    log?: (line: string) => void
}

const toolFor = (deps: BenchDeps, sessionId: string) =>
    createComputerTool({
        sessionId,
        exec: (command) => deps.sandbox.exec(command),
        readBytes: (path) => deps.sandbox.readBytes(path),
        ensureScreen: deps.ensureScreen,
        // nobody watches: the steps of the Computer tab go nowhere
        publish: async () => undefined,
        redis: null,
        artifactStore: noArtifacts,
        speed: deps.speed,
    })

const lastLines = (output: string) => output.trim().split('\n').slice(-3).join(' ').slice(0, 300)

/** closes the apps of the task before, installs what the task needs and runs its setup */
const prepare = async (task: ScreenTask, sandbox: BenchSandbox): Promise<string | null> => {
    const cleaned = await sandbox.exec(CLEANUP_COMMAND, { timeoutMs: CHECK_TIMEOUT_MS })
    if (cleaned.exitCode !== 0) {
        return `the cleanup failed: ${lastLines(cleaned.output) || `exit code ${cleaned.exitCode}`}`
    }
    if (task.packages?.length) {
        const installed = await sandbox.exec(installCommand(task.packages), {
            timeoutMs: SETUP_TIMEOUT_MS,
        })
        if (installed.exitCode !== 0) return `the install failed: ${lastLines(installed.output)}`
    }
    const setup = await sandbox.exec(task.setup, { timeoutMs: SETUP_TIMEOUT_MS })
    return setup.exitCode === 0
        ? null
        : `the setup failed: ${lastLines(setup.output) || `exit code ${setup.exitCode}`}`
}

const passes = async (task: ScreenTask, sandbox: BenchSandbox): Promise<boolean> =>
    (await sandbox.exec(task.check, { timeoutMs: CHECK_TIMEOUT_MS })).exitCode === 0

const inputOf = (input: unknown): { action?: string; actions?: unknown[] } => {
    if (input && typeof input === 'object') return input as { action?: string }
    try {
        return JSON.parse(String(input || '{}'))
    } catch {
        // Intentionally swallowed: an input that is no JSON has no action name
        return {}
    }
}

/** the three numbers of a step from the parts that the tool measured */
export const stepFromTiming = (data: {
    input: unknown
    modelMs: number
    toolMs: number
    timing?: Record<string, number>
    failed: boolean
}): BenchStep => {
    const { modelMs, toolMs, timing = {}, failed } = data
    const input = inputOf(data.input)
    const isBatch = Array.isArray(input.actions) && input.actions.length > 0
    const part = (name: string) => Number(timing[name]) || 0
    const stableMs = part('actionMs') + part('settleMs')
    // the sandbox command without the size read and the work up to the still screen is
    // the capture and the trip with the picture; a picture read from its file comes on top
    const captureSendMs =
        Math.max(part('captureMs'), part('execMs') - part('sizeMs') - stableMs) + part('readMs')
    const pixels = part('pictureWidth') * part('pictureHeight')
    return {
        action: isBatch ? 'batch' : String(input.action || 'unknown'),
        actions: isBatch ? input.actions!.length : 1,
        modelMs,
        stableMs,
        captureSendMs,
        toolMs,
        pictureBytes: part('pictureBytes'),
        pictureTokens: Math.ceil(pixels / PIXELS_PER_TOKEN),
        shotFallback: part('shotFallback') === 1,
        parts: timing,
        failed,
    }
}

/** dollars; the shared price function answers in cents */
export const usageCostUsd = (model: string, usage: Parameters<typeof readUsageTokens>[0]) =>
    calculateGenerationCost({ modelName: model, ...readUsageTokens(usage) }) / 100

export type RunTaskOptions = {
    llm: LLMProvider
    model: string
    /** the task stops when its model calls have cost this much */
    costLimitUsd: number
    timeoutMs?: number
    maxTurns?: number
}

export const runScreenTask = async (
    task: ScreenTask,
    deps: BenchDeps,
    options: RunTaskOptions
): Promise<BenchTaskResult> => {
    const { llm, model, costLimitUsd } = options
    const { timeoutMs = DEFAULT_TASK_TIMEOUT_MS, maxTurns = DEFAULT_MAX_TURNS } = options
    const result: BenchTaskResult = {
        id: task.id,
        passed: false,
        steps: 0,
        turns: 0,
        seconds: 0,
        modelMs: 0,
        stableMs: 0,
        captureSendMs: 0,
        pictureBytes: 0,
        pictureTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        stepList: [],
    }
    const problem = await prepare(task, deps.sandbox)
    if (problem) return { ...result, reason: problem }

    const tool = toolFor(deps, `screen-bench-${task.id}`)
    /** the model time since the last step: the calls that led to the next one */
    let modelMs = 0
    const tracer: AgentTracer = {
        startSession: () => undefined,
        startTurn: () => undefined,
        endTurn: () => undefined,
        endSession: () => undefined,
        flush: async () => undefined,
        recordGeneration: (data: GenerationTraceData) => {
            result.turns += 1
            result.modelMs += data.durationMs
            modelMs += data.durationMs
        },
        recordToolExecution: (data: ToolTraceData) => {
            if (data.toolName !== tool.name) return
            result.stepList.push(
                stepFromTiming({
                    input: data.input,
                    modelMs,
                    toolMs: data.durationMs,
                    timing: data.timing,
                    failed: Boolean(data.error) || String(data.output ?? '').startsWith('Error'),
                })
            )
            modelMs = 0
        },
    }
    const agent = new Agent({
        llm,
        tools: [tool],
        operations: {} as never,
        modelOptions: { model },
        systemPrompt: benchSystemPrompt(deps.speed.batch),
        sessionId: `screen-bench-${task.id}`,
        runtime: 'cloud',
        tracer,
    })

    let stoppedFor = ''
    const stop = (reason: string) => {
        stoppedFor ||= reason
        agent.abort()
    }
    const startedAt = Date.now()
    const timer = setTimeout(() => stop('it took too long'), timeoutMs)
    let error = ''
    try {
        const events: AsyncIterable<AgentEvent> = runAgentLoop(agent, task.prompt, { maxTurns })
        for await (const event of events) {
            if (event.type === 'AgentUsage') {
                const tokens = readUsageTokens(event)
                result.inputTokens +=
                    tokens.inputTokens + tokens.cacheWriteTokens + tokens.cacheReadTokens
                result.cacheReadTokens += tokens.cacheReadTokens
                result.outputTokens += tokens.outputTokens
                result.costUsd += usageCostUsd(event.model || model, event)
                if (result.costUsd >= costLimitUsd) stop('it reached the cost limit')
            } else if (event.type === 'AgentError') {
                error ||= String(event.error)
            } else if (event.type === 'TurnLimitReached') {
                error ||= `it did not end in ${maxTurns} model calls`
            }
        }
    } catch (thrown) {
        error ||= (thrown as Error)?.message || String(thrown)
    } finally {
        clearTimeout(timer)
        await tool.drainSteps()
    }
    result.seconds = Math.round((Date.now() - startedAt) / 100) / 10

    for (const step of result.stepList) {
        result.stableMs += step.stableMs
        result.captureSendMs += step.captureSendMs
        result.pictureBytes += step.pictureBytes
        result.pictureTokens += step.pictureTokens
    }
    result.steps = result.stepList.length
    // a run that was stopped or failed did not pass, whatever it left on the screen
    const passed = !stoppedFor && !error && (await passes(task, deps.sandbox))
    result.passed = passed
    if (!passed) result.reason = stoppedFor || error || 'the check did not pass'
    return result
}

export type RunBenchOptions = Omit<RunTaskOptions, 'costLimitUsd'> & {
    /** the whole run stops when its model calls have cost this much */
    costLimitUsd: number
    provider: string
    template: string
    label?: string
    now?: () => Date
}

/** runs the tasks one at a time, and starts no task when the limit is reached */
export const runScreenBench = async (
    tasks: ScreenTask[],
    deps: BenchDeps,
    options: RunBenchOptions
): Promise<BenchRun> => {
    const { costLimitUsd, provider, template, label = '', now = () => new Date() } = options
    if (!(costLimitUsd > 0) || !Number.isFinite(costLimitUsd)) {
        throw new Error('the screen benchmark does not run without a cost limit')
    }
    const run: BenchRun = {
        version: 1,
        label,
        startedAt: now().toISOString(),
        model: options.model,
        provider,
        template,
        speed: deps.speed,
        costLimitUsd,
        costUsd: 0,
        tasks: [],
        notRun: [],
    }
    for (const task of tasks) {
        if (run.costUsd >= costLimitUsd) {
            run.notRun.push(task.id)
            continue
        }
        deps.log?.(`task ${task.id} ...`)
        const result = await runScreenTask(task, deps, {
            ...options,
            costLimitUsd: costLimitUsd - run.costUsd,
        })
        run.costUsd += result.costUsd
        run.tasks.push(result)
        deps.log?.(
            `task ${task.id}: ${result.passed ? 'pass' : `fail (${result.reason})`}, ${result.steps} steps, ${result.seconds} s, $${result.costUsd.toFixed(3)}`
        )
    }
    await deps.sandbox.exec(CLEANUP_COMMAND, { timeoutMs: CHECK_TIMEOUT_MS }).catch(() => {
        // Intentionally swallowed: the computer is deleted after the run
    })
    return run
}

/**
 * The run without a model: for each task the setup, a check that must not pass yet, one
 * screenshot with the real tool, the task's `solve` and a check that must pass. It shows
 * that the tasks work on this template before a model costs money.
 */
export const preflightScreenBench = async (
    tasks: ScreenTask[],
    deps: BenchDeps
): Promise<PreflightResult[]> => {
    const results: PreflightResult[] = []
    for (const task of tasks) {
        const startedAt = Date.now()
        const result: PreflightResult = {
            id: task.id,
            ok: false,
            setupSeconds: 0,
            pictureBytes: 0,
            captureMs: 0,
        }
        results.push(result)
        const problem = await prepare(task, deps.sandbox)
        result.setupSeconds = Math.round((Date.now() - startedAt) / 100) / 10
        if (problem) {
            result.problem = problem
        } else if (await passes(task, deps.sandbox)) {
            result.problem = 'the check passes before the work'
        } else {
            const tool = toolFor(deps, `screen-bench-${task.id}`)
            let timing: Record<string, number> = {}
            const shot = await tool
                .execute({ action: 'screenshot' }, {
                    toolCallId: 'preflight',
                    onTiming: (parts: Record<string, number>) => {
                        timing = parts
                    },
                } as never)
                .catch((error: unknown) => `Error: ${(error as Error)?.message || error}`)
            await tool.drainSteps()
            result.pictureBytes = Number(timing.pictureBytes) || 0
            result.captureMs = Number(timing.captureMs) || 0
            const hasPicture =
                typeof shot === 'object' && ((shot as ToolOutput).images?.length ?? 0) > 0
            const solved = await deps.sandbox.exec(task.solve, { timeoutMs: SETUP_TIMEOUT_MS })
            if (!hasPicture) {
                result.problem = `no screenshot: ${typeof shot === 'string' ? shot : shot.text}`
            } else if (solved.exitCode !== 0) {
                result.problem = `the solve command failed: ${lastLines(solved.output)}`
            } else if (!(await passes(task, deps.sandbox))) {
                result.problem = 'the check does not pass after the work'
            } else {
                result.ok = true
            }
        }
        deps.log?.(`task ${task.id}: ${result.ok ? 'ok' : result.problem}`)
    }
    await deps.sandbox.exec(CLEANUP_COMMAND, { timeoutMs: CHECK_TIMEOUT_MS }).catch(() => {
        // Intentionally swallowed: the computer is deleted after the run
    })
    return results
}
