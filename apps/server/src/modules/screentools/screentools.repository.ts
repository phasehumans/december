import { prisma } from '@december/database'
import {
    SCREEN_STATE_TTL_SECONDS,
    SCREEN_USER_USED_TTL_SECONDS,
    readSavedPreviewPort,
    screenKeys,
} from '@december/shared'

import { redisClient } from '../../config/redis'

import type { NewScreenshotArtifact, StartLock } from './screentools.types'
import type { ScreenState } from '@december/shared'

/** the user's time zone from the last Start screen, for a screen that starts again */
async function readTimeZone(sessionId: string): Promise<string | null> {
    if (!redisClient || redisClient.status !== 'ready') return null
    return redisClient.get(screenKeys.timeZone(sessionId)).catch((error: unknown) => {
        console.warn('[ScreenTools] could not read the time zone:', error)
        return null
    })
}

/** the agent's next computer or browser step says the user changed the screen */
async function markUserUsed(sessionId: string): Promise<void> {
    if (!redisClient || redisClient.status !== 'ready') return
    await redisClient
        .set(screenKeys.userUsed(sessionId), '1', 'EX', SCREEN_USER_USED_TTL_SECONDS)
        .catch((error: unknown) => {
            console.warn('[ScreenTools] could not mark the screen as used:', error)
        })
}

/** a screen that did not come back: the tab shows it off, and Start starts it again */
async function forgetScreenState(sessionId: string): Promise<void> {
    if (!redisClient || redisClient.status !== 'ready') return
    await redisClient.del(screenKeys.state(sessionId)).catch((error: unknown) => {
        console.warn('[ScreenTools] could not forget the screen state:', error)
    })
}

/** a restart holds the screen's start lock as long as a worker's start may (120 s) */
const START_LOCK_TTL_SECONDS = 120

// removes the lock only while this caller still holds it
const RELEASE_LOCK_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0`

/** one start of a screen at a time, with the worker's starts and sleeps (Q3) */
async function takeStartLock(data: StartLock): Promise<boolean> {
    const { sessionId, owner } = data
    if (!redisClient || redisClient.status !== 'ready') return false
    const locked = await redisClient.set(
        screenKeys.startLock(sessionId),
        owner,
        'EX',
        START_LOCK_TTL_SECONDS,
        'NX'
    )
    return locked === 'OK'
}

async function releaseStartLock(data: StartLock): Promise<void> {
    const { sessionId, owner } = data
    if (!redisClient || redisClient.status !== 'ready') return
    await redisClient
        .eval(RELEASE_LOCK_SCRIPT, 1, screenKeys.startLock(sessionId), owner)
        .catch((error: unknown) => {
            // the lock runs out after 120 s
            console.warn('[ScreenTools] could not release the start lock:', error)
        })
}

/** the screen's state while it restarts (starting) and after (live), for every reader */
async function writeScreenState(sessionId: string, state: ScreenState): Promise<void> {
    if (!redisClient || redisClient.status !== 'ready') return
    await redisClient.set(
        screenKeys.state(sessionId),
        JSON.stringify(state),
        'EX',
        SCREEN_STATE_TTL_SECONDS
    )
}

/** the app ports the worker found in the session's sandbox (`session_preview_port:<id>`) */
async function readAppPorts(sessionId: string): Promise<number[]> {
    if (!redisClient || redisClient.status !== 'ready') return []
    const raw = await redisClient
        .get(`session_preview_port:${sessionId}`)
        .catch((error: unknown) => {
            console.warn('[ScreenTools] could not read the app ports:', error)
            return null
        })
    const { port, ports } = readSavedPreviewPort(raw)
    return port && !ports.includes(port) ? [port, ...ports] : ports
}

/** an artifact of a session of this user, with where its bytes are stored, or null */
async function findOwnedArtifact(data: { sessionId: string; userId: string; artifactId: string }) {
    const { sessionId, userId, artifactId } = data
    return prisma.sessionArtifact.findFirst({
        where: { id: artifactId, sessionId, session: { userId } },
        select: { id: true, name: true, contentType: true, fileKey: true },
    })
}

async function countScreenshots(sessionId: string): Promise<number> {
    return prisma.sessionArtifact.count({ where: { sessionId, kind: 'SCREENSHOT' } })
}

async function createScreenshotArtifact(data: NewScreenshotArtifact) {
    const { id, sessionId, name, contentType, sizeBytes, fileKey } = data
    return prisma.sessionArtifact.create({
        data: {
            id,
            sessionId,
            kind: 'SCREENSHOT',
            name,
            title: null,
            contentType,
            sizeBytes,
            fileKey,
            sourcePath: null,
        },
    })
}

export const screenToolsRepository = {
    readTimeZone,
    markUserUsed,
    forgetScreenState,
    takeStartLock,
    releaseStartLock,
    writeScreenState,
    readAppPorts,
    findOwnedArtifact,
    countScreenshots,
    createScreenshotArtifact,
}
