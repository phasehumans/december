import { randomUUID } from 'node:crypto'

import { prisma } from '@december/database'

import { parseScreenshot } from './artifacts'
import { deleteArtifactBytes, putArtifactBytes } from './attachments'
import { screenSleep } from './screen-sleep'

/**
 * The step strip of the Computer tab (CV-B): the browser and computer steps of the agent,
 * with a short label each and a small picture. Every step is kept for the life of the
 * session (DT14): a row in SessionComputerStep and its JPEG in the file store under
 * sessions/<id>/steps/, at most 300 a session. The last ten also sit in Redis, a fast copy
 * the server reads when the database has none. The server reads them for
 * GET /session/:id/browser-steps.
 */

export const BROWSER_STEP_LIMIT = 10
const BROWSER_STEP_TTL_SECONDS = 60 * 60
/** the steps kept a session; past it the oldest go, with their pictures */
export const COMPUTER_STEP_MAX_PER_SESSION = 300
/** a picture larger than this is not kept (a 1024 wide JPEG is far smaller) */
export const STEP_PICTURE_MAX_BYTES = 1_000_000

export const browserStepsKey = (sessionId: string) => `session_browser_steps:${sessionId}`
export const browserStepShotKey = (sessionId: string, stepId: string) =>
    `session_browser_step_shot:${sessionId}:${stepId}`
/** the stored picture of a step; under the session prefix, so a session wipe removes it */
export const stepPictureKey = (sessionId: string, stepId: string, contentType = 'image/jpeg') =>
    `sessions/${sessionId}/steps/${stepId}.${contentType === 'image/png' ? 'png' : 'jpg'}`

export type BrowserStep = {
    id: string
    action: string
    label: string
    url: string
    title: string
    at: number
    /** the tool call of the step, the pointer of a computer step, and whether it has a picture */
    toolCallId?: string | null
    x?: number
    y?: number
    hasPicture?: boolean
}

const MAX_LABEL = 60
const MAX_URL = 2000
const MAX_TITLE = 300

const clip = (text: string, max: number) =>
    text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** the part of a url a person reads: the path, or the host for the home page */
export const shortUrl = (url: string | undefined): string => {
    if (!url) return ''
    try {
        const parsed = new URL(url)
        if (parsed.protocol === 'data:' || parsed.protocol === 'about:')
            return parsed.protocol.slice(0, -1)
        const path = `${parsed.pathname}${parsed.search}`
        return path && path !== '/' ? path : parsed.host
    } catch {
        return url
    }
}

type BrowserStepLabelInput = {
    action: string
    url?: string
    selector?: string
    targetLabel?: string
}

/** "Opened /login", "Clicked Sign in", "Typed in Email", "Took a screenshot" */
export const browserStepLabel = (data: BrowserStepLabelInput): string => {
    const { action, url, selector, targetLabel } = data
    const target = (targetLabel || selector || '').trim()
    switch (action) {
        case 'navigate':
            return clip(`Opened ${shortUrl(url) || 'a page'}`, MAX_LABEL)
        case 'click':
            return clip(target ? `Clicked ${target}` : 'Clicked', MAX_LABEL)
        case 'type':
            return clip(target ? `Typed in ${target}` : 'Typed', MAX_LABEL)
        case 'screenshot':
            return 'Took a screenshot'
        case 'get_console_errors':
            return 'Checked for errors'
        default:
            return clip(action || 'Browser step', MAX_LABEL)
    }
}

/** the part of an ioredis client the steps need */
interface StepRedis {
    rpush?: (key: string, value: string) => Promise<number>
    lpop?: (key: string, count?: number) => Promise<string | string[] | null>
    llen?: (key: string) => Promise<number>
    expire?: (key: string, seconds: number) => Promise<unknown>
    set?: (...args: any[]) => Promise<unknown>
    del?: (...keys: string[]) => Promise<unknown>
}

export type NewComputerStepRow = {
    id: string
    sessionId: string
    toolCallId: string | null
    action: string
    label: string
    url: string | null
    title: string | null
    x: number | null
    y: number | null
    imageKey: string | null
    createdAt: Date
}

/** where the kept steps go: the database and the file store (a fake in tests) */
export interface ComputerStepStore {
    createStep: (row: NewComputerStepRow) => Promise<void>
    clearPicture: (data: { sessionId: string; stepId: string }) => Promise<void>
    /** removes the oldest rows past `keep`; returns the picture keys of the removed rows */
    trimSteps: (data: { sessionId: string; keep: number }) => Promise<string[]>
    putBytes: (data: { key: string; bytes: Uint8Array; contentType: string }) => Promise<void>
    deleteBytes: (key: string) => Promise<void>
}

export const prismaComputerStepStore: ComputerStepStore = {
    createStep: async (row) => {
        await prisma.sessionComputerStep.create({ data: row })
    },
    clearPicture: async ({ sessionId, stepId }) => {
        await prisma.sessionComputerStep.updateMany({
            where: { id: stepId, sessionId },
            data: { imageKey: null },
        })
    },
    trimSteps: async ({ sessionId, keep }) => {
        const count = await prisma.sessionComputerStep.count({ where: { sessionId } })
        if (count <= keep) return []
        const oldest = await prisma.sessionComputerStep.findMany({
            where: { sessionId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: count - keep,
            select: { id: true, imageKey: true },
        })
        await prisma.sessionComputerStep.deleteMany({
            where: { sessionId, id: { in: oldest.map((row) => row.id) } },
        })
        return oldest.map((row) => row.imageKey).filter((key): key is string => Boolean(key))
    },
    putBytes: putArtifactBytes,
    deleteBytes: deleteArtifactBytes,
}

type RecordBrowserStep = {
    redis: StepRedis
    sessionId: string
    step: Omit<BrowserStep, 'id'>
    screenshot?: string
    /** the same picture as bytes (JPEG), for the kept step pictures */
    screenshotBytes?: Uint8Array
    /** the kept steps; null keeps the Redis copy only */
    store?: ComputerStepStore | null
    /** an agent step keeps the screen awake (DT10-A); the sleep picture itself does not */
    activity?: boolean
}

const toPicture = (data: {
    screenshot?: string
    screenshotBytes?: Uint8Array
}): { contentType: string; bytes: Uint8Array } | null => {
    const { screenshot, screenshotBytes } = data
    const picture =
        screenshotBytes && screenshotBytes.byteLength > 0
            ? { contentType: 'image/jpeg', bytes: screenshotBytes }
            : screenshot
              ? parseScreenshot(screenshot)
              : null
    if (!picture || picture.bytes.byteLength > STEP_PICTURE_MAX_BYTES) return null
    return picture
}

/**
 * Keeps the step in the database, and its picture in the file store. The row goes first
 * (a session deleted meanwhile stops it before any bytes are written); a picture that
 * cannot be stored leaves the row without one. Steps past the cap go with their pictures.
 * Returns whether the picture was kept; throws when the row cannot be saved.
 */
const keepStep = async (data: {
    store: ComputerStepStore
    sessionId: string
    saved: BrowserStep
    picture: { contentType: string; bytes: Uint8Array } | null
}): Promise<boolean> => {
    const { store, sessionId, saved, picture } = data
    const imageKey = picture ? stepPictureKey(sessionId, saved.id, picture.contentType) : null
    await store.createStep({
        id: saved.id,
        sessionId,
        toolCallId: saved.toolCallId ? String(saved.toolCallId).slice(0, 200) : null,
        action: clip(saved.action, MAX_LABEL),
        label: clip(saved.label, 200),
        url: saved.url ? saved.url.slice(0, MAX_URL) : null,
        title: saved.title ? clip(saved.title, MAX_TITLE) : null,
        x: typeof saved.x === 'number' ? Math.round(saved.x) : null,
        y: typeof saved.y === 'number' ? Math.round(saved.y) : null,
        imageKey,
        createdAt: new Date(saved.at || Date.now()),
    })

    let kept = false
    if (picture && imageKey) {
        try {
            await store.putBytes({
                key: imageKey,
                bytes: picture.bytes,
                contentType: picture.contentType,
            })
            kept = true
        } catch (error) {
            console.warn(
                '[BrowserSteps] could not store a step picture:',
                (error as Error)?.message
            )
            await store
                .clearPicture({ sessionId, stepId: saved.id })
                .catch((clearError: unknown) => {
                    console.warn('[BrowserSteps] could not unmark a lost picture:', clearError)
                })
        }
    }

    const removed = await store
        .trimSteps({ sessionId, keep: COMPUTER_STEP_MAX_PER_SESSION })
        .catch((error: unknown) => {
            console.warn('[BrowserSteps] could not remove the oldest steps:', error)
            return [] as string[]
        })
    for (const key of removed) {
        await store.deleteBytes(key).catch((error: unknown) => {
            // the session wipe removes the prefix again later
            console.warn('[BrowserSteps] could not remove an old step picture:', error)
        })
    }
    return kept
}

/** the fast copy: the last ten steps in Redis, each picture in its own key */
const cacheStep = async (data: {
    redis: StepRedis
    sessionId: string
    saved: BrowserStep
    screenshot?: string
}): Promise<boolean> => {
    const { redis, sessionId, saved, screenshot } = data
    if (typeof redis.rpush !== 'function') return false
    const listKey = browserStepsKey(sessionId)
    try {
        if (screenshot && typeof redis.set === 'function') {
            await redis.set(
                browserStepShotKey(sessionId, saved.id),
                screenshot,
                'EX',
                BROWSER_STEP_TTL_SECONDS
            )
        }
        const length = await redis.rpush(listKey, JSON.stringify(saved))
        if (typeof redis.expire === 'function') {
            await redis.expire(listKey, BROWSER_STEP_TTL_SECONDS)
        }
        const extra = length - BROWSER_STEP_LIMIT
        if (extra > 0 && typeof redis.lpop === 'function') {
            const removed = await redis.lpop(listKey, extra)
            const rows = Array.isArray(removed) ? removed : removed ? [removed] : []
            const shotKeys = rows
                .map((row) => {
                    try {
                        return browserStepShotKey(sessionId, String(JSON.parse(row).id))
                    } catch {
                        // Intentionally swallowed: a broken row has no picture to remove
                        return null
                    }
                })
                .filter((key): key is string => Boolean(key))
            if (shotKeys.length > 0 && typeof redis.del === 'function') {
                await redis.del(...shotKeys)
            }
        }
        return true
    } catch (error) {
        console.warn('[BrowserSteps] could not cache a step:', (error as Error)?.message || error)
        return false
    }
}

/**
 * Saves a step and its picture: kept in the database and the file store for the life of
 * the session, and the last ten in Redis. Returns the step with its id, or null when
 * neither could take it. It never throws: the agent's step goes on.
 */
export const recordBrowserStep = async (data: RecordBrowserStep): Promise<BrowserStep | null> => {
    const {
        redis,
        sessionId,
        step,
        screenshot,
        screenshotBytes,
        store = prismaComputerStepStore,
        activity = true,
    } = data
    if (activity) screenSleep.touch(sessionId)

    const picture = toPicture({ screenshot, screenshotBytes })
    const saved: BrowserStep = { ...step, id: randomUUID() }

    let kept = false
    let pictureKept = false
    if (store) {
        try {
            pictureKept = await keepStep({ store, sessionId, saved, picture })
            kept = true
        } catch (error) {
            console.warn(
                '[BrowserSteps] could not keep a step:',
                (error as Error)?.message || error
            )
        }
    }

    const withPicture: BrowserStep = { ...saved, hasPicture: pictureKept || Boolean(screenshot) }
    const cached = await cacheStep({ redis, sessionId, saved: withPicture, screenshot })
    if (!kept && !cached) return null
    return { ...withPicture, hasPicture: pictureKept || (cached && Boolean(screenshot)) }
}
