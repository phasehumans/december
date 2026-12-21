/**
 * S2-A (chat sync review J2pTME27uV1bPqFvB3KdBc): the events of the run that works now, kept
 * so a chat that opens mid-run, or comes back after a network drop, can ask for "everything
 * after N" and miss nothing.
 *
 * The worker numbers each event of a run (`seq`) and keeps it in a Redis list while the run
 * works. Each saved assistant message keeps the number of the last event it holds
 * (`Message.streamSeq`), so the chat asks for the events after the newest saved one. The
 * list is cleared when a run starts and when it ends.
 */

/** the Redis list of the run that works now in one session */
export const runReplayKey = (sessionId: string) => `session_replay:${sessionId}`

/** the most events one list keeps: a very long run drops its oldest */
export const RUN_REPLAY_MAX_EVENTS = 20_000

/** a list a worker left behind (a crash) is gone after this long */
export const RUN_REPLAY_TTL_SECONDS = 6 * 60 * 60

/**
 * The first number of a run. Numbers grow from run to run, so the number saved on a message
 * of an earlier run is below every event of a later one. Seconds times a million stays a
 * safe integer, and a run never sends a million events in a second.
 */
export const runSeqBase = (nowMs: number) => Math.floor(nowMs / 1000) * 1_000_000

/** the number the worker put on a relayed event, or null for an event without one */
export const eventSeqOf = (event: unknown): number | null => {
    if (!event || typeof event !== 'object') return null
    const seq = (event as { seq?: unknown }).seq
    return typeof seq === 'number' && Number.isFinite(seq) ? seq : null
}

/** what the server answers a chat that asks for the events after a number */
export interface RunReplay {
    /** a run keeps a list now: false while no run works (also before its agent starts) */
    live: boolean
    /** the events after the number asked for, oldest first */
    events: Record<string, unknown>[]
}

/** the events of a kept list that come after `after`, oldest first */
export const eventsAfter = (raw: string[], after: number): Record<string, unknown>[] => {
    const events: Record<string, unknown>[] = []
    for (const item of raw) {
        let event: unknown
        try {
            event = JSON.parse(item)
        } catch {
            // a cut or broken item is skipped: the ones around it still show
            continue
        }
        const seq = eventSeqOf(event)
        if (seq !== null && seq > after) events.push(event as Record<string, unknown>)
    }
    return events
}
