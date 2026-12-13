import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { browserProfileParamsSchema } from './browserprofile.schema'
import { browserProfileService } from './browserprofile.service'

import type { Request, Response } from 'express'

const requireUserId = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const getProfile = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = browserProfileParamsSchema.parse(req.params)
    const result = await browserProfileService.getProfile({ userId, sessionId: id })
    return sendSuccess(res, 'browser profile fetched successfully', result)
})

const saveProfile = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = browserProfileParamsSchema.parse(req.params)
    const result = await browserProfileService.saveProfile({ userId, sessionId: id })
    return sendSuccess(res, 'logins kept', result)
})

const forgetProfile = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = browserProfileParamsSchema.parse(req.params)
    const result = await browserProfileService.forgetProfile({ userId, sessionId: id })
    return sendSuccess(res, 'logins forgotten', result)
})

export const browserProfileController = {
    getProfile,
    saveProfile,
    forgetProfile,
}
