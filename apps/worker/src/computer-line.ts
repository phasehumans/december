/**
 * The line of the runs that wait for a free computer, in redis, so it holds across
 * all workers: the run that has waited the longest gets the next one.
 *
 * There is one line for the E2B account and one for each user. A run that waits for the
 * user's own limit stands in the line of the user only, so it does not hold up the runs of
 * other users. A run stands in one line at a time.
 *
 * A place is the time the run began to wait. It stays the same when the run changes lines or
 * goes on on another worker. The run renews its place while it waits: a place with no sign of
 * life for DEAD_AFTER_MS (its worker was killed) is taken out by the next look.
 *
 * Redis down: nobody knows the order, so every run may try, as it did before the line.
 */
import type Redis from 'ioredis'

export type LineScope = 'account' | 'user'
type LineRedis = Pick<Redis, 'eval' | 'zrem' | 'status'>

const RENEW_MS = 10_000
const DEAD_AFTER_MS = 45_000
/** a line with nobody in it is gone after this */
const LINE_KEEP_MS = 60 * 60 * 1000

const lineKeys = (scope: LineScope, userId: string): [string, string] => {
    const line = scope === 'account' ? 'computer_line:account' : `computer_line:user:${userId}`
    return [line, `${line}:seen`]
}

// takes the dead places out, puts this run in when ARGV[2] is not empty, and says how many
// runs began to wait before ARGV[3]. the clock is the one of redis: the workers share it
const LOOK_SCRIPT = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local dead = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now - ARGV[4])
for _, id in ipairs(dead) do
    redis.call('ZREM', KEYS[1], id)
    redis.call('ZREM', KEYS[2], id)
end
if ARGV[2] ~= '' then
    redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
    redis.call('ZADD', KEYS[2], now, ARGV[1])
    redis.call('PEXPIRE', KEYS[1], ARGV[5])
    redis.call('PEXPIRE', KEYS[2], ARGV[5])
    return redis.call('ZRANK', KEYS[1], ARGV[1])
end
local before = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', '(' .. ARGV[3])
local ahead = 0
for _, id in ipairs(before) do
    if id ~= ARGV[1] then ahead = ahead + 1 end
end
return ahead
`

const look = async (data: {
    redis: LineRedis
    scope: LineScope
    userId: string
    sessionId: string
    since: number
    join: boolean
}): Promise<number> => {
    const { redis, scope, userId, sessionId, since, join } = data
    const [line, seen] = lineKeys(scope, userId)
    try {
        const ahead = await redis.eval(
            LOOK_SCRIPT,
            2,
            line,
            seen,
            sessionId,
            join ? '1' : '',
            String(since),
            String(DEAD_AFTER_MS),
            String(LINE_KEEP_MS)
        )
        return Number(ahead) || 0
    } catch (error) {
        console.warn('[COMPUTER LINE] could not read the line:', (error as Error)?.message)
        return 0
    }
}

/** the runs that waited longer than a start. A start that never waited is behind them all */
export interface PlacesAhead {
    /** a run of the same user waits for one of the user's computers */
    behindUser: boolean
    /** a run waits for a computer of the account */
    behindAccount: boolean
}

export const readPlacesAhead = async (data: {
    redis: LineRedis | null
    userId: string
    sessionId: string
    since?: number
}): Promise<PlacesAhead> => {
    const { redis, userId, sessionId, since = Date.now() } = data
    if (!redis) return { behindUser: false, behindAccount: false }
    const ahead = (scope: LineScope) =>
        look({ redis, scope, userId, sessionId, since, join: false })
    const [user, account] = await Promise.all([ahead('user'), ahead('account')])
    return { behindUser: user > 0, behindAccount: account > 0 }
}

/** true when a run waits for a computer of the account: no computer is made on a guess then */
export const isAnyoneWaiting = async (redis: LineRedis): Promise<boolean> =>
    (await readPlacesAhead({ redis, userId: '', sessionId: '' })).behindAccount

export interface PlaceInLine {
    /** stands in this line, and in no other. renews the place when it is there already */
    stand: (scope: LineScope) => Promise<void>
    /** renews the place. true when no run in the line waited longer */
    isFirst: () => Promise<boolean>
    /** out of the line: the run has its computer, was stopped, or gave up */
    leave: () => Promise<void>
}

/** the place of one run, from its first wait until it leaves */
export const createPlaceInLine = (data: {
    redis: LineRedis
    userId: string
    sessionId: string
    since: number
    renewMs?: number
}): PlaceInLine => {
    const { redis, userId, sessionId, since, renewMs = RENEW_MS } = data
    let scope: LineScope | null = null
    let timer: ReturnType<typeof setInterval> | null = null
    // the redis steps go one after the other: a renewal must not put a run back that left
    let last: Promise<unknown> = Promise.resolve()
    const inOrder = <T>(step: () => Promise<T>): Promise<T> => {
        const next = last.then(step)
        last = next.catch(() => {
            // Intentionally swallowed: the caller of the step gets the error
        })
        return next
    }

    const stepOut = async (from: LineScope) => {
        const [line, seen] = lineKeys(from, userId)
        await Promise.all([redis.zrem(line, sessionId), redis.zrem(seen, sessionId)]).catch(
            (error: unknown) => {
                // the place runs out by itself
                console.warn('[COMPUTER LINE] could not leave the line:', (error as Error)?.message)
            }
        )
    }
    const renew = () =>
        inOrder(async () =>
            scope ? look({ redis, scope, userId, sessionId, since, join: true }) : 0
        )

    return {
        stand: async (next) => {
            await inOrder(async () => {
                if (scope && scope !== next) await stepOut(scope)
                scope = next
            })
            await renew()
            if (!timer) {
                // a try for the computer can take longer than a place lives
                timer = setInterval(() => void renew(), renewMs)
                timer.unref?.()
            }
        },
        isFirst: async () => (await renew()) === 0,
        leave: async () => {
            if (timer) clearInterval(timer)
            timer = null
            await inOrder(async () => {
                const from = scope
                scope = null
                if (from) await stepOut(from)
            })
        },
    }
}
