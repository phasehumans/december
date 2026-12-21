import {
    RUN_REPLAY_MAX_EVENTS,
    RUN_REPLAY_TTL_SECONDS,
    runReplayKey,
    runSeqBase,
} from '@december/shared'

import type Redis from 'ioredis'

/**
 * S2-A: numbers the events of one run and keeps them in Redis while it works, so a chat that
 * opens mid-run (or after a network drop) can ask the server for what it missed.
 *
 * `keep` sends its commands on the same connection as the publish that follows it, so an
 * event is always in the list before any tab can hear it: a tab that joins and then reads
 * the list misses nothing.
 */
export const createRunReplay = (data: { redis: Redis | null; sessionId: string; now?: number }) => {
    const { redis, sessionId, now } = data
    const key = runReplayKey(sessionId)
    let seq = runSeqBase(now ?? Date.now())
    let sent = false
    const ready = () => Boolean(redis && redis.status === 'ready')

    /** the event with its number, as the text that is kept and sent */
    const stamp = (event: Record<string, unknown>): string => {
        seq += 1
        sent = true
        return JSON.stringify({ ...event, seq })
    }

    const keep = (json: string) => {
        if (!ready()) return
        redis!
            .multi()
            .rpush(key, json)
            .ltrim(key, -RUN_REPLAY_MAX_EVENTS, -1)
            .expire(key, RUN_REPLAY_TTL_SECONDS)
            .exec()
            .catch((error: unknown) => {
                console.warn(`[RUN REPLAY] could not keep an event of ${sessionId}`, error)
            })
    }

    /** the list of the run is dropped: at its start (one a crash left) and at its end */
    const clear = async () => {
        if (!ready()) return
        await redis!.del(key).catch((error: unknown) => {
            console.warn(`[RUN REPLAY] could not clear the events of ${sessionId}`, error)
        })
    }

    return {
        stamp,
        keep,
        clear,
        /** the number of the last event sent, or null before the first one */
        lastSeq: () => (sent ? seq : null),
    }
}

/**
 * S3-A: the saves of a run, one after another, behind the stream. The loop sends each event
 * at once and does not wait for the database. A save that finds the run taken by another
 * worker (a stale lease) is kept in `fenced`, and the loop stops at its next event.
 */
export const createSaveQueue = (data: {
    sessionId: string
    isFence: (error: unknown) => boolean
}) => {
    const { sessionId, isFence } = data
    let tail: Promise<void> = Promise.resolve()
    let fenced: unknown = null

    const enqueue = (save: () => Promise<void>): Promise<void> => {
        tail = tail.then(save).catch((error: unknown) => {
            if (isFence(error)) {
                fenced ??= error
                return
            }
            console.error(`[WORKER LISTENER] a save of session ${sessionId} failed:`, error)
        })
        return tail
    }

    return {
        enqueue,
        /** waits for every save queued so far */
        drain: () => tail,
        fenced: () => fenced,
    }
}
