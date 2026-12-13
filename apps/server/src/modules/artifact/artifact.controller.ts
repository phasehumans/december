import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    artifactContentQuerySchema,
    artifactParamsSchema,
    listArtifactsParamsSchema,
} from './artifact.schema'
import { artifactService } from './artifact.service'
import { contentDisposition, parseByteRange } from './artifact.utils'

import type { Request, Response } from 'express'

const signedInUser = (req: Request): string => {
    const userId = req.user?.userId as string | undefined
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const listArtifacts = asyncHandler(async (req: Request, res: Response) => {
    const userId = signedInUser(req)
    const { id } = listArtifactsParamsSchema.parse(req.params)

    const artifacts = await artifactService.listArtifacts({ userId, sessionId: id })
    return sendSuccess(res, 'artifacts fetched successfully', { artifacts })
})

const getArtifactContent = asyncHandler(async (req: Request, res: Response) => {
    const userId = signedInUser(req)
    const { id, artifactId } = artifactParamsSchema.parse(req.params)
    const { download } = artifactContentQuerySchema.parse(req.query)

    const content = await artifactService.getArtifactContent({
        userId,
        sessionId: id,
        artifactId,
    })
    // the bytes come from the agent: the browser must not sniff them into a page, and a
    // page that is opened directly has no scripts, no origin and loads nothing
    res.setHeader('Content-Type', content.contentType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.setHeader('Cache-Control', 'private, max-age=300')
    res.setHeader(
        'Content-Disposition',
        contentDisposition({ name: content.name, download: download === '1' })
    )
    // a recording (video) seeks with Range requests
    const body = Buffer.from(content.body)
    res.setHeader('Accept-Ranges', 'bytes')
    const range = parseByteRange({ header: req.headers.range, size: body.byteLength })
    if (range === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${body.byteLength}`)
        return res.status(416).end()
    }
    if (range) {
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${body.byteLength}`)
        return res.status(206).send(body.subarray(range.start, range.end + 1))
    }
    return res.status(200).send(body)
})

const removeArtifact = asyncHandler(async (req: Request, res: Response) => {
    const userId = signedInUser(req)
    const { id, artifactId } = artifactParamsSchema.parse(req.params)

    await artifactService.removeArtifact({ userId, sessionId: id, artifactId })
    return sendSuccess(res, 'artifact deleted successfully', { deleted: true })
})

export const artifactController = {
    listArtifacts,
    getArtifactContent,
    removeArtifact,
}
