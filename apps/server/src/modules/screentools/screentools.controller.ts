import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    artifactOpenParamsSchema,
    openPortBodySchema,
    restartBodySchema,
    screenSizeBodySchema,
    screenToolsParamsSchema,
} from './screentools.schema'
import { screenToolsService } from './screentools.service'

import type { Request, Response } from 'express'

const requireUserId = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const restart = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenToolsParamsSchema.parse(req.params)
    const { target } = restartBodySchema.parse(req.body ?? {})
    const result = await screenToolsService.restart({ userId, sessionId: id, target })
    return sendSuccess(res, 'restarted', result)
})

const readClipboard = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenToolsParamsSchema.parse(req.params)
    const result = await screenToolsService.readClipboard({ userId, sessionId: id })
    // the user's own copied text: never cached
    res.set('Cache-Control', 'no-store')
    return sendSuccess(res, 'clipboard read', result)
})

const setSize = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenToolsParamsSchema.parse(req.params)
    const { width, height, source, fit } = screenSizeBodySchema.parse(req.body ?? {})
    const result = await screenToolsService.setSize({
        userId,
        sessionId: id,
        width,
        height,
        source,
        fit,
    })
    return sendSuccess(res, 'screen size set', result)
})

const openPort = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenToolsParamsSchema.parse(req.params)
    const { port } = openPortBodySchema.parse(req.body ?? {})
    const result = await screenToolsService.openPort({ userId, sessionId: id, port })
    return sendSuccess(res, 'port opened', result)
})

const openArtifact = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id, artifactId } = artifactOpenParamsSchema.parse(req.params)
    const result = await screenToolsService.openArtifact({ userId, sessionId: id, artifactId })
    return sendSuccess(res, 'artifact opened', result)
})

const saveScreenshot = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenToolsParamsSchema.parse(req.params)
    const result = await screenToolsService.saveScreenshot({ userId, sessionId: id })
    return sendSuccess(res, 'screenshot saved', result, 201)
})

export const screenToolsController = {
    restart,
    readClipboard,
    setSize,
    openPort,
    openArtifact,
    saveScreenshot,
}
