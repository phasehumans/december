import { prisma } from '@december/database'
import {
    machinePausingKey,
    parseScreenError,
    parseScreenMachineState,
    parseScreenSizeState,
    parseScreenSleep,
    parseScreenState,
    SCREEN_STATE_TTL_SECONDS,
    SCREEN_TICKET_TTL_SECONDS,
    screenKeys,
} from '@december/shared'

import { redisClient } from '../../config/redis'
import { AppError } from '../../shared/appError'

import type { SaveScreenSize, ScreenNoticeBlock, ScreenSession, ScreenTicket } from './screen.types'
import type {
    ScreenMachineState,
    ScreenSizeState,
    ScreenSleepState,
    ScreenStartErrorState,
    ScreenState,
} from '@december/shared'
import type Redis from 'ioredis'

/** the screen keeps its tickets and password in Redis: no Redis, no screen */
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

/** the sandbox fields of a session, whoever owns it (a size read has no user) */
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

/** a watched screen is activity: the idle pause waits (IM1-B) */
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

/** the facts the worker read on the computer at a screen start (LB1-E), or null */
export async function readMachine(sessionId: string): Promise<ScreenMachineState | null> {
    return parseScreenMachineState(await redis().get(screenKeys.machine(sessionId)))
}

export async function saveTimeZone(sessionId: string, tz: string): Promise<void> {
    await redis().set(screenKeys.timeZone(sessionId), tz, 'EX', SCREEN_STATE_TTL_SECONDS * 7)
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
    readSleep,
    readStartError,
    isPausing,
    readVncPassword,
    readWsToken,
    saveTicket,
    peekTicket,
    takeTicket,
    readScreenSize,
    saveScreenSize,
    readMachine,
    saveTimeZone,
    duplicateSubscriber,
}
