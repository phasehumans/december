import {
    SANDBOX_OWN_PORTS,
    SEEN_PORTS_TTL_SECONDS,
    mergeSeenPorts,
    readSeenPorts,
    seenPortsKey,
} from '@december/shared'

import type Redis from 'ioredis'

/**
 * G4: every app port found listening in a session's sandbox is kept for 7 days, newest
 * first, so the Computer tab's ⋯ menu can show one that stopped as "not running". Never
 * fails the caller.
 */
export const rememberSeenPorts = async (data: {
    redis: Redis | null | undefined
    sessionId: string
    ports: number[]
}): Promise<number[]> => {
    const { redis, sessionId, ports } = data
    const appPorts = ports.filter((port) => !SANDBOX_OWN_PORTS.includes(port))
    if (!redis || redis.status !== 'ready' || appPorts.length === 0) return []
    try {
        const key = seenPortsKey(sessionId)
        const merged = mergeSeenPorts({ now: appPorts, seen: readSeenPorts(await redis.get(key)) })
        await redis.set(key, JSON.stringify(merged), 'EX', SEEN_PORTS_TTL_SECONDS)
        return merged
    } catch (error) {
        console.warn('[SeenPorts] could not keep the seen ports:', (error as Error)?.message)
        return []
    }
}
