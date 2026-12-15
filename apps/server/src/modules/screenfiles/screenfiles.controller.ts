import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { downloadParamsSchema, screenSessionParamsSchema } from './screenfiles.schema'
import { screenFilesService } from './screenfiles.service'
import { attachmentDisposition } from './screenfiles.utils'

import type { Request, Response } from 'express'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'

const signedInUser = (req: Request): string => {
    const userId = req.user?.userId as string | undefined
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const listDownloads = asyncHandler(async (req: Request, res: Response) => {
    const userId = signedInUser(req)
    const { id } = screenSessionParamsSchema.parse(req.params)

    const files = await screenFilesService.listDownloads({ userId, sessionId: id })
    return sendSuccess(res, 'downloads fetched successfully', { files })
})

const getDownload = asyncHandler(async (req: Request, res: Response) => {
    const userId = signedInUser(req)
    const { id, name } = downloadParamsSchema.parse(req.params)

    const file = await screenFilesService.openDownload({ userId, sessionId: id, name })
    // the bytes come from the sandbox: always a download, never sniffed into a page, and a
    // page opened directly has no scripts, no origin and loads nothing
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', attachmentDisposition(file.name))
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Length', String(file.sizeBytes))
    res.status(200)

    try {
        await pipeline(Readable.fromWeb(file.stream as WebReadableStream<Uint8Array>), res)
    } catch (error) {
        // the headers are out: the only way left to say it failed is to cut the response
        console.warn(`[ScreenFiles] the download ${name} of session ${id} stopped:`, error)
        res.destroy()
    }
})

export const screenFilesController = {
    listDownloads,
    getDownload,
}
