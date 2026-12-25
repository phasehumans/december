/**
 * The view_image tool: the model sees an image file, such as a screenshot. The cloud agent
 * and the terminal agent share it. Each host gives its own way to read a file and to make
 * a smaller copy. PNG and JPEG go as they are; another format, or a large picture, is
 * turned into a smaller JPEG first.
 */
import { sniffPictureKind } from '@december/shared'

import type { Tool, ToolExecuteContext, ToolImage } from '@december/shared'

export const VIEW_IMAGE_TOOL_NAME = 'view_image'

// providers refuse an image over 5 MB; base64 makes the bytes a third larger
export const IMAGE_MAX_BYTES = 3_700_000
// the longest side a model reads well; a larger picture is scaled down first
export const IMAGE_MAX_SIDE = 1568

/** a host throws this from readBytes when the model must read why the file was not read */
export class ViewImageError extends Error {}

export type ViewImageHost = {
    /** the words of the tool for the model: they say where the files are */
    description: string
    pathDescription: string
    /** the full path of the path that the model gave */
    resolvePath: (path: string, context: ToolExecuteContext) => string
    /** reads a file as bytes */
    readBytes: (path: string) => Promise<Uint8Array>
    /**
     * Makes a JPEG of the first frame of `path` at `out`, with its longest side at most
     * `maxSide`. false: the file is no picture. 'no-tool': the host has no program for it.
     */
    toJpeg: (data: { path: string; out: string; maxSide: number }) => Promise<boolean | 'no-tool'>
    /** removes the converted copy */
    removeFile: (path: string) => Promise<void>
    /** a name for the converted file */
    tempName: () => string
    /**
     * false: the model of this call reads no pictures, and the tool says so. Unset: the
     * host gives the tool only to models that read pictures.
     */
    readsImages?: (context: ToolExecuteContext) => boolean
}

/** the type of an image from its first bytes; null for a format that no provider takes as it is */
export const sniffImageType = (bytes: Uint8Array): ToolImage['mediaType'] | null => {
    const kind = sniffPictureKind(bytes)
    if (kind === 'png') return 'image/png'
    if (kind === 'jpeg') return 'image/jpeg'
    return null
}

const megabytes = (bytes: number): string => (bytes / 1_000_000).toFixed(1)

export const createViewImageTool = (host: ViewImageHost): Tool<{ path: string }> => {
    const { resolvePath, readBytes, toJpeg, removeFile, tempName, readsImages } = host
    return {
        name: VIEW_IMAGE_TOOL_NAME,
        description: host.description,
        inputSchema: {
            type: 'object',
            properties: {
                path: { type: 'string', description: host.pathDescription },
            },
            required: ['path'],
        },
        executionMode: 'parallel',
        execute: async (input, context) => {
            const raw = typeof input?.path === 'string' ? input.path.trim() : ''
            if (!raw) return 'Error: give the path of an image file.'
            const path = resolvePath(raw, context)

            if (readsImages && !readsImages(context)) {
                return `Error: this model does not read pictures, so it cannot see ${path}. Go on without the picture, or tell the user to change to a model that reads pictures.`
            }

            let bytes: Uint8Array
            try {
                bytes = await readBytes(path)
            } catch (error) {
                if (error instanceof ViewImageError) return `Error: ${error.message}`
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
            const converted = await toJpeg({ path, out, maxSide: IMAGE_MAX_SIDE }).catch(
                () => false as const
            )
            if (converted !== true) {
                // a PNG or JPEG gets here only when it is too large
                const size = type
                    ? `${megabytes(bytes.byteLength)} MB, and the limit is ${megabytes(IMAGE_MAX_BYTES)} MB`
                    : ''
                if (converted === 'no-tool') {
                    return type
                        ? `Error: ${path} is too large to show (${size}), and this computer has no program to scale it down (ImageMagick). Make a smaller copy and open that.`
                        : sniffPictureKind(bytes)
                          ? `Error: ${path} is not a png or jpg, and this computer has no program to convert it (ImageMagick). Make a png or jpg copy and open that.`
                          : `Error: ${path} is not an image this tool can show (png, jpg, gif, webp, bmp).`
                }
                return type
                    ? `Error: ${path} is too large to show (${size}), and it could not be scaled down.`
                    : `Error: ${path} is not an image this tool can show (png, jpg, gif, webp, bmp).`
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
                await removeFile(out).catch(() => {
                    // Intentionally swallowed: a file left in the temp folder does no harm
                })
            }
        },
    }
}
