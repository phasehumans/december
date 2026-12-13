import rateLimit from 'express-rate-limit'
import jwt from 'jsonwebtoken'
import RedisStore from 'rate-limit-redis'

import { redisClient } from '../config/redis'
import { env } from '../env'
import { extractToken } from '../modules/auth/auth.utils'

import type { Request } from 'express'

export interface RateLimiterOptions {
    windowMs?: number
    limit?: number
    max?: number
    message?: string
    prefix?: string
    /** counts by this key (e.g. one session) instead of the user; null falls back to the user */
    keyBy?: (req: Request) => string | null
}

export const createRateLimiter = (options: RateLimiterOptions = {}) => {
    const windowMs = options.windowMs || 15 * 60 * 1000
    const limit = options.limit || options.max || 500
    const message = options.message || 'Too many requests, please try again later.'
    const prefix = options.prefix || 'rl:default:'

    const store = redisClient
        ? new RedisStore({
              sendCommand: async (...args: string[]) => {
                  try {
                      return await (redisClient as any).call(...args)
                  } catch (err) {
                      console.error('[RateLimiter Redis Command Error]', err)
                      throw err
                  }
              },
              prefix,
          })
        : undefined

    return rateLimit({
        windowMs,
        limit,
        standardHeaders: true,
        legacyHeaders: false,
        passOnStoreError: true,
        ...(store ? { store } : {}),
        validate: { keyGeneratorIpFallback: false, xForwardedForHeader: false },
        keyGenerator: (req) => {
            const own = options.keyBy?.(req)
            if (own) return own

            const user = (req as any).tokenUser || (req as any).user
            if (user?.userId) {
                return `user:${user.userId}`
            }

            const token = extractToken(req) || req.cookies?.refreshToken
            if (token) {
                try {
                    const decoded = jwt.decode(token) as {
                        userId?: string
                    } | null
                    if (decoded?.userId) {
                        return `user:${decoded.userId}`
                    }
                } catch {
                    // Intentionally swallowed: invalid token format fallback to IP
                }
            }

            const apiKey = req.headers['x-api-key']
            if (apiKey && typeof apiKey === 'string') {
                return `token:${apiKey}`
            }

            const clientIp = req.ip || req.socket.remoteAddress || 'unknown'
            return `ip:${clientIp}`
        },
        handler: (req, res) => {
            const resetTime = (req as any).rateLimit?.resetTime
            const retryAfterSec =
                resetTime instanceof Date
                    ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
                    : Math.ceil(windowMs / 1000)
            res.status(429).json({
                success: false,
                message,
                error: {
                    code: 'RATE_LIMIT_EXCEEDED',
                    retryAfter: retryAfterSec,
                },
            })
        },
    })
}

const isDevelopment = env.NODE_ENV === 'development'

// Global baseline rate limiter (RATE_LIMIT_GLOBAL per 15 min; empty: 1000, 5000 in dev)
export const globalRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.RATE_LIMIT_GLOBAL ?? (isDevelopment ? 5000 : 1000),
    message: 'Global API rate limit exceeded',
    prefix: 'rl:global:',
})

// Strict rate limiters for specific sensitive modules
export const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.RATE_LIMIT_AUTH ?? (isDevelopment ? 100 : 30),
    message: 'Too many sign-in attempts. Try again in 15 minutes.',
    prefix: 'rl:auth:',
})

export const refreshRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.RATE_LIMIT_REFRESH ?? (isDevelopment ? 500 : 150),
    message: 'Too many session refresh requests, please try again later',
    prefix: 'rl:refresh:',
})

export const runtimeRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_RUNTIME,
    message: 'Too many runtime execution requests, please try again in a minute',
    prefix: 'rl:runtime:',
})

export const cliRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_CLI,
    message: 'CLI rate limit exceeded',
    prefix: 'rl:cli:',
})

export const deviceCodeLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    limit: env.RATE_LIMIT_DEVICE_CODE,
    message: 'Too many device code generation requests, please try again after 5 minutes',
    prefix: 'rl:device:',
})

export const deviceTokenPollLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.RATE_LIMIT_DEVICE_POLL,
    message: 'Too many device token polling requests, please try again later',
    prefix: 'rl:device-poll:',
})

// Alias export for backward compatibility
export const apiRateLimiter = globalRateLimiter
