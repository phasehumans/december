/**
 * The view_image tool of a cloud run (U1-A): the model sees an image file of the sandbox,
 * such as a screenshot the user attached to a message. Offered only to models that read
 * images. The tool itself is the shared one of the terminal agent; here it reads the files
 * of the sandbox, and ImageMagick in the sandbox makes the smaller JPEG.
 */
import { posix } from 'node:path'

import {
    createViewImageTool as createSharedViewImageTool,
    sniffImageType,
    VIEW_IMAGE_TOOL_NAME,
} from '@december/tools'

import { shellQuote } from './shell-quote'

import type { Tool } from '@december/shared'

export { sniffImageType, VIEW_IMAGE_TOOL_NAME }

const WORKSPACE_DIR = '/workspace'

export type ViewImageDeps = {
    /** runs a command in the sandbox */
    exec: (command: string) => Promise<{ exitCode: number | null; output: string }>
    /** reads a file of the sandbox as bytes */
    readBytes: (path: string) => Promise<Uint8Array>
    /** a name for the converted file; tests pass a fixed one */
    tempName?: () => string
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
    return createSharedViewImageTool({
        description:
            'Look at an image file in the sandbox: a screenshot or a picture the user attached, or one you made. Returns the image so you can see it.',
        pathDescription:
            'The path of the image file in the sandbox (png, jpg, gif, webp, bmp). A relative path is read from /workspace.',
        resolvePath: toAbsolute,
        readBytes,
        tempName,
        toJpeg: async ({ path, out, maxSide }) => {
            const converted = await exec(
                `convert ${shellQuote(`${path}[0]`)} -auto-orient -resize ${maxSide}x${maxSide}\\> -quality 85 ${shellQuote(out)}`
            )
            return converted.exitCode === 0
        },
        removeFile: async (out) => {
            await exec(`rm -f ${shellQuote(out)}`)
        },
    })
}

/** the tool for a run, or null for a model that reads no images */
export const viewImageToolFor = (data: ViewImageDeps & { readsImages: boolean }) => {
    const { readsImages, ...deps } = data
    return readsImages ? createViewImageTool(deps) : null
}
