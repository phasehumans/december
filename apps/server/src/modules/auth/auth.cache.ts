import { redisClient } from '../../config/redis'

import type { CachedSessionData } from './auth.types'

interface CacheEntry {
    data: CachedSessionData
    expiresAt: number
}

const DEFAULT_TTL_MS = 15 * 60 * 1000 // 15 minutes TTL for local fallback memory
const REDIS_TTL_MS = 15 * 60 * 1000 // 15 minutes TTL for Redis cache

class SessionCache {
    private cache = new Map<string, CacheEntry>()

    async get(sessionId: string): Promise<CachedSessionData | null> {
        // 1. If Redis is ready, fetch directly from Redis for zero-database validation and instant cross-node revocation
        if (redisClient && redisClient.status === 'ready') {
            try {
                const dataStr = await redisClient.get(`sess:cache:${sessionId}`)
                if (dataStr) {
                    const parsed = JSON.parse(dataStr) as CachedSessionData
                    if (parsed.expiresAt) {
                        parsed.expiresAt = new Date(parsed.expiresAt)
                    }
                    return parsed
                }
                return null
            } catch (err) {
                // Intentionally swallowed: fallback to local memory cache if Redis command fails
                console.error('[SessionCache Redis Get Error]', err)
            }
        }

        // 2. Fallback to local memory cache if Redis is unavailable or offline
        const entry = this.cache.get(sessionId)
        if (entry) {
            if (Date.now() <= entry.expiresAt) {
                return entry.data
            }
            this.cache.delete(sessionId)
        }

        return null
    }

    async set(sessionId: string, data: CachedSessionData, ttlMs = REDIS_TTL_MS): Promise<void> {
        // Maintain local fallback memory entry
        this.cache.set(sessionId, {
            data,
            expiresAt: Date.now() + ttlMs,
        })

        if (redisClient && redisClient.status === 'ready') {
            try {
                const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000))
                await redisClient.set(`sess:cache:${sessionId}`, JSON.stringify(data), 'EX', ttlSec)
                if (data.userId) {
                    await redisClient.sadd(`user:sessions:${data.userId}`, sessionId)
                    await redisClient.expire(`user:sessions:${data.userId}`, 30 * 24 * 60 * 60)
                }
            } catch (err) {
                console.error('[SessionCache Redis Set Error]', err)
            }
        }
    }

    async invalidate(sessionId: string): Promise<void> {
        this.cache.delete(sessionId)
        if (redisClient && redisClient.status === 'ready') {
            try {
                await redisClient.del(`sess:cache:${sessionId}`)
            } catch (err) {
                console.error('[SessionCache Redis Invalidate Error]', err)
            }
        }
    }

    async invalidateUser(userId: string): Promise<void> {
        for (const [sessionId, entry] of this.cache.entries()) {
            if (entry.data.userId === userId) {
                this.cache.delete(sessionId)
            }
        }
        if (redisClient && redisClient.status === 'ready') {
            try {
                const sessionIds = await redisClient.smembers(`user:sessions:${userId}`)
                if (sessionIds.length > 0) {
                    const keys = sessionIds.map((id) => `sess:cache:${id}`)
                    await redisClient.del(...keys)
                    await redisClient.del(`user:sessions:${userId}`)
                }
            } catch (err) {
                console.error('[SessionCache Redis InvalidateUser Error]', err)
            }
        }
    }

    clear(): void {
        this.cache.clear()
    }
}

export const sessionCache = new SessionCache()

const LOGIN_FAIL_WINDOW_SEC = 15 * 60
const LOGIN_MAX_FAILS = 10

/**
 * Wrong passwords per email, so one account cannot be guessed at from many addresses. After
 * LOGIN_MAX_FAILS in the window the email cannot log in with a password until the window ends
 * or the password is reset. Kept in Redis, or in memory when Redis is not ready.
 */
class LoginAttempts {
    private fails = new Map<string, { count: number; expiresAt: number }>()

    private key(email: string) {
        return `auth:login-fails:${email}`
    }

    async isLocked(email: string): Promise<boolean> {
        if (redisClient && redisClient.status === 'ready') {
            try {
                const count = Number(await redisClient.get(this.key(email))) || 0
                return count >= LOGIN_MAX_FAILS
            } catch (err) {
                console.error('[LoginAttempts Redis Get Error]', err)
            }
        }
        const entry = this.fails.get(email)
        if (!entry || entry.expiresAt <= Date.now()) return false
        return entry.count >= LOGIN_MAX_FAILS
    }

    async recordFail(email: string): Promise<void> {
        if (redisClient && redisClient.status === 'ready') {
            try {
                const count = await redisClient.incr(this.key(email))
                if (count === 1) await redisClient.expire(this.key(email), LOGIN_FAIL_WINDOW_SEC)
                return
            } catch (err) {
                console.error('[LoginAttempts Redis Incr Error]', err)
            }
        }
        const entry = this.fails.get(email)
        if (!entry || entry.expiresAt <= Date.now()) {
            this.fails.set(email, {
                count: 1,
                expiresAt: Date.now() + LOGIN_FAIL_WINDOW_SEC * 1000,
            })
            return
        }
        entry.count += 1
    }

    async clear(email: string): Promise<void> {
        this.fails.delete(email)
        if (redisClient && redisClient.status === 'ready') {
            try {
                await redisClient.del(this.key(email))
            } catch (err) {
                console.error('[LoginAttempts Redis Del Error]', err)
            }
        }
    }
}

export const loginAttempts = new LoginAttempts()
