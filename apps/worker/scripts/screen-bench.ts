/**
 * The screen benchmark: a fixed set of screen tasks on a real E2B computer with a real
 * model, with the times of each step. This costs money. How to run it: apps/worker/scripts/screen-bench.md.
 *
 *   bunx --bun dotenv-cli -e ../../.env -- bun scripts/screen-bench.ts --model <model> --max-cost <dollars>
 *
 * Reads E2B_API_KEY and E2B_TEMPLATE, and the key of the provider (ANTHROPIC_API_KEY,
 * OPENAI_API_KEY or GEMINI_API_KEY) from the environment.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import {
    anthropicProvider,
    geminiProvider,
    modelReadsImages,
    openaiProvider,
} from '@december/providers'
import { Sandbox } from 'e2b'

import { BENCH_USAGE, parseBenchArgs, runFileName } from '../src/screen-bench/args'
import { benchSandbox, screenStarter } from '../src/screen-bench/computer'
import { benchMarkdown, compareMarkdown, preflightMarkdown } from '../src/screen-bench/report'
import { preflightScreenBench, runScreenBench } from '../src/screen-bench/runner'
import { installCommand } from '../src/screen-bench/tasks'

import type { BenchProvider } from '../src/screen-bench/args'
import type { E2bHandle } from '../src/screen-bench/computer'
import type { BenchRun } from '../src/screen-bench/types'
import type { LLMProvider } from '@december/providers'

const KEY_NAMES: Record<BenchProvider, string> = {
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    gemini: 'GEMINI_API_KEY',
}

const providerFor = (provider: BenchProvider, key: string): LLMProvider => {
    switch (provider) {
        case 'openai':
            return openaiProvider(undefined, key)
        case 'gemini':
            return geminiProvider(key)
        default:
            return anthropicProvider(undefined, key)
    }
}

const readRun = (file: string): BenchRun => {
    const run = JSON.parse(readFileSync(file, 'utf8')) as BenchRun
    if (run?.version !== 1 || !Array.isArray(run.tasks)) {
        throw new Error(`${file} is not a screen benchmark run.`)
    }
    return run
}

const main = async (): Promise<number> => {
    const args = parseBenchArgs(process.argv.slice(2))
    if (args.mode === 'error') {
        console.error(`${args.message}\n\n${BENCH_USAGE}`)
        return 1
    }
    if (args.mode === 'compare') {
        console.log(compareMarkdown(readRun(args.first), readRun(args.second)))
        return 0
    }

    const e2bKey = process.env.E2B_API_KEY?.trim()
    const template = process.env.E2B_TEMPLATE?.trim()
    if (!e2bKey || !template) {
        console.error('E2B_API_KEY and E2B_TEMPLATE (the december-dev template) must be set.')
        return 1
    }
    const isRun = args.mode === 'run'
    const modelKey = isRun ? process.env[KEY_NAMES[args.provider]]?.trim() : ''
    if (isRun && !modelKey) {
        console.error(`${KEY_NAMES[args.provider]} is not set.`)
        return 1
    }
    if (isRun && !modelReadsImages(args.model, args.provider)) {
        console.error(`${args.model} does not read images, so it cannot use the screen.`)
        return 1
    }

    // the computer lives a little longer than the longest run, then E2B deletes it
    const longest = args.tasks.length * (args.timeoutMs + 12 * 60_000) + 5 * 60_000
    console.error(`Starting an E2B computer from ${template} ...`)
    const handle = await Sandbox.create({
        apiKey: e2bKey,
        template,
        timeoutMs: Math.min(longest, 60 * 60_000),
        metadata: { kind: 'screen-bench' },
    })
    try {
        const sandbox = benchSandbox(handle as unknown as E2bHandle)
        const deps = {
            sandbox,
            ensureScreen: screenStarter(sandbox),
            speed: args.speed,
            log: (line: string) => console.error(line),
        }
        await deps.ensureScreen()
        // a faster screenshot program that the template does not have yet
        const tool = args.speed.screenshotTool
        if (tool === 'maim' || tool === 'scrot') {
            const installed = await sandbox.exec(installCommand([tool]), { timeoutMs: 300_000 })
            if (installed.exitCode !== 0) console.error(installed.output.trim())
        }

        if (args.mode === 'preflight') {
            const results = await preflightScreenBench(args.tasks, deps)
            console.log(preflightMarkdown(results))
            return results.every((result) => result.ok) ? 0 : 1
        }

        const run = await runScreenBench(args.tasks, deps, {
            llm: providerFor(args.provider, modelKey!),
            model: args.model,
            provider: args.provider,
            template,
            costLimitUsd: args.costLimitUsd,
            timeoutMs: args.timeoutMs,
            maxTurns: args.maxTurns,
            label: args.label,
        })
        mkdirSync(args.out, { recursive: true })
        const base = path.join(args.out, runFileName(run.startedAt, run.label))
        const markdown = benchMarkdown(run)
        writeFileSync(`${base}.json`, `${JSON.stringify(run, null, 2)}\n`)
        writeFileSync(`${base}.md`, markdown)
        console.log(markdown)
        console.error(`Saved ${base}.json and ${base}.md`)
        return run.notRun.length === 0 && run.tasks.every((task) => task.passed) ? 0 : 1
    } finally {
        await handle.kill().catch((error: unknown) => {
            console.error(
                `The computer ${handle.sandboxId} could not be deleted: ${(error as Error)?.message}. Delete it in the E2B dashboard.`
            )
        })
    }
}

if (import.meta.main) process.exit(await main())
