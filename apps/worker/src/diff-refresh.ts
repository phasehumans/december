import { DIFF_REFRESH_CHANNEL_PREFIX } from '@december/shared'

import { subscribeWhenReady } from './redis-subscriber'

/**
 * The saved diff of a session (redis `session_git_diff:`) is read after the steps of a run.
 * A file the user saves or undoes in the Editor changes the diff with no run, so the server
 * asks for one more read here.
 */

export const DIFF_REFRESH_PATTERN = `${DIFF_REFRESH_CHANNEL_PREFIX}*`

/** the part of the worker's redis subscriber this needs */
interface DiffRefreshSubscriber {
    status?: string
    connect?: () => Promise<unknown>
    psubscribe: (pattern: string) => Promise<unknown>
    on: (event: any, handler: (...args: any[]) => void) => unknown
}

export const startDiffRefresh = (data: {
    redis: DiffRefreshSubscriber
    /** the running sandbox of a session, or null. it must not wake a paused one */
    getSandbox: (sessionId: string) => Promise<unknown | null>
    readDiff: (sessionId: string, sandbox: any) => Promise<unknown>
}): void => {
    const { redis, getSandbox, readDiff } = data
    subscribeWhenReady({
        client: redis,
        subscribe: () => redis.psubscribe(DIFF_REFRESH_PATTERN),
        label: 'DIFF REFRESH',
    })
    const refresh = async (sessionId: string) => {
        try {
            const sandbox = await getSandbox(sessionId)
            if (sandbox) await readDiff(sessionId, sandbox)
        } catch (error) {
            // the diff of the last run stays; the next run reads it again
            console.warn(`[DIFF REFRESH] could not read the diff of ${sessionId}:`, error)
        }
    }
    redis.on('pmessage', (_pattern: string, channel: string) => {
        if (!channel.startsWith(DIFF_REFRESH_CHANNEL_PREFIX)) return
        const sessionId = channel.slice(DIFF_REFRESH_CHANNEL_PREFIX.length)
        if (sessionId) void refresh(sessionId)
    })
}
