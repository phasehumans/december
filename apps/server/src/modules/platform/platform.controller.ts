import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { listReposQuerySchema } from './platform.schema'
import { platformService } from './platform.service'

import type { Request, Response } from 'express'

const getUserGithubRepos = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { page, limit, search } = listReposQuerySchema.parse(req.query)

    const result = await platformService.getUserGithubRepos({
        userId,
        page,
        limit,
        search,
    })

    return sendSuccess(res, 'github repositories fetched successfully', result)
})

const getUserGitlabRepos = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId as string | undefined

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    const { page, limit, search } = listReposQuerySchema.parse(req.query)

    const result = await platformService.getUserGitlabRepos({ userId, page, limit, search })

    return sendSuccess(res, 'gitlab repositories fetched successfully', result)
})

export const platformController = {
    getUserGithubRepos,
    getUserGitlabRepos,
}
