/**
 * Where the time of the last cloud runs went (F0), in seconds.
 *
 *   bun apps/worker/scripts/run-timing.ts
 *
 * Reads REDIS_URL from the environment. Runs are grouped by where their computer came from.
 */
import Redis from 'ioredis'

import { percentile, RUN_TIMING_KEY } from '../src/run-timing'

import type { RunTiming } from '../src/run-timing'

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379')
const rows = (await redis.lrange(RUN_TIMING_KEY, 0, -1)).map((row) => JSON.parse(row) as RunTiming)
await redis.quit()

const seconds = (values: number[], share: number) => {
    const value = percentile(values, share)
    return value === null ? '-' : (value / 1000).toFixed(1)
}

const groups = new Map<string, RunTiming[]>()
for (const row of rows) {
    const source = row.source ?? 'unknown'
    groups.set(source, [...(groups.get(source) ?? []), row])
}
console.log(`${rows.length} runs`)
for (const [source, runs] of groups) {
    const names = [...new Set(runs.flatMap((run) => Object.keys(run.steps)))]
    const table: Record<string, { p50: string; p90: string; runs: number }> = {}
    const add = (name: string, values: number[]) => {
        table[name] = {
            p50: seconds(values, 0.5),
            p90: seconds(values, 0.9),
            runs: values.length,
        }
    }
    for (const name of names) {
        add(
            name,
            runs.map((run) => run.steps[name]).filter((ms): ms is number => ms !== undefined)
        )
    }
    add(
        'first output',
        runs.map((run) => run.firstOutputMs).filter((ms): ms is number => ms !== undefined)
    )
    add(
        'model, whole run',
        runs.map((run) => run.modelMs)
    )
    add(
        'tools, whole run',
        runs.map((run) => run.toolMs)
    )
    console.log(`\ncomputer: ${source}`)
    console.table(table)
}
