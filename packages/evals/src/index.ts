import path from 'node:path'
import { parseArgs } from 'node:util'

import { OFFICIAL_MODEL_RATES } from '@december/shared'

import { formatResults, runTasks } from './runner'
import { TASKS } from './tasks'

const USAGE = `Runs tasks with the real terminal agent and a real model. This costs money.

  bun run eval --model <model> --max-cost <dollars> [--provider <provider>] [--task <id>]

It uses the provider that December is signed in to on this computer.
Tasks: ${TASKS.map((task) => task.id).join(', ')}`

const main = async (): Promise<number> => {
    const { values } = parseArgs({
        options: {
            model: { type: 'string' },
            provider: { type: 'string' },
            'max-cost': { type: 'string' },
            task: { type: 'string' },
        },
    })
    const costLimitUsd = Number(values['max-cost'])
    const tasks = TASKS.filter((task) => !values.task || task.id === values.task)
    if (!values.model || !(costLimitUsd > 0) || tasks.length === 0) {
        console.error(USAGE)
        return 1
    }
    // a guessed price cannot hold a limit
    const { model } = values
    if (!OFFICIAL_MODEL_RATES[model] && !OFFICIAL_MODEL_RATES[model.split('/').pop()!]) {
        console.error(`The price of ${model} is not known, so --max-cost cannot hold.`)
        return 1
    }
    const results = await runTasks(tasks, {
        cli: ['bun', path.resolve(import.meta.dirname, '../../../apps/cli/src/index.ts')],
        model,
        provider: values.provider,
        costLimitUsd,
    })
    console.log(formatResults(results, tasks.length))
    return results.length === tasks.length && results.every((r) => r.passed) ? 0 : 1
}

if (import.meta.main) process.exit(await main())
