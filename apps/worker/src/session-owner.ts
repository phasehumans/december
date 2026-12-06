import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

/**
 * One worker serves a session's terminal (B3) and its screen frames (CV-B). Every worker
 * gets the open and close messages; the first to claim a Redis key serves, the others
 * ignore the session. The worker that holds the sandbox in memory claims at once; the
 * others wait a moment, so the holder wins when it is there.
 */

/** this worker, unique across hosts and restarts */
export const WORKER_ID = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`

const OWNER_TTL_SECONDS = 60
/** how long a worker with no sandbox in memory waits before it claims */
export const OWNER_DEFER_MS = 250
/** a viewer that has not been heard of for this long is gone (the server refreshes every 30 s) */
export const VIEWER_TTL_MS = 75_000

/** the part of an ioredis client the claim needs */
export interface OwnerRedis {
    set?: (...args: any[]) => Promise<unknown>
    get?: (key: string) => Promise<string | null>
    expire?: (key: string, seconds: number) => Promise<unknown>
    eval?: (...args: any[]) => Promise<unknown>
    status?: string
}

interface ClaimOwner {
    redis: OwnerRedis | null
    key: string
    /** this worker holds the sandbox in memory */
    hasLocal: boolean
    sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * True when this worker serves the key. With no Redis (one worker, tests) the worker
 * serves. When Redis fails, only the holder of the sandbox serves: two workers never make
 * two shells.
 */
export const claimOwner = async (data: ClaimOwner): Promise<boolean> => {
    const { redis, key, hasLocal, sleep = defaultSleep } = data
    if (!redis || typeof redis.set !== 'function') return true
    if (redis.status !== undefined && redis.status !== 'ready') return hasLocal
    try {
        if (!hasLocal) await sleep(OWNER_DEFER_MS)
        const result = await redis.set(key, WORKER_ID, 'EX', OWNER_TTL_SECONDS, 'NX')
        if (result === 'OK') return true
        const current = typeof redis.get === 'function' ? await redis.get(key) : null
        if (current === WORKER_ID) {
            if (typeof redis.expire === 'function') await redis.expire(key, OWNER_TTL_SECONDS)
            return true
        }
        return false
    } catch (error) {
        console.warn(`[SessionOwner] could not claim ${key}:`, (error as Error)?.message || error)
        return hasLocal
    }
}

// deletes the key only while this worker holds it
const RELEASE_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`

/** gives the key up, so another worker (the one that starts the sandbox) can claim it */
export const releaseOwner = async (data: { redis: OwnerRedis | null; key: string }) => {
    const { redis, key } = data
    if (!redis || typeof redis.eval !== 'function') return
    if (redis.status !== undefined && redis.status !== 'ready') return
    await redis.eval(RELEASE_SCRIPT, 1, key, WORKER_ID).catch((error: unknown) => {
        console.warn(`[SessionOwner] could not release ${key}:`, (error as Error)?.message || error)
    })
}

/** true while this worker still holds the key; pushes its expiry forward */
export const refreshOwner = async (data: {
    redis: OwnerRedis | null
    key: string
}): Promise<boolean> => {
    const { redis, key } = data
    if (!redis || typeof redis.get !== 'function') return true
    if (redis.status !== undefined && redis.status !== 'ready') return true
    try {
        const current = await redis.get(key)
        if (current !== null && current !== WORKER_ID) return false
        if (current === null) {
            // the key ran out (a slow tick): take it again unless someone else did
            const result = await redis.set?.(key, WORKER_ID, 'EX', OWNER_TTL_SECONDS, 'NX')
            return result === 'OK'
        }
        if (typeof redis.expire === 'function') await redis.expire(key, OWNER_TTL_SECONDS)
        return true
    } catch (error) {
        // Redis is down: keep serving; the claim is checked again on the next tick
        console.warn(`[SessionOwner] could not refresh ${key}:`, (error as Error)?.message || error)
        return true
    }
}

/** the sockets that look at a session's terminal or screen, on every worker */
export class ViewerSet {
    private viewers = new Map<string, Map<string, number>>()

    add(sessionId: string, socketId: string | undefined, now = Date.now()): void {
        const id = socketId || 'unknown'
        const map = this.viewers.get(sessionId) ?? new Map<string, number>()
        map.set(id, now)
        this.viewers.set(sessionId, map)
    }

    remove(sessionId: string, socketId: string | undefined): void {
        const map = this.viewers.get(sessionId)
        if (!map) return
        map.delete(socketId || 'unknown')
        if (map.size === 0) this.viewers.delete(sessionId)
    }

    count(sessionId: string, now = Date.now()): number {
        const map = this.viewers.get(sessionId)
        if (!map) return 0
        for (const [id, seenAt] of map) {
            if (now - seenAt > VIEWER_TTL_MS) map.delete(id)
        }
        if (map.size === 0) this.viewers.delete(sessionId)
        return map.size
    }

    sessions(): string[] {
        return Array.from(this.viewers.keys())
    }

    clear(): void {
        this.viewers.clear()
    }
}

/** runs the jobs of one key in order, one at a time (keystrokes must not swap places) */
export class KeyedQueue {
    private tails = new Map<string, Promise<unknown>>()

    run<T>(key: string, job: () => Promise<T>): Promise<T> {
        const previous = this.tails.get(key) ?? Promise.resolve()
        const next = previous.then(job, job)
        const tail = next.catch(() => {
            // Intentionally swallowed: the caller gets the error; the queue goes on
        })
        this.tails.set(key, tail)
        void tail.then(() => {
            if (this.tails.get(key) === tail) this.tails.delete(key)
        })
        return next
    }
}
