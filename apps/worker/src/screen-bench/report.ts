/** The report of a screen benchmark run as a markdown table, and two runs side by side. */
import type { BenchRun, BenchStep, BenchTaskResult, PreflightResult } from './types'

export const median = (values: number[]): number => {
    if (values.length === 0) return 0
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const kb = (bytes: number) => `${Math.round(bytes / 1024)} kB`
const line = (cells: Array<string | number>) => `| ${cells.join(' | ')} |`
const oneLine = (text: string) => text.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 160)

export type BenchSummary = {
    passed: number
    total: number
    /** the median time of a task */
    medianSeconds: number
    steps: number
    /** the medians of one step */
    stepModelMs: number
    stepStableMs: number
    stepCaptureSendMs: number
    stepPictureBytes: number
    pictureTokens: number
    inputTokens: number
    costUsd: number
    /** steps where `import` took the picture in place of the faster program */
    shotFallbacks: number
}

export const summarize = (run: BenchRun): BenchSummary => {
    const steps: BenchStep[] = run.tasks.flatMap((task) => task.stepList)
    const withPicture = steps.filter((step) => step.pictureBytes > 0)
    return {
        passed: run.tasks.filter((task) => task.passed).length,
        total: run.tasks.length + run.notRun.length,
        medianSeconds: median(run.tasks.map((task) => task.seconds)),
        steps: steps.length,
        stepModelMs: median(steps.map((step) => step.modelMs)),
        stepStableMs: median(steps.map((step) => step.stableMs)),
        stepCaptureSendMs: median(withPicture.map((step) => step.captureSendMs)),
        stepPictureBytes: median(withPicture.map((step) => step.pictureBytes)),
        pictureTokens: sum(run.tasks.map((task) => task.pictureTokens)),
        inputTokens: sum(run.tasks.map((task) => task.inputTokens)),
        costUsd: run.costUsd,
        shotFallbacks: steps.filter((step) => step.shotFallback).length,
    }
}

const settings = (run: BenchRun) =>
    `settle ${run.speed.settle}, quality ${run.speed.quality}, screenshot tool ${run.speed.screenshotTool}, actions ${run.speed.batch ? 'on' : 'off'}`

const taskRow = (task: BenchTaskResult) =>
    line([
        task.id,
        task.passed ? 'pass' : `fail: ${oneLine(task.reason ?? '')}`,
        task.steps,
        task.turns,
        `${task.seconds.toFixed(1)} s`,
        seconds(task.modelMs),
        seconds(task.stableMs),
        seconds(task.captureSendMs),
        kb(task.pictureBytes),
        task.pictureTokens,
        task.inputTokens,
        `$${task.costUsd.toFixed(3)}`,
    ])

export const benchMarkdown = (run: BenchRun): string => {
    const all = summarize(run)
    return [
        `# Screen benchmark${run.label ? `: ${run.label}` : ''}`,
        '',
        `- started: ${run.startedAt}`,
        `- model: ${run.model} (${run.provider}), template: ${run.template}`,
        `- switches: ${settings(run)}`,
        `- cost: $${run.costUsd.toFixed(3)} of the $${run.costLimitUsd.toFixed(2)} limit`,
        '',
        line([
            'task',
            'result',
            'steps',
            'model calls',
            'time',
            'model',
            'input to still screen',
            'capture and send',
            'pictures',
            'picture tokens (estimate)',
            'input tokens',
            'cost',
        ]),
        line(Array.from({ length: 12 }, () => '---')),
        ...run.tasks.map(taskRow),
        '',
        `${all.passed} of ${all.total} passed. Median time of a task: ${all.medianSeconds.toFixed(1)} s.`,
        `Median of one step (${all.steps} steps): model ${seconds(all.stepModelMs)}, input to still screen ${Math.round(all.stepStableMs)} ms, capture and send ${Math.round(all.stepCaptureSendMs)} ms, picture ${kb(all.stepPictureBytes)}.`,
        ...(run.notRun.length > 0
            ? [`Not run, the cost limit was reached: ${run.notRun.join(', ')}.`]
            : []),
        ...(all.shotFallbacks > 0
            ? [
                  `In ${all.shotFallbacks} steps import took the picture: ${run.speed.screenshotTool} is not on the computer, or it failed.`,
              ]
            : []),
        '',
    ].join('\n')
}

const change = (before: number, after: number): string => {
    if (before === after) return 'same'
    if (before === 0) return 'new'
    const percent = Math.round(((after - before) / before) * 100)
    return `${percent > 0 ? '+' : ''}${percent}%`
}

export type BenchVerdict = {
    /** no task that passed before fails now, and as many pass */
    passRateHolds: boolean
    fasterTasks: boolean
    fewerPictureTokens: boolean
    smallerPictures: boolean
    /** tasks that passed in the first run and not in the second */
    lost: string[]
}

export const compareRuns = (before: BenchRun, after: BenchRun): BenchVerdict => {
    const a = summarize(before)
    const b = summarize(after)
    const passedAfter = new Set(after.tasks.filter((task) => task.passed).map((task) => task.id))
    const lost = before.tasks
        .filter((task) => task.passed && !passedAfter.has(task.id))
        .map((task) => task.id)
    return {
        passRateHolds: lost.length === 0 && b.passed >= a.passed,
        fasterTasks: b.medianSeconds < a.medianSeconds,
        fewerPictureTokens: b.pictureTokens < a.pictureTokens,
        smallerPictures: b.stepPictureBytes < a.stepPictureBytes,
        lost,
    }
}

export const compareMarkdown = (before: BenchRun, after: BenchRun): string => {
    const a = summarize(before)
    const b = summarize(after)
    const verdict = compareRuns(before, after)
    const name = (run: BenchRun, fallback: string) => run.label || fallback
    const row = (what: string, x: number, y: number, show: (value: number) => string) =>
        line([what, show(x), show(y), change(x, y)])
    const count = (value: number) => String(value)
    const ms = (value: number) => `${Math.round(value)} ms`
    const afterById = new Map(after.tasks.map((task) => [task.id, task]))
    const result = (task?: BenchTaskResult) => (!task ? 'not run' : task.passed ? 'pass' : 'fail')
    return [
        `# Screen benchmark: ${name(before, 'first')} against ${name(after, 'second')}`,
        '',
        `- first: ${before.model}, ${settings(before)} (${before.startedAt})`,
        `- second: ${after.model}, ${settings(after)} (${after.startedAt})`,
        '',
        line(['', 'first', 'second', 'change']),
        line(['---', '---', '---', '---']),
        line([
            'tasks passed',
            `${a.passed} of ${a.total}`,
            `${b.passed} of ${b.total}`,
            change(a.passed, b.passed),
        ]),
        row('median time of a task', a.medianSeconds, b.medianSeconds, (v) => `${v.toFixed(1)} s`),
        row('steps', a.steps, b.steps, count),
        row('one step: model', a.stepModelMs, b.stepModelMs, ms),
        row('one step: input to still screen', a.stepStableMs, b.stepStableMs, ms),
        row('one step: capture and send', a.stepCaptureSendMs, b.stepCaptureSendMs, ms),
        row('one picture', a.stepPictureBytes, b.stepPictureBytes, kb),
        row('picture tokens (estimate)', a.pictureTokens, b.pictureTokens, count),
        row('input tokens', a.inputTokens, b.inputTokens, count),
        row('cost', a.costUsd, b.costUsd, (v) => `$${v.toFixed(3)}`),
        '',
        line(['task', 'first', 'second', 'steps', 'time']),
        line(['---', '---', '---', '---', '---']),
        ...before.tasks.map((task) => {
            const other = afterById.get(task.id)
            return line([
                task.id,
                result(task),
                result(other),
                other ? `${task.steps} to ${other.steps}` : String(task.steps),
                other
                    ? `${task.seconds.toFixed(1)} s to ${other.seconds.toFixed(1)} s`
                    : `${task.seconds.toFixed(1)} s`,
            ])
        }),
        '',
        verdict.passRateHolds
            ? 'The pass rate is the same or better.'
            : `The pass rate is worse${verdict.lost.length > 0 ? `: ${verdict.lost.join(', ')} passed before and not now` : ''}. Do not keep the change.`,
        `The median time of a task is ${verdict.fasterTasks ? 'lower' : 'not lower'}.`,
        ...(before.model !== after.model
            ? ['The two runs used different models: the numbers do not compare one switch.']
            : []),
        '',
    ].join('\n')
}

export const preflightMarkdown = (results: PreflightResult[]): string =>
    [
        line(['task', 'result', 'setup', 'picture', 'capture']),
        line(['---', '---', '---', '---', '---']),
        ...results.map((result) =>
            line([
                result.id,
                result.ok ? 'ok' : oneLine(result.problem ?? 'failed'),
                `${result.setupSeconds.toFixed(1)} s`,
                kb(result.pictureBytes),
                `${result.captureMs} ms`,
            ])
        ),
        '',
    ].join('\n')
