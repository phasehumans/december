import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { repositorySetupQuerySchema, saveRepositorySetupSchema } from './repositorysetup.schema'
import { repositorySetupService } from './repositorysetup.service'

import type { Request, Response } from 'express'

const requireUserId = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const getSetup = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { provider, repoFullName } = repositorySetupQuerySchema.parse(req.query)
    const result = await repositorySetupService.getSetup({ userId, provider, repoFullName })
    return sendSuccess(res, 'repository setup fetched', result)
})

const saveSetup = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { provider, repoFullName, ...setup } = saveRepositorySetupSchema.parse(req.body)
    const result = await repositorySetupService.saveSetup({
        userId,
        provider,
        repoFullName,
        setup,
    })
    return sendSuccess(res, 'repository setup saved', result)
})

export const repositorySetupController = {
    getSetup,
    saveSetup,
}
