import { randomUUID } from 'node:crypto'

import { prisma } from '@december/database'
import {
    ARTIFACT_MAX_SCREENSHOTS,
    safeAttachmentName,
    toSessionArtifactView,
} from '@december/shared'

import { deleteArtifactBytes, putArtifactBytes } from './attachments'

import type { SessionArtifactView } from '@december/shared'

/**
 * Artifacts of a cloud session: the screenshots the agent takes on purpose and the files it
 * shares with the share_file tool. The bytes go to the file store under the session prefix
 * (a session wipe removes them), the row to SessionArtifact, and the web hears of each new
 * one through the `ArtifactShared` agent event.
 */

export type ArtifactKindName = 'SCREENSHOT' | 'FILE' | 'RECORDING'

export type NewArtifactRow = {
    id: string
    sessionId: string
    kind: ArtifactKindName
    name: string
    title: string | null
    contentType: string
    sizeBytes: number
    fileKey: string
    sourcePath: string | null
}

export interface ArtifactStore {
    countArtifacts: (data: { sessionId: string; kind: ArtifactKindName }) => Promise<number>
    putBytes: (data: { key: string; bytes: Uint8Array; contentType: string }) => Promise<void>
    deleteBytes: (key: string) => Promise<void>
    createArtifact: (row: NewArtifactRow) => Promise<SessionArtifactView>
}

export const prismaArtifactStore: ArtifactStore = {
    countArtifacts: ({ sessionId, kind }) =>
        prisma.sessionArtifact.count({ where: { sessionId, kind } }),
    putBytes: putArtifactBytes,
    deleteBytes: deleteArtifactBytes,
    createArtifact: async (row) =>
        toSessionArtifactView(await prisma.sessionArtifact.create({ data: row })),
}

/** every artifact is under the session prefix, so a session wipe removes it */
export const artifactFileKey = (sessionId: string, artifactId: string, name: string) =>
    `sessions/${sessionId}/artifacts/${artifactId}/${name}`

const CONTENT_TYPES: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
    log: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
}

/** the content type of a shared file, from the extension of its name */
export const artifactContentType = (name: string): string => {
    const dot = name.lastIndexOf('.')
    const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
    return CONTENT_TYPES[extension] ?? 'application/octet-stream'
}

/** the agent event the server relays to the web as `agent_event` */
export const artifactSharedEvent = (sessionId: string, artifact: SessionArtifactView) => ({
    type: 'ArtifactShared' as const,
    sessionId,
    artifact,
})

/**
 * Stores the bytes, then the row. When the row cannot be saved the bytes go again, so no
 * object is left that no row points at. Throws when either step fails.
 */
export const storeArtifact = async (data: {
    store: ArtifactStore
    sessionId: string
    kind: ArtifactKindName
    name: string
    title: string | null
    contentType: string
    bytes: Uint8Array
    sourcePath: string | null
}): Promise<SessionArtifactView> => {
    const { store, sessionId, kind, name, title, contentType, bytes, sourcePath } = data
    const id = randomUUID()
    const safeName = safeAttachmentName(name)
    const fileKey = artifactFileKey(sessionId, id, safeName)
    await store.putBytes({ key: fileKey, bytes, contentType })
    try {
        return await store.createArtifact({
            id,
            sessionId,
            kind,
            name: safeName,
            title,
            contentType,
            sizeBytes: bytes.byteLength,
            fileKey,
            sourcePath,
        })
    } catch (error) {
        await store.deleteBytes(fileKey).catch((cleanupError: unknown) => {
            console.warn('[WORKER] could not remove artifact bytes with no row:', cleanupError)
        })
        throw error
    }
}

const pad = (value: number) => String(value).padStart(2, '0')

/** `screenshot-20261213-140502.jpg`, the time in UTC */
export const screenshotName = (at: Date, contentType: string): string => {
    const date = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`
    const time = `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`
    const extension = contentType === 'image/png' ? 'png' : 'jpg'
    return `screenshot-${date}-${time}.${extension}`
}

/** the picture of a `data:image/...;base64,` url, or of bare base64 (taken as jpeg) */
export const parseScreenshot = (
    screenshotBase64: string
): { contentType: string; bytes: Uint8Array } | null => {
    const match = /^data:(image\/(?:jpeg|png));base64,(.*)$/s.exec(screenshotBase64)
    if (screenshotBase64.startsWith('data:') && !match) return null
    const contentType = match ? (match[1] as string) : 'image/jpeg'
    const base64 = match ? (match[2] as string) : screenshotBase64
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    return bytes.byteLength > 0 ? { contentType, bytes } : null
}

/**
 * Keeps a screenshot the agent took on purpose (the browser `screenshot` action) as an
 * artifact, unless the session has its most screenshots. It never throws: the browser
 * step goes on when this fails.
 */
export const saveScreenshotArtifact = async (data: {
    sessionId: string
    screenshotBase64: string
    url: string | null
    title: string | null
    publish: (artifact: SessionArtifactView) => Promise<void>
    store?: ArtifactStore
    now?: Date
}): Promise<SessionArtifactView | null> => {
    const {
        sessionId,
        screenshotBase64,
        url,
        title,
        publish,
        store = prismaArtifactStore,
        now = new Date(),
    } = data
    try {
        const picture = parseScreenshot(screenshotBase64)
        if (!picture) return null
        const count = await store.countArtifacts({ sessionId, kind: 'SCREENSHOT' })
        if (count >= ARTIFACT_MAX_SCREENSHOTS) return null

        const artifact = await storeArtifact({
            store,
            sessionId,
            kind: 'SCREENSHOT',
            name: screenshotName(now, picture.contentType),
            title: title?.trim() ? title.trim().slice(0, 200) : null,
            contentType: picture.contentType,
            bytes: picture.bytes,
            sourcePath: url || null,
        })
        await publish(artifact).catch((error: unknown) => {
            console.warn('[WORKER] could not announce a saved screenshot:', error)
        })
        return artifact
    } catch (error) {
        console.warn(`[WORKER] could not keep a screenshot of session ${sessionId}:`, error)
        return null
    }
}
