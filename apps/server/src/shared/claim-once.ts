import { redisClient } from '../config/redis'

/**
 * Every server node gets the worker's session events (socket.ts relays them), so a side
 * effect such as an email must be claimed first. Redis makes the claim across nodes; with
 * no Redis (tests, local) a map in this process does.
 */

const local = new Map<string, number>()

const redisReady = () => redisClient !== undefined && redisClient.status === 'ready'

const localHas = (key: string) => {
    const expiresAt = local.get(key)
    if (expiresAt === undefined) return false
    if (expiresAt > Date.now()) return true
    local.delete(key)
    return false
}

/** true for the first caller of a key until it expires, false for every other one */
export const claimOnce = async (key: string, ttlSeconds: number): Promise<boolean> => {
    if (redisReady()) {
        try {
            return (await redisClient!.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK'
        } catch (error) {
            // Intentionally swallowed: fall back to this process so the event is not lost
            console.warn('[claimOnce] redis failed, using local state', error)
        }
    }
    if (localHas(key)) return false
    local.set(key, Date.now() + ttlSeconds * 1000)
    return true
}

/** marks a key for a while, for a later takeFlag */
export const setFlag = async (key: string, ttlSeconds: number): Promise<void> => {
    if (redisReady()) {
        try {
            await redisClient!.set(key, '1', 'EX', ttlSeconds)
            return
        } catch (error) {
            // Intentionally swallowed: fall back to this process
            console.warn('[setFlag] redis failed, using local state', error)
        }
    }
    local.set(key, Date.now() + ttlSeconds * 1000)
}

/** true when the key was marked; the mark is removed */
export const takeFlag = async (key: string): Promise<boolean> => {
    if (redisReady()) {
        try {
            return (await redisClient!.getdel(key)) !== null
        } catch (error) {
            // Intentionally swallowed: fall back to this process
            console.warn('[takeFlag] redis failed, using local state', error)
        }
    }
    const had = localHas(key)
    local.delete(key)
    return had
}

/** gives a claim back before it runs out, so the next caller of the key gets it */
export const releaseClaim = async (key: string): Promise<void> => {
    local.delete(key)
    if (!redisReady()) return
    try {
        await redisClient!.del(key)
    } catch (error) {
        // the claim runs out by itself
        console.warn('[releaseClaim] redis failed', error)
    }
}

/**
 * Runs fn while it holds the key, so two callers of one key never run it at the same time
 * (two webhooks for one pull request). Waits up to waitMs for the key, then runs anyway: a
 * lock that was never released must not stop the work.
 */
export const withClaim = async <T>(
    key: string,
    fn: () => Promise<T>,
    options: { ttlSeconds?: number; waitMs?: number; stepMs?: number } = {}
): Promise<T> => {
    const { ttlSeconds = 60, waitMs = 8000, stepMs = 200 } = options
    const until = Date.now() + waitMs
    let held = await claimOnce(key, ttlSeconds)
    while (!held && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, stepMs))
        held = await claimOnce(key, ttlSeconds)
    }
    if (!held) console.warn(`[withClaim] ${key} is still held after ${waitMs}ms, going on`)
    try {
        return await fn()
    } finally {
        if (held) await releaseClaim(key)
    }
}
