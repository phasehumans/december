/**
 * The view_image tool of a cloud run (U1-A): the model sees an image file of the sandbox,
 * such as a screenshot the user attached to a message. Offered only to models that read
 * images. PNG and JPEG go as they are; another format, or a large picture, is turned into
 * a smaller JPEG with ImageMagick in the sandbox first.
 */
import { posix } from 'node:path'

import { shellQuote } from './shell-quote'

import type { Tool, ToolImage } from '@december/shared'

export const VIEW_IMAGE_TOOL_NAME = 'view_image'

const WORKSPACE_DIR = '/workspace'
// providers refuse an image over 5 MB; base64 makes the bytes a third larger
const IMAGE_MAX_BYTES = 3_700_000
// the longest side a model reads well; a larger picture is scaled down first
const IMAGE_MAX_SIDE = 1568

const VIEW_IMAGE_SCHEMA = {
    type: 'object',
    properties: {
        path: {
            type: 'string',
            description:
                'The path of the image file in the sandbox (png, jpg, gif, webp, bmp). A relative path is read from /workspace.',
        },
    },
    required: ['path'],
}

export type ViewImageDeps = {
    /** runs a command in the sandbox */
    exec: (command: string) => Promise<{ exitCode: number | null; output: string }>
    /** reads a file of the sandbox as bytes */
    readBytes: (path: string) => Promise<Uint8Array>
    /** a name for the converted file; tests pass a fixed one */
    tempName?: () => string
}

/** the type of an image from its first bytes; null for another format */
export const sniffImageType = (bytes: Uint8Array): ToolImage['mediaType'] | null => {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'image/png'
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    return null
}

const toAbsolute = (path: string) =>
    posix.normalize(path.startsWith('/') ? path : posix.join(WORKSPACE_DIR, path))

export const createViewImageTool = (deps: ViewImageDeps): Tool<{ path: string }> => {
    const {
        exec,
        readBytes,
        tempName = () =>
            `/tmp/december-view-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`,
    } = deps
    return {
        name: VIEW_IMAGE_TOOL_NAME,
        description:
            'Look at an image file in the sandbox: a screenshot or a picture the user attached, or one you made. Returns the image so you can see it.',
        inputSchema: VIEW_IMAGE_SCHEMA,
        executionMode: 'parallel',
        execute: async (input) => {
            const raw = typeof input?.path === 'string' ? input.path.trim() : ''
            if (!raw) return 'Error: give the path of an image file.'
            const path = toAbsolute(raw)

            let bytes: Uint8Array
            try {
                bytes = await readBytes(path)
            } catch {
                return `Error: could not read ${path}. Check the path.`
            }
            const type = sniffImageType(bytes)
            if (type && bytes.byteLength <= IMAGE_MAX_BYTES) {
                return {
                    text: `The image ${path}.`,
                    images: [{ mediaType: type, data: Buffer.from(bytes).toString('base64') }],
                }
            }

            // another format, or too large: a smaller JPEG of the first frame
            const out = tempName()
            const converted = await exec(
                `convert ${shellQuote(`${path}[0]`)} -auto-orient -resize ${IMAGE_MAX_SIDE}x${IMAGE_MAX_SIDE}\\> -quality 85 ${shellQuote(out)}`
            ).catch(() => null)
            if (!converted || converted.exitCode !== 0) {
                return `Error: ${path} is not an image this tool can show (png, jpg, gif, webp, bmp).`
            }
            try {
                const small = await readBytes(out)
                if (small.byteLength > IMAGE_MAX_BYTES) {
                    return `Error: ${path} is too large to show, even scaled down.`
                }
                return {
                    text: `The image ${path}, scaled to fit ${IMAGE_MAX_SIDE} pixels.`,
                    images: [
                        { mediaType: 'image/jpeg', data: Buffer.from(small).toString('base64') },
                    ],
                }
            } catch {
                return `Error: could not read the converted copy of ${path}.`
            } finally {
                await exec(`rm -f ${shellQuote(out)}`).catch(() => {
                    // Intentionally swallowed: a file left in /tmp does no harm
                })
            }
        },
    }
}

/** the tool for a run, or null for a model that reads no images */
export const viewImageToolFor = (data: ViewImageDeps & { readsImages: boolean }) => {
    const { readsImages, ...deps } = data
    return readsImages ? createViewImageTool(deps) : null
}
