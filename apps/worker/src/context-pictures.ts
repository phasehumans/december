import { createHash } from 'node:crypto'

import { TOOL_IMAGE_MARKER, withImagesAsText } from '@december/shared'

import type { AgentMessage, ToolImage } from '@december/shared'

/**
 * The live screenshots of a saved conversation (#688). The next run must send the same
 * messages as the last request, or the provider's prompt cache is written again from the
 * oldest screenshot on. The bytes go to the file store under sessions/<id>/context/ and
 * the saved message keeps the key; a session wipe removes the prefix.
 */

/**
 * How long after the last save the next run loads the screenshots again. The prompt cache
 * lives 5 minutes from the last request, which starts before that save. Later the history
 * is written again in any case, so old screenshots would only add tokens.
 */
export const CONTEXT_PICTURES_LIVE_MS = 4.5 * 60_000
/** the same for a run whose prompt cache lives 1 hour */
export const CONTEXT_PICTURES_LIVE_1H_MS = 55 * 60_000

/** a file store that does not answer must not hold a run */
const PICTURE_TIMEOUT_MS = 5_000

export type StoredPicture = { mediaType: ToolImage['mediaType']; key: string }

export interface ContextPictureStore {
    put(data: { key: string; bytes: Uint8Array; contentType: string }): Promise<void>
    load(key: string): Promise<Uint8Array | null>
    remove(key: string): Promise<void>
}

const contextPicturePrefix = (sessionId: string) => `sessions/${sessionId}/context/`

/** the same picture always gets the same key */
const contextPictureKey = (sessionId: string, image: ToolImage): string => {
    const hash = createHash('sha256').update(image.data).digest('hex').slice(0, 32)
    return `${contextPicturePrefix(sessionId)}${hash}.${image.mediaType === 'image/png' ? 'png' : 'jpg'}`
}

const withTimeout = async <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error('the file store did not answer')),
            PICTURE_TIMEOUT_MS
        )
    })
    try {
        return await Promise.race([work, late])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Stores the pictures of one run. The agent saves many times in a run, so each picture is
 * sent once; one that could not be stored is not tried again and stays a marker.
 */
export const createPictureKeeper = (data: { store: ContextPictureStore; sessionId: string }) => {
    const { store, sessionId } = data
    const stored = new WeakMap<ToolImage, Promise<StoredPicture | null>>()
    let kept = new Set<string>()

    const keep = (image: ToolImage): Promise<StoredPicture | null> => {
        const known = stored.get(image)
        if (known) return known
        const key = contextPictureKey(sessionId, image)
        const { mediaType } = image
        const work = withTimeout(
            store.put({ key, bytes: Buffer.from(image.data, 'base64'), contentType: mediaType })
        ).then(
            () => ({ mediaType, key }),
            (error: unknown) => {
                console.warn('[ContextPictures] not stored:', (error as Error)?.message)
                return null
            }
        )
        stored.set(image, work)
        return work
    }

    return {
        /** the pictures of a message, or null when one of them could not be stored */
        keepAll: async (images: ToolImage[]): Promise<StoredPicture[] | null> => {
            const pictures = await Promise.all(images.map(keep))
            return pictures.every((picture) => picture !== null) ? pictures : null
        },
        /** after a save: removes the pictures that the conversation no longer holds */
        removeOthers: async (keys: string[]): Promise<void> => {
            const current = new Set(keys)
            const old = [...kept].filter((key) => !current.has(key))
            kept = current
            await removePictures({ store, keys: old })
        },
    }
}

/** never throws: the session wipe removes what is left */
export const removePictures = async (data: {
    store: ContextPictureStore
    keys: string[]
}): Promise<void> => {
    const { store, keys } = data
    await Promise.all(
        keys.map((key) =>
            withTimeout(store.remove(key)).catch((error: unknown) => {
                console.warn('[ContextPictures] not removed:', (error as Error)?.message)
            })
        )
    )
}

/** the pictures of a saved message as the agent had them, or null when one is gone */
export const loadPictures = async (data: {
    store: ContextPictureStore
    sessionId: string
    pictures: StoredPicture[]
}): Promise<ToolImage[] | null> => {
    const { store, sessionId, pictures } = data
    const prefix = contextPicturePrefix(sessionId)
    try {
        return await Promise.all(
            pictures.map(async ({ key, mediaType }): Promise<ToolImage> => {
                if (!key.startsWith(prefix)) throw new Error('not a picture of this session')
                const bytes = await withTimeout(store.load(key))
                if (!bytes || bytes.byteLength === 0) throw new Error('the picture is gone')
                return { mediaType, data: Buffer.from(bytes).toString('base64') }
            })
        )
    } catch (error) {
        console.warn('[ContextPictures] not loaded:', (error as Error)?.message)
        return null
    }
}

/** the message with a marker in place of each of its `count` pictures */
export const withPictureMarkers = (message: AgentMessage, count: number): AgentMessage =>
    withImagesAsText(message, TOOL_IMAGE_MARKER, count)
