import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import {
    mergeBodySchema,
    postCommentBodySchema,
    pullRequestFilesQuerySchema,
    pullRequestParamsSchema,
    pullRequestQuerySchema,
    resolveThreadBodySchema,
    setStateBodySchema,
    setViewedBodySchema,
    submitReviewBodySchema,
    threadParamsSchema,
} from './pullrequest.schema'
import { pullRequestService } from './pullrequest.service'

import type { Request, Response } from 'express'

const userIdOf = (req: Request): string => {
    const userId = req.user?.userId as string | undefined
    if (!userId) {
        throw new AppError('unauthorized', 401)
    }
    return userId
}

const getPullRequestDetail = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.getPullRequestDetail({ userId, sessionId: id, number })
    return sendSuccess(res, 'pull request fetched', result)
})

const getPullRequestTimeline = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.getPullRequestTimeline({
        userId,
        sessionId: id,
        number,
    })
    return sendSuccess(res, 'pull request timeline fetched', result)
})

const getPullRequestFiles = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { sha, number } = pullRequestFilesQuerySchema.parse(req.query)
    const result = await pullRequestService.getPullRequestFiles({
        userId,
        sessionId: id,
        number,
        sha,
    })
    return sendSuccess(res, 'pull request files fetched', result)
})

const getPullRequestCommits = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.getPullRequestCommits({ userId, sessionId: id, number })
    return sendSuccess(res, 'pull request commits fetched', result)
})

const getPullRequestChecks = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.getPullRequestChecks({ userId, sessionId: id, number })
    return sendSuccess(res, 'pull request checks fetched', result)
})

const postComment = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { body, replyTo } = postCommentBodySchema.parse(req.body)
    const result = await pullRequestService.postPullRequestComment({
        userId,
        sessionId: id,
        number,
        body,
        replyTo,
    })
    return sendSuccess(res, 'comment posted', result)
})

const submitReview = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { event, body, commitId, comments } = submitReviewBodySchema.parse(req.body)
    const result = await pullRequestService.submitPullRequestReview({
        userId,
        sessionId: id,
        number,
        event,
        body,
        commitId,
        comments,
    })
    return sendSuccess(res, 'review submitted', result)
})

const merge = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { method, sha } = mergeBodySchema.parse(req.body)
    const result = await pullRequestService.mergePullRequest({
        userId,
        sessionId: id,
        number,
        method,
        sha,
    })
    return sendSuccess(res, 'pull request merged', result)
})

const markReady = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.markPullRequestReady({ userId, sessionId: id, number })
    return sendSuccess(res, 'pull request ready for review', result)
})

const setState = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { state } = setStateBodySchema.parse(req.body)
    const result = await pullRequestService.setPullRequestState({
        userId,
        sessionId: id,
        number,
        state,
    })
    return sendSuccess(res, 'pull request state changed', result)
})

const resolveThread = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id, threadId } = threadParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { resolved } = resolveThreadBodySchema.parse(req.body)
    const result = await pullRequestService.resolvePullRequestThread({
        userId,
        sessionId: id,
        number,
        threadId,
        resolved,
    })
    return sendSuccess(res, resolved ? 'thread resolved' : 'thread unresolved', result)
})

const setViewed = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const { path, viewed } = setViewedBodySchema.parse(req.body)
    const result = await pullRequestService.setPullRequestFileViewed({
        userId,
        sessionId: id,
        number,
        path,
        viewed,
    })
    return sendSuccess(res, 'file viewed state saved', result)
})

const deleteBranch = asyncHandler(async (req: Request, res: Response) => {
    const userId = userIdOf(req)
    const { id } = pullRequestParamsSchema.parse(req.params)
    const { number } = pullRequestQuerySchema.parse(req.query)
    const result = await pullRequestService.deletePullRequestBranch({
        userId,
        sessionId: id,
        number,
    })
    return sendSuccess(res, 'branch deleted', result)
})

export const pullRequestController = {
    getPullRequestDetail,
    getPullRequestTimeline,
    getPullRequestFiles,
    getPullRequestCommits,
    getPullRequestChecks,
    postComment,
    submitReview,
    merge,
    markReady,
    setState,
    resolveThread,
    setViewed,
    deleteBranch,
}
