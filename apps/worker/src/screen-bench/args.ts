/** The arguments of the screen benchmark command (apps/worker/scripts/screen-bench.ts). */
import { parseArgs } from 'node:util'

import { OFFICIAL_MODEL_RATES } from '@december/shared'

import {
    DEFAULT_COMPUTER_SPEED,
    QUALITY_MAX,
    QUALITY_MIN,
    isQuality,
    isScreenshotTool,
} from '../computer-speed'

import { DEFAULT_MAX_TURNS, DEFAULT_TASK_TIMEOUT_MS } from './runner'
import { SCREEN_TASKS } from './tasks'

import type { ComputerSpeed } from '../computer-speed'
import type { ScreenTask } from './tasks'

export const BENCH_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const
export type BenchProvider = (typeof BENCH_PROVIDERS)[number]

export const BENCH_USAGE = `Runs the screen tasks on a real E2B computer with a real model. This costs money.

  bun scripts/screen-bench.ts --model <model> --max-cost <dollars> [options]
  bun scripts/screen-bench.ts --no-model [--task <id>]
  bun scripts/screen-bench.ts --compare <first.json> <second.json>

  --max-cost <dollars>      the most the model calls may cost. There is no default
  --provider <name>         ${BENCH_PROVIDERS.join(', ')} (default anthropic)
  --task <id>               run only this task; give it again for more
  --label <text>            a name for the run, in the report and the file names
  --out <folder>            where the json and the markdown go (default screen-bench-results)
  --settle still|fixed      default ${DEFAULT_COMPUTER_SPEED.settle}
  --quality <${QUALITY_MIN}-${QUALITY_MAX}>         the JPEG quality, default ${DEFAULT_COMPUTER_SPEED.quality}
  --screenshot-tool <name>  import, ffmpeg, maim or scrot, default ${DEFAULT_COMPUTER_SPEED.screenshotTool}
  --actions on|off          several actions in one call, default on
  --task-timeout <seconds>  default ${DEFAULT_TASK_TIMEOUT_MS / 1000}
  --max-turns <count>       model calls for one task, default ${DEFAULT_MAX_TURNS}
  --no-model                only check that the tasks work on the computer; no model call

Tasks: ${SCREEN_TASKS.map((task) => task.id).join(', ')}`

export type BenchArgs =
    | { mode: 'error'; message: string }
    | { mode: 'compare'; first: string; second: string }
    | {
          mode: 'preflight' | 'run'
          tasks: ScreenTask[]
          speed: ComputerSpeed
          out: string
          label: string
          /** run only */
          model: string
          provider: BenchProvider
          costLimitUsd: number
          timeoutMs: number
          maxTurns: number
      }

const fail = (message: string): BenchArgs => ({ mode: 'error', message })

export const parseBenchArgs = (argv: string[]): BenchArgs => {
    let parsed
    try {
        parsed = parseArgs({
            args: argv,
            allowPositionals: true,
            options: {
                model: { type: 'string' },
                provider: { type: 'string' },
                'max-cost': { type: 'string' },
                task: { type: 'string', multiple: true },
                label: { type: 'string' },
                out: { type: 'string' },
                settle: { type: 'string' },
                quality: { type: 'string' },
                'screenshot-tool': { type: 'string' },
                actions: { type: 'string' },
                'task-timeout': { type: 'string' },
                'max-turns': { type: 'string' },
                'no-model': { type: 'boolean' },
                compare: { type: 'boolean' },
            },
        })
    } catch (error) {
        return fail((error as Error).message)
    }
    const { values, positionals } = parsed
    if (values.compare) {
        const [first, second] = positionals
        return first && second && positionals.length === 2
            ? { mode: 'compare', first, second }
            : fail('--compare takes two json files of earlier runs.')
    }
    if (positionals.length > 0) return fail(`Not an option: ${positionals[0]}`)

    const wanted = values.task ?? []
    const unknown = wanted.find((id) => !SCREEN_TASKS.some((task) => task.id === id))
    if (unknown) return fail(`There is no task "${unknown}".`)
    const tasks = SCREEN_TASKS.filter((task) => wanted.length === 0 || wanted.includes(task.id))

    const speed: ComputerSpeed = { ...DEFAULT_COMPUTER_SPEED }
    if (values.settle !== undefined) {
        if (values.settle !== 'still' && values.settle !== 'fixed') {
            return fail('--settle is still or fixed.')
        }
        speed.settle = values.settle
    }
    if (values.quality !== undefined) {
        const quality = Number(values.quality)
        if (!isQuality(quality)) return fail(`--quality is ${QUALITY_MIN} to ${QUALITY_MAX}.`)
        speed.quality = quality
    }
    if (values['screenshot-tool'] !== undefined) {
        if (!isScreenshotTool(values['screenshot-tool'])) {
            return fail('--screenshot-tool is import, ffmpeg, maim or scrot.')
        }
        speed.screenshotTool = values['screenshot-tool']
    }
    if (values.actions !== undefined) {
        if (values.actions !== 'on' && values.actions !== 'off') {
            return fail('--actions is on or off.')
        }
        speed.batch = values.actions === 'on'
    }
    const number = (name: 'task-timeout' | 'max-turns', fallback: number, max: number) => {
        if (values[name] === undefined) return fallback
        const value = Number(values[name])
        return Number.isInteger(value) && value >= 1 && value <= max ? value : null
    }
    const timeoutSeconds = number('task-timeout', DEFAULT_TASK_TIMEOUT_MS / 1000, 1800)
    if (timeoutSeconds === null) return fail('--task-timeout is 1 to 1800 seconds.')
    const maxTurns = number('max-turns', DEFAULT_MAX_TURNS, 200)
    if (maxTurns === null) return fail('--max-turns is 1 to 200.')

    const common = {
        tasks,
        speed,
        out: values.out?.trim() || 'screen-bench-results',
        label: (values.label ?? '')
            .trim()
            .replace(/[^A-Za-z0-9._-]+/g, '-')
            .slice(0, 60),
        timeoutMs: timeoutSeconds * 1000,
        maxTurns,
    }
    if (values['no-model']) {
        return { mode: 'preflight', ...common, model: '', provider: 'anthropic', costLimitUsd: 0 }
    }

    // the limit is in dollars, and it has no default: a run that costs money names its most
    if (values['max-cost'] === undefined) {
        return fail('Give --max-cost <dollars>. The benchmark does not start without a cost limit.')
    }
    const costLimitUsd = Number(values['max-cost'])
    if (!Number.isFinite(costLimitUsd) || costLimitUsd <= 0) {
        return fail('--max-cost is a number of dollars above 0.')
    }
    const model = values.model?.trim()
    if (!model) return fail('Give --model <model>.')
    // a guessed price cannot hold a limit
    if (!OFFICIAL_MODEL_RATES[model] && !OFFICIAL_MODEL_RATES[model.split('/').pop()!]) {
        return fail(`The price of ${model} is not known, so --max-cost cannot hold.`)
    }
    const provider = (values.provider?.trim() || 'anthropic') as BenchProvider
    if (!BENCH_PROVIDERS.includes(provider)) {
        return fail(`--provider is one of ${BENCH_PROVIDERS.join(', ')}.`)
    }
    return { mode: 'run', ...common, model, provider, costLimitUsd }
}

/** the name of the files of a run: the time, then the label */
export const runFileName = (startedAt: string, label: string): string =>
    `${startedAt.replace(/[:.]/g, '-')}${label ? `-${label}` : ''}`
