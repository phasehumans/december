import { prisma } from '@december/database'
import { SCREEN_USER_USED_TTL_SECONDS, readSavedPreviewPort, screenKeys } from '@december/shared'

import { redisClient } from '../../config/redis'

import type { NewScreenshotArtifact } from './screentools.types'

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
    readAppPorts,
    countScreenshots,
    createScreenshotArtifact,
}
