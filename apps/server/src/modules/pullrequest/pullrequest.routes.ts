import { Router } from 'express'

import { env } from '../../env'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { pullRequestController } from './pullrequest.controller'

// the pull request tab of a session (GitHub): mounted on the session router at
// /session/:id/pull-request, after its auth, so `:id` comes in through mergeParams

// each write is a call to GitHub as the user; cap it per user
const reviewWriteLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_PULL_REQUEST_REVIEW,
    message: 'Too many pull request changes. Try again in a minute.',
    prefix: 'rl:pull-request-review:',
})

const pullRequestRouter = Router({ mergeParams: true })

pullRequestRouter.get('/', pullRequestController.getPullRequestDetail)
pullRequestRouter.get('/timeline', pullRequestController.getPullRequestTimeline)
pullRequestRouter.get('/files', pullRequestController.getPullRequestFiles)
pullRequestRouter.get('/commits', pullRequestController.getPullRequestCommits)
pullRequestRouter.get('/checks', pullRequestController.getPullRequestChecks)

pullRequestRouter.post('/comments', reviewWriteLimiter, pullRequestController.postComment)
pullRequestRouter.post('/reviews', reviewWriteLimiter, pullRequestController.submitReview)
pullRequestRouter.post('/merge', reviewWriteLimiter, pullRequestController.merge)
pullRequestRouter.post('/ready', reviewWriteLimiter, pullRequestController.markReady)
pullRequestRouter.patch('/state', reviewWriteLimiter, pullRequestController.setState)
pullRequestRouter.post(
    '/threads/:threadId/resolve',
    reviewWriteLimiter,
    pullRequestController.resolveThread
)
pullRequestRouter.put('/viewed', reviewWriteLimiter, pullRequestController.setViewed)
pullRequestRouter.delete('/branch', reviewWriteLimiter, pullRequestController.deleteBranch)

export default pullRequestRouter
