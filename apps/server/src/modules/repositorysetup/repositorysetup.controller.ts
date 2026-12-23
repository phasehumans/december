import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    answerSuggestionSchema,
    repositorySetupQuerySchema,
    saveRepositorySetupSchema,
    suggestionQuerySchema,
} from './repositorysetup.schema'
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

const getSuggestion = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const { sessionId } = suggestionQuerySchema.parse(req.query)
    const result = await repositorySetupService.getSuggestion({ userId, sessionId })
    return sendSuccess(res, 'setup suggestion fetched', result)
})

const answerSuggestion = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const answer = answerSuggestionSchema.parse(req.body)
    const result = await repositorySetupService.answerSuggestion({
        userId,
        sessionId: answer.sessionId,
        setup: answer.accepted ? answer.setup : null,
    })
    return sendSuccess(res, 'setup suggestion answered', result)
})

export const repositorySetupController = {
    getSetup,
    saveSetup,
    getSuggestion,
    answerSuggestion,
}
