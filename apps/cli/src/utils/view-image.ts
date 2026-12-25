/**
 * view_image in the terminal: the shared tool, with the files of this computer. A PNG or a
 * JPEG in the size limit needs no program. Another format, or a large picture, needs
 * ImageMagick, or sips on macOS. The tool is always loaded, and tells a model that reads no
 * pictures so: the user can change the model in the middle of a session.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { modelReadsImages } from '@december/providers'
import { createViewImageTool, IMAGE_MAX_BYTES, ViewImageError } from '@december/tools'

import type { ToolExecuteContext } from '@december/shared'

/** a larger file is not read into memory to find out that it is no picture */
const SOURCE_MAX_BYTES = 64_000_000
const CONVERT_TIMEOUT_MS = 20_000

/** missing: the computer does not have the program */
export type ProgramResult = 'ok' | 'failed' | 'missing'
export type RunProgram = (
    command: string,
    args: string[],
    timeoutMs: number
) => Promise<ProgramResult>

const runProgram: RunProgram = (command, args, timeoutMs) =>
    new Promise((resolve) => {
        execFile(
            command,
            args,
            { timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true },
            (error) => {
                if (!error) return resolve('ok')
                resolve((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed')
            }
        )
    })

/** the programs that can make the JPEG, in the order they are tried */
export const jpegConverters = (data: {
    platform: NodeJS.Platform
    path: string
    out: string
    maxSide: number
    /** the file is over the size limit, so the copy must have fewer pixels */
    scaleDown: boolean
}): Array<{ command: string; args: string[] }> => {
    const { platform, path: file, out, maxSide, scaleDown } = data
    // `[0]`: the first frame of a gif. `>`: never make a small picture larger
    const magickArgs = [
        `${file}[0]`,
        '-auto-orient',
        '-resize',
        `${maxSide}x${maxSide}>`,
        '-quality',
        '85',
        out,
    ]
    const converters = [{ command: 'magick', args: magickArgs }]
    // on Windows, convert is a disk program of the system
    if (platform !== 'win32') converters.push({ command: 'convert', args: magickArgs })
    if (platform === 'darwin') {
        converters.push({
            command: 'sips',
            // -Z only for a large file: it can also make a small picture larger
            args: [
                '-s',
                'format',
                'jpeg',
                ...(scaleDown ? ['-Z', String(maxSide)] : []),
                file,
                '--out',
                out,
            ],
        })
    }
    return converters
}

/** true when the model of the agent that runs the tool reads pictures */
const agentReadsImages = (context: ToolExecuteContext): boolean => {
    const model = context.agent?.modelOptions?.model
    return typeof model === 'string' && modelReadsImages(model, context.agent?.llm?.id)
}

export const createLocalViewImageTool = (
    deps: {
        run?: RunProgram
        platform?: NodeJS.Platform
        readsImages?: (context: ToolExecuteContext) => boolean
    } = {}
) => {
    const { run = runProgram, platform = process.platform, readsImages = agentReadsImages } = deps
    return createViewImageTool({
        description:
            'Look at an image file on this computer: a screenshot, a picture the user named or pasted, or one you made. Returns the image so you can see it. read_file cannot show pictures.',
        pathDescription:
            'Path of the image file (png, jpg, gif, webp, bmp), absolute or relative to the working directory.',
        // as read_file does
        resolvePath: (file, context) => path.resolve(context.operations.env.cwd(), file),
        readsImages,
        readBytes: async (file) => {
            const { size } = await fs.stat(file)
            if (size > SOURCE_MAX_BYTES) {
                throw new ViewImageError(
                    `${file} is ${(size / 1_000_000).toFixed(1)} MB. That is too large to open. Make a smaller copy and open that.`
                )
            }
            return fs.readFile(file)
        },
        tempName: () =>
            path.join(
                os.tmpdir(),
                `december-view-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`
            ),
        toJpeg: async ({ path: file, out, maxSide }) => {
            const { size } = await fs.stat(file)
            const converters = jpegConverters({
                platform,
                path: file,
                out,
                maxSide,
                scaleDown: size > IMAGE_MAX_BYTES,
            })
            for (const { command, args } of converters) {
                const result = await run(command, args, CONVERT_TIMEOUT_MS)
                if (result !== 'missing') return result === 'ok'
            }
            return 'no-tool'
        },
        removeFile: (file) => fs.rm(file, { force: true }),
    })
}

export const ViewImageTool = createLocalViewImageTool()
