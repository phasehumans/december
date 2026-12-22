/**
 * F0: where the time of a cloud run goes. One record per run: each start step in ms, the
 * first word of the model, and the totals of the model and the tools. A record goes to the
 * log as one JSON line and to a capped Redis list, which scripts/run-timing.ts sums up. It
 * holds names and numbers only: no prompt, no command, no repository.
 */

export const RUN_TIMING_KEY = 'run_timing'
export const RUN_TIMING_KEPT = 2000

/** where the computer of a run came from */
export type ComputerSource = 'new' | 'snapshot' | 'warm' | 'resumed' | 'running'

export interface RunTiming {
    sessionId: string
    /** when the job was queued (epoch ms) */
    queuedAt: number
    source?: ComputerSource
    /** ms of each start step, by name; steps that run together overlap */
    steps: Record<string, number>
    /** ms from the queue to the first text, thought or tool call of the model */
    firstOutputMs?: number
    modelMs: number
    modelTurns: number
    toolMs: number
    toolCalls: number
    totalMs?: number
}

interface TimingRedis {
    status?: string
    lpush: (key: string, value: string) => Promise<unknown>
    ltrim: (key: string, start: number, stop: number) => Promise<unknown>
}

const OUTPUT_EVENTS = new Set(['StreamChunk', 'ThinkingChunk', 'ToolCallStart'])

const open = new Map<string, RunTiming>()

const start = (data: { sessionId: string; queuedAt?: number }): void => {
    const { sessionId, queuedAt = Date.now() } = data
    open.set(sessionId, {
        sessionId,
        queuedAt,
        steps: { queue: Math.max(0, Date.now() - queuedAt) },
        modelMs: 0,
        modelTurns: 0,
        toolMs: 0,
        toolCalls: 0,
    })
}

const setSource = (sessionId: string, source: ComputerSource): void => {
    const timing = open.get(sessionId)
    if (timing) timing.source = source
}

/** runs a step and keeps its time, also when it fails; a session with no record only runs it */
const step = async <T>(sessionId: string, name: string, run: () => Promise<T>): Promise<T> => {
    const from = Date.now()
    try {
        return await run()
    } finally {
        const timing = open.get(sessionId)
        if (timing) timing.steps[name] = (timing.steps[name] ?? 0) + (Date.now() - from)
    }
}

/**
 * Reads the events of the run. A model turn runs from TurnStart to its first tool call or
 * its end; the time of tools is the time some tool worked, so calls that ran together count
 * once.
 */
const watch = (sessionId: string, now: () => number = Date.now) => {
    let turnFrom: number | null = null
    let toolsFrom: number | null = null
    const running = new Set<string>()
    const closeModel = (timing: RunTiming) => {
        if (turnFrom === null) return
        timing.modelMs += now() - turnFrom
        timing.modelTurns += 1
        turnFrom = null
    }
    return (event: any): void => {
        const timing = open.get(sessionId)
        if (!timing) return
        const type = event?.type
        if (timing.firstOutputMs === undefined && OUTPUT_EVENTS.has(type)) {
            timing.firstOutputMs = now() - timing.queuedAt
        }
        if (type === 'TurnStart') turnFrom = now()
        else if (type === 'ToolCallStart') {
            closeModel(timing)
            if (running.size === 0) toolsFrom = now()
            running.add(String(event.toolCall?.id ?? timing.toolCalls))
            timing.toolCalls += 1
        } else if (type === 'ToolCallResult') {
            running.delete(String(event.result?.toolCallId ?? ''))
            if (running.size === 0 && toolsFrom !== null) {
                timing.toolMs += now() - toolsFrom
                toolsFrom = null
            }
        } else if (type === 'TurnEnd' || type === 'AgentEnd') closeModel(timing)
    }
}

/** closes the record of a run, once, and keeps it. never throws */
const finish = async (data: {
    sessionId: string
    redis?: TimingRedis | null
}): Promise<RunTiming | null> => {
    const { sessionId, redis } = data
    const timing = open.get(sessionId)
    if (!timing) return null
    open.delete(sessionId)
    timing.totalMs = Date.now() - timing.queuedAt
    const line = JSON.stringify(timing)
    console.log(`[RUN TIMING] ${line}`)
    if (redis && (redis.status === undefined || redis.status === 'ready')) {
        try {
            await redis.lpush(RUN_TIMING_KEY, line)
            await redis.ltrim(RUN_TIMING_KEY, 0, RUN_TIMING_KEPT - 1)
        } catch (error) {
            console.warn('[RUN TIMING] could not keep the record:', (error as Error)?.message)
        }
    }
    return timing
}

/** a run that never started: its record goes */
const drop = (sessionId: string): void => {
    open.delete(sessionId)
}

export const runTiming = { start, setSource, step, watch, finish, drop }

/** the value at a share (0.5, 0.9) of a list, or null for an empty one */
export const percentile = (values: number[], share: number): number | null => {
    if (values.length === 0) return null
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? null
}
