import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

import { calculateGenerationCost } from '@december/shared'

import type { EvalTask } from './tasks'

export interface EvalResult {
    task: string
    passed: boolean
    /** why it failed */
    reason?: string
    turns: number
    toolCalls: number
    inputTokens: number
    outputTokens: number
    /** the most it can have cost: tokens read from the prompt cache count at the full price */
    maxCostUsd: number
    seconds: number
}

export interface RunOptions {
    /** the command that starts December, without its arguments */
    cli: string[]
    model: string
    provider?: string
    /** the run stops when it can have cost this much */
    costLimitUsd: number
    timeoutMs?: number
}

const writeFiles = (dir: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
        fs.writeFileSync(path.join(dir, file), text)
    }
}

const makeProject = (task: EvalTask): string => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `december-eval-`)))
    const git = (...args: string[]) =>
        execFileSync(
            'git',
            ['-c', 'user.name=eval', '-c', 'user.email=eval@example.com', ...args],
            {
                cwd: dir,
                stdio: 'pipe',
            }
        )
    writeFiles(dir, task.files)
    git('init', '-q')
    git('add', '.')
    git('commit', '-q', '-m', 'start')
    writeFiles(dir, task.untracked ?? {})
    return dir
}

/** runs one task in a new folder with the real cli, and checks what it left behind */
export const runTask = async (task: EvalTask, options: RunOptions): Promise<EvalResult> => {
    const { cli, model, provider, costLimitUsd, timeoutMs = 10 * 60_000 } = options
    const dir = makeProject(task)
    const startedAt = performance.now()
    const result: EvalResult = {
        task: task.id,
        passed: false,
        turns: 0,
        toolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        maxCostUsd: 0,
        seconds: 0,
    }
    try {
        const child = spawn(
            cli[0]!,
            [
                ...cli.slice(1),
                ...['--json', '--yes', '--model', model],
                ...(provider ? ['--provider', provider] : []),
                task.prompt,
            ],
            { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }
        )
        let stoppedFor = ''
        const stop = (reason: string) => {
            stoppedFor ||= reason
            child.kill('SIGTERM')
        }
        const timer = setTimeout(() => stop('it took too long'), timeoutMs)
        let reply = ''
        let error = ''
        let errorOutput = ''
        let othersDone = !task.onToolResult
        const inputs = new Map<string, string>()

        child.stderr.on('data', (chunk: Buffer) => {
            errorOutput = (errorOutput + chunk.toString()).slice(-2000)
        })
        // before the lines are read: the end of the process can come first
        const ended = new Promise<number | null>((resolve, reject) => {
            const events = child as unknown as NodeJS.EventEmitter
            events.on('close', resolve)
            events.on('error', reject)
        })
        for await (const line of readline.createInterface({ input: child.stdout })) {
            let event: any
            try {
                event = JSON.parse(line)
            } catch {
                // Intentionally swallowed: a line that is not an event
                continue
            }
            if (event.type === 'content') {
                reply += event.content
            } else if (event.type === 'tool_start') {
                reply = ''
                result.toolCalls++
                inputs.set(event.toolCall.id, JSON.stringify(event.toolCall.input))
            } else if (event.type === 'tool_result' && !othersDone) {
                const input = inputs.get(event.result.toolCallId) ?? ''
                othersDone = task.onToolResult!(dir, input)
            } else if (event.type === 'usage') {
                result.turns++
                result.inputTokens += event.promptTokens
                result.outputTokens += event.completionTokens
                result.maxCostUsd += calculateGenerationCost({
                    modelName: model,
                    inputTokens: event.promptTokens,
                    outputTokens: event.completionTokens,
                })
                if (result.maxCostUsd >= costLimitUsd) stop('it reached the cost limit')
            } else if (event.type === 'error') {
                error = String(event.error)
            }
        }
        const code = await ended
        clearTimeout(timer)

        result.reason =
            stoppedFor ||
            error ||
            (code === 0 ? '' : `the cli ended with exit code ${code}: ${errorOutput.trim()}`) ||
            (othersDone ? '' : 'the run never read the file that someone else changes') ||
            task.check({ dir, reply })
        result.passed = !result.reason
        if (result.passed) delete result.reason
        return result
    } finally {
        result.seconds = Math.round((performance.now() - startedAt) / 1000)
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
}

/** runs the tasks one at a time, and starts no task when the limit is reached */
export const runTasks = async (tasks: EvalTask[], options: RunOptions): Promise<EvalResult[]> => {
    const results: EvalResult[] = []
    let spent = 0
    for (const task of tasks) {
        if (spent >= options.costLimitUsd) break
        const result = await runTask(task, {
            ...options,
            costLimitUsd: options.costLimitUsd - spent,
        })
        spent += result.maxCostUsd
        results.push(result)
    }
    return results
}

export const formatResults = (results: EvalResult[], taskCount: number): string => {
    const rows = results.map(
        (r) =>
            `| ${r.task} | ${r.passed ? 'pass' : `fail: ${r.reason?.replace(/\s+/g, ' ').slice(0, 200)}`} | ${r.turns} | ${r.toolCalls} | ${r.inputTokens} | ${r.outputTokens} | $${r.maxCostUsd.toFixed(3)} | ${r.seconds}s |`
    )
    const passed = results.filter((r) => r.passed).length
    const skipped = taskCount - results.length
    return [
        '| task | result | turns | tool calls | input | output | cost, at most | time |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        ...rows,
        '',
        `${passed} of ${taskCount} passed.${skipped > 0 ? ` ${skipped} not run: the cost limit was reached.` : ''}`,
    ].join('\n')
}
