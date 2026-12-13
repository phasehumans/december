import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { machineParamsSchema } from './machine.schema'
import { machineService } from './machine.service'

import type { Request, Response } from 'express'

const requireUserId = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const startMachine = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = machineParamsSchema.parse(req.params)
    const result = await machineService.startMachine({ userId, sessionId: id })
    return sendSuccess(res, 'computer starting', result)
})

const pauseMachine = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { id } = machineParamsSchema.parse(req.params)
    const result = await machineService.pauseMachine({ userId, sessionId: id })
    return sendSuccess(res, 'computer pausing', result)
})

export const machineController = {
    startMachine,
    pauseMachine,
}
