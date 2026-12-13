import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { artifactController } from './artifact.controller'

// the list and the bytes: the tab loads a picture for each row, so reads are generous
const readArtifactsLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 600,
    message: 'Too many requests. Try again in a minute.',
    prefix: 'rl:session-artifacts-read:',
})

const removeArtifactLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: 'Too many deletes. Try again in a minute.',
    prefix: 'rl:session-artifacts-remove:',
})

// mounted on /session, beside the session routes. each route names its own middleware,
// so the other /session requests pass through untouched
const artifactRouter = Router()

artifactRouter.get(
    '/:id/artifacts',
    authMiddleware,
    readArtifactsLimiter,
    artifactController.listArtifacts
)

artifactRouter.get(
    '/:id/artifacts/:artifactId/content',
    authMiddleware,
    readArtifactsLimiter,
    artifactController.getArtifactContent
)

artifactRouter.delete(
    '/:id/artifacts/:artifactId',
    authMiddleware,
    removeArtifactLimiter,
    artifactController.removeArtifact
)

export default artifactRouter
