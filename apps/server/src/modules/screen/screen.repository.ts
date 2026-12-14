import { prisma } from '@december/database'
import {
    machinePausingKey,
    parseScreenError,
    parseScreenSizeState,
    parseScreenSleep,
    parseScreenState,
    SCREEN_CONTROL_TTL_SECONDS,
    SCREEN_SIGNAL_CHANNEL,
    SCREEN_STATE_TTL_SECONDS,
    SCREEN_TICKET_TTL_SECONDS,
    SCREEN_USER_USED_TTL_SECONDS,
    screenKeys,
} from '@december/shared'

import { redisClient } from '../../config/redis'
import { AppError } from '../../shared/appError'

import type { SaveScreenSize, ScreenNoticeBlock, ScreenSession, ScreenTicket } from './screen.types'
import type {
    ScreenControlMode,
    ScreenSignal,
    ScreenSizeState,
    ScreenSleepState,
    ScreenStartErrorState,
    ScreenState,
} from '@december/shared'
import type Redis from 'ioredis'

/** the screen keeps its tickets, password and control in Redis: no Redis, no screen */
const redis = (): Redis => {
    if (!redisClient || redisClient.status !== 'ready') {
        throw new AppError('The computer screen is not available right now. Try again.', 503)
    }
    return redisClient
}

/** the sandbox fields of a session of this user, or null */
export async function findScreenSession(
    sessionId: string,
    userId: string
): Promise<ScreenSession | null> {
    return prisma.session.findFirst({
        where: { id: sessionId, userId },
        select: { id: true, vmId: true, sandboxStatus: true, sandboxStartedAt: true },
    })
}

/** the sandbox fields of a session, whoever owns it (the take over sweep has no user) */
export async function findSessionSandbox(sessionId: string): Promise<ScreenSession | null> {
    return prisma.session.findUnique({
        where: { id: sessionId },
        select: { id: true, vmId: true, sandboxStatus: true },
    })
}

/**
 * Adds a notice row (role SYSTEM) after the last message, the session row locked like
 * every other append. The agent reads `content` in its history; the web draws the block.
 */
export async function appendNoticeMessage(data: {
    sessionId: string
    content: string
    block: ScreenNoticeBlock
}) {
    const { sessionId, content, block } = data
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`
        const last = await tx.message.findFirst({
            where: { sessionId },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        })
        return tx.message.create({
            data: {
                sessionId,
                role: 'SYSTEM',
                content,
                status: 'done',
                blocks: [block] as any,
                sequence: (last?.sequence ?? 0) + 1,
            },
            select: { id: true, content: true, sequence: true, createdAt: true, updatedAt: true },
        })
    })
}

/** the user's keys and clicks on the screen are activity: the idle pause waits */
export async function touchSandboxActivity(sessionId: string) {
    await prisma.session
        .updateMany({
            where: { id: sessionId, sandboxStatus: 'RUNNING' },
            data: { vmLastActivityAt: new Date() },
        })
        .catch((error: unknown) => {
            // a missed touch only starts the idle window a little earlier
            console.warn('[screen] activity touch failed:', (error as Error)?.message || error)
        })
}

export async function readState(sessionId: string): Promise<ScreenState | null> {
    return parseScreenState(await redis().get(screenKeys.state(sessionId)))
}

export async function readControl(sessionId: string): Promise<ScreenControlMode> {
    return (await redis().get(screenKeys.control(sessionId))) === 'user' ? 'user' : 'agent'
}

/** the state and the control in one round trip (the ws proxy checks both often) */
export async function readStateAndControl(
    sessionId: string
): Promise<{ state: ScreenState | null; mode: ScreenControlMode }> {
    const [state, control] = await redis().mget(
        screenKeys.state(sessionId),
        screenKeys.control(sessionId)
    )
    return { state: parseScreenState(state), mode: control === 'user' ? 'user' : 'agent' }
}

/** the last start that failed (the worker saves it for 10 min), or null */
export async function readStartError(sessionId: string): Promise<ScreenStartErrorState | null> {
    return parseScreenError(await redis().get(screenKeys.error(sessionId)))
}

/**
 * a worker pauses the session's computer now (E #1): the database says RUNNING until the
 * pause is over. Redis offline reads as no pause (the screen routes then fail on Redis)
 */
export async function isPausing(sessionId: string): Promise<boolean> {
    if (!redisClient || redisClient.status !== 'ready') return false
    return Boolean(await redisClient.get(machinePausingKey(sessionId)))
}

/** the sleep the worker saved (DT10-A), or null */
export async function readSleep(sessionId: string): Promise<ScreenSleepState | null> {
    return parseScreenSleep(await redis().get(screenKeys.sleeping(sessionId)))
}

export async function readVncPassword(sessionId: string): Promise<string | null> {
    return redis().get(screenKeys.vncPass(sessionId))
}

/** websockify's token: the proxy only, never sent to the browser */
export async function readWsToken(sessionId: string): Promise<string | null> {
    return redis().get(screenKeys.wsToken(sessionId))
}

export async function saveTicket(ticket: string, data: ScreenTicket): Promise<void> {
    await redis().set(
        screenKeys.ticket(ticket),
        JSON.stringify(data),
        'EX',
        SCREEN_TICKET_TTL_SECONDS
    )
}

const parseTicket = (raw: string | null): ScreenTicket | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (
            typeof value?.sessionId !== 'string' ||
            typeof value?.userId !== 'string' ||
            typeof value?.sandboxId !== 'string'
        ) {
            return null
        }
        return value
    } catch {
        // Intentionally swallowed: a broken ticket opens nothing
        return null
    }
}

/**
 * RN9: what the ticket holds, and the ticket stays. The upgrade reads it to run its checks;
 * only takeTicket opens a socket.
 */
export async function peekTicket(ticket: string): Promise<ScreenTicket | null> {
    return parseTicket(await redis().get(screenKeys.ticket(ticket)))
}

/** the ticket, removed in the same step: a ticket opens one socket */
export async function takeTicket(ticket: string): Promise<ScreenTicket | null> {
    return parseTicket(await redis().getdel(screenKeys.ticket(ticket)))
}

/** the user takes the screen; the start time is kept from the first take */
export async function holdControl(sessionId: string): Promise<void> {
    const now = Date.now()
    await redis()
        .multi()
        .set(screenKeys.control(sessionId), 'user', 'EX', SCREEN_CONTROL_TTL_SECONDS)
        // a little longer than the control, so a late give back still counts the minutes
        .set(
            screenKeys.controlSince(sessionId),
            String(now),
            'EX',
            SCREEN_CONTROL_TTL_SECONDS + 600,
            'NX'
        )
        .exec()
}

/** pushes the control's expiry forward while the user still uses the screen */
export async function refreshControl(sessionId: string): Promise<void> {
    await redis()
        .multi()
        .set(screenKeys.control(sessionId), 'user', 'EX', SCREEN_CONTROL_TTL_SECONDS, 'XX')
        .expire(screenKeys.controlSince(sessionId), SCREEN_CONTROL_TTL_SECONDS + 600)
        .exec()
}

/**
 * Gives the screen back to the agent. Returns when the user took it (ms), or null when it
 * was not held: only the caller that gets the time writes the chat row.
 */
export async function releaseControl(sessionId: string): Promise<number | null> {
    const client = redis()
    const since = await client.getdel(screenKeys.controlSince(sessionId))
    await client.del(screenKeys.control(sessionId), screenKeys.controlEnded(sessionId))
    const ms = since === null ? NaN : Number(since)
    return Number.isFinite(ms) ? ms : null
}

// the start time of a take over whose control key is gone (ran out), taken in one step
const CLAIM_EXPIRED_SCRIPT = `if redis.call('exists', KEYS[1]) == 1 then return false end
return redis.call('getdel', KEYS[2])`

/**
 * When the user took a screen whose control ran out (30 min with no input, no Give back),
 * removed in the same step so one caller writes the row. Null while it is still held, or
 * when nothing was held.
 */
export async function claimExpiredControl(sessionId: string): Promise<number | null> {
    const since = await redis().eval(
        CLAIM_EXPIRED_SCRIPT,
        2,
        screenKeys.control(sessionId),
        screenKeys.controlSince(sessionId)
    )
    const ms = typeof since === 'string' ? Number(since) : NaN
    return Number.isFinite(ms) ? ms : null
}

/** when a stopped screen ended the user's take over (Q11), removed in the same step */
export async function takeControlEnded(sessionId: string): Promise<number | null> {
    const raw = await redis().getdel(screenKeys.controlEnded(sessionId))
    const ms = raw === null ? NaN : Number(raw)
    return Number.isFinite(ms) ? ms : null
}

/** the sessions with a take over on record (held now, or ran out a short while ago) */
export async function findHeldControlSessions(): Promise<string[]> {
    const client = redis()
    const prefix = screenKeys.controlSince('')
    const sessionIds = new Set<string>()
    let cursor = '0'
    do {
        const [next, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200)
        cursor = next
        for (const key of keys) sessionIds.add(key.slice(prefix.length))
    } while (cursor !== '0')
    return Array.from(sessionIds)
}

/** the agent's next computer or browser step says the user changed the screen */
export async function markUserUsed(sessionId: string): Promise<void> {
    await redis().set(screenKeys.userUsed(sessionId), '1', 'EX', SCREEN_USER_USED_TTL_SECONDS)
}

/** the saved size of the screen (SZ1-C), or null */
export async function readScreenSize(sessionId: string): Promise<ScreenSizeState | null> {
    return parseScreenSizeState(await redis().get(screenKeys.size(sessionId)))
}

/** the size of the screen now, written on each change (every path) */
export async function saveScreenSize(data: SaveScreenSize): Promise<ScreenSizeState> {
    const { sessionId, width, height, source } = data
    const value: ScreenSizeState = { width, height, source, at: Date.now() }
    await redis().set(
        screenKeys.size(sessionId),
        JSON.stringify(value),
        'EX',
        SCREEN_STATE_TTL_SECONDS
    )
    return value
}

export async function saveTimeZone(sessionId: string, tz: string): Promise<void> {
    await redis().set(screenKeys.timeZone(sessionId), tz, 'EX', SCREEN_STATE_TTL_SECONDS * 7)
}

/** tells the ws proxies of every server node */
export async function publishSignal(signal: ScreenSignal): Promise<void> {
    await redis().publish(SCREEN_SIGNAL_CHANNEL, JSON.stringify(signal))
}

/** a second connection for the proxies' subscription, or null without Redis */
export function duplicateSubscriber(): Redis | null {
    if (!redisClient) return null
    return redisClient.duplicate()
}

export const screenRepository = {
    findScreenSession,
    findSessionSandbox,
    appendNoticeMessage,
    touchSandboxActivity,
    readState,
    readControl,
    readStateAndControl,
    readSleep,
    readStartError,
    isPausing,
    readVncPassword,
    readWsToken,
    saveTicket,
    peekTicket,
    takeTicket,
    holdControl,
    refreshControl,
    releaseControl,
    claimExpiredControl,
    takeControlEnded,
    findHeldControlSessions,
    markUserUsed,
    readScreenSize,
    saveScreenSize,
    saveTimeZone,
    publishSignal,
    duplicateSubscriber,
}
