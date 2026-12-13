import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { screenControlBodySchema, screenParamsSchema, startScreenBodySchema } from './screen.schema'
import { screenService } from './screen.service'

import type { Request, Response } from 'express'

const requireUserId = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const getScreenStatus = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenParamsSchema.parse(req.params)
    const result = await screenService.getScreenStatus({ userId, sessionId: id })
    return sendSuccess(res, 'screen status', result)
})

const startScreen = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenParamsSchema.parse(req.params)
    const { tz } = startScreenBodySchema.parse(req.body ?? {})
    const result = await screenService.startScreen({ userId, sessionId: id, tz })
    return sendSuccess(res, 'screen starting', result)
})

const createScreenTicket = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenParamsSchema.parse(req.params)
    const result = await screenService.createTicket({ userId, sessionId: id })
    // a ticket and a password: never cached
    res.set('Cache-Control', 'no-store')
    return sendSuccess(res, 'screen ticket', result)
})

const setScreenControl = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = screenParamsSchema.parse(req.params)
    const { mode } = screenControlBodySchema.parse(req.body)
    const result = await screenService.setControl({ userId, sessionId: id, mode })
    return sendSuccess(res, 'screen control', result)
})

export const screenController = {
    getScreenStatus,
    startScreen,
    createScreenTicket,
    setScreenControl,
}
