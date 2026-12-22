/**
 * Work that does not hold up the agent (the step reports of the computer tool): one task at
 * a time, in the order it was added. A task that fails is logged and the next one runs.
 */

/** the end of a run does not wait longer than this for the last reports */
export const DRAIN_MAX_MS = 10_000

export type StepQueue = {
    add: (task: () => Promise<unknown>) => void
    /** waits until every added task ended; never throws */
    drain: (maxMs?: number) => Promise<void>
}

export const createStepQueue = (name: string): StepQueue => {
    let last: Promise<void> = Promise.resolve()
    let waiting = 0

    const add = (task: () => Promise<unknown>) => {
        waiting += 1
        last = last
            .then(task)
            .then(() => undefined)
            .catch((error: unknown) => {
                console.warn(`[${name}] could not report a step:`, (error as Error)?.message)
            })
            .finally(() => {
                waiting -= 1
            })
    }

    const drain = async (maxMs = DRAIN_MAX_MS) => {
        if (waiting === 0) return
        let timer: ReturnType<typeof setTimeout> | undefined
        const limit = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, maxMs)
        })
        // a task added while this waits is waited for too
        const empty = async () => {
            while (waiting > 0) await last
        }
        await Promise.race([empty(), limit])
        clearTimeout(timer)
        if (waiting > 0) console.warn(`[${name}] ${waiting} step reports did not end in time`)
    }

    return { add, drain }
}
