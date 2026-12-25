import type { Message, ToolImage, ToolOutput } from './types'

/** where a screenshot was: in the saved history and in the context once newer ones replace it */
export const TOOL_IMAGE_MARKER = '[screenshot not kept]'

/** what a model without image input reads in place of a screenshot */
export const TOOL_IMAGE_NOT_SHOWN = '(screenshot not shown: this model does not read images)'

/** the newest screenshots of a run that stay in the live context */
export const MAX_LIVE_TOOL_IMAGES = 3

/**
 * Old screenshots are cut only when the context holds more than this many, then down to
 * MAX_LIVE_TOOL_IMAGES. Each cut changes old messages, so the provider's prompt cache is
 * written again; cutting in a batch does that once for every few screenshots, not each time.
 */
export const TOOL_IMAGE_PRUNE_AT = 8

/** how many images the messages hold */
export function countToolImages(messages: Pick<Message, 'images'>[]): number {
    let count = 0
    for (const message of messages) {
        if (hasToolImages(message)) count += message.images!.length
    }
    return count
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg'])

/** a tool result with images (`{ text, images }`), not a plain string */
export function isToolOutput(value: unknown): value is ToolOutput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const output = value as Record<string, unknown>
    return (
        typeof output.text === 'string' &&
        (output.images === undefined || Array.isArray(output.images))
    )
}

/** the images of a tool result that a provider can take: png or jpeg, base64 with no data: prefix */
export function cleanToolImages(images: unknown): ToolImage[] {
    if (!Array.isArray(images)) return []
    const clean: ToolImage[] = []
    for (const image of images) {
        if (!image || typeof image !== 'object') continue
        const { mediaType, data } = image as Record<string, unknown>
        if (typeof mediaType !== 'string' || !IMAGE_TYPES.has(mediaType)) continue
        if (typeof data !== 'string') continue
        const base64 = data.replace(/^data:[^;,]+;base64,/, '').trim()
        if (!base64) continue
        clean.push({ mediaType: mediaType as ToolImage['mediaType'], data: base64 })
    }
    return clean
}

export function hasToolImages(message: { images?: unknown } | undefined | null): boolean {
    return Array.isArray(message?.images) && message.images.length > 0
}

/** a copy of the message with its images replaced by one `note` line per image */
export function withImagesAsText<T extends Pick<Message, 'content' | 'images'>>(
    message: T,
    note: string,
    count = message.images?.length ?? 0
): T {
    const { images: _images, ...rest } = message
    if (count <= 0) return rest as T
    const notes = Array.from({ length: count }, () => note).join('\n')
    const content = typeof rest.content === 'string' ? rest.content : ''
    return { ...rest, content: content ? `${content}\n${notes}` : notes } as T
}

/**
 * The messages with every image replaced by `note` (the saved history keeps text only;
 * a model without image input gets TOOL_IMAGE_NOT_SHOWN). Messages without images are
 * the same objects.
 */
export function replaceToolImages<T extends Pick<Message, 'content' | 'images'>>(
    messages: T[],
    note: string = TOOL_IMAGE_MARKER
): T[] {
    if (!messages.some(hasToolImages)) return messages
    return messages.map((message) =>
        hasToolImages(message) ? withImagesAsText(message, note) : message
    )
}

/**
 * Keeps the newest `keep` images in the list and turns the older ones into TOOL_IMAGE_MARKER.
 * Changed messages are replaced by copies in the same array (the objects are not changed).
 * Returns how many images were dropped.
 */
export function pruneToolImages<T extends Pick<Message, 'content' | 'images'>>(
    messages: T[],
    keep: number = MAX_LIVE_TOOL_IMAGES
): number {
    let left = Math.max(0, keep)
    let dropped = 0
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]
        if (!message || !hasToolImages(message)) continue
        const images = message.images!
        if (images.length <= left) {
            left -= images.length
            continue
        }
        // the last images of a message are its newest
        const kept = left > 0 ? images.slice(images.length - left) : []
        const old = images.length - kept.length
        const replaced = withImagesAsText(message, TOOL_IMAGE_MARKER, old)
        messages[i] = (kept.length > 0 ? { ...replaced, images: kept } : replaced) as T
        dropped += old
        left = 0
    }
    return dropped
}

/** the picture formats that view_image knows by the first bytes of a file */
export type PictureKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp'

/** the kind of picture from the first bytes of a file; null for a file that is no picture */
export function sniffPictureKind(bytes: Uint8Array): PictureKind | null {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'png'
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
    // "GIF8"
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return 'gif'
    }
    // "RIFF", four bytes of size, "WEBP"
    if (
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return 'webp'
    }
    // "BM", and the reserved bytes of the header are zero
    if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes[6] === 0 && bytes[7] === 0) return 'bmp'
    return null
}
