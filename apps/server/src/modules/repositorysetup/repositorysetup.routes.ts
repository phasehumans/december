import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { repositorySetupController } from './repositorysetup.controller'

const readLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: 'Too many requests. Try again in a minute.',
    prefix: 'rl:repository-setup-read:',
})

const saveLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many changes. Try again in a minute.',
    prefix: 'rl:repository-setup-save:',
})

const repositorySetupRouter = Router()

repositorySetupRouter.use(authMiddleware)

repositorySetupRouter.get('/', readLimiter, repositorySetupController.getSetup)
repositorySetupRouter.put('/', saveLimiter, repositorySetupController.saveSetup)
repositorySetupRouter.get('/suggestion', readLimiter, repositorySetupController.getSuggestion)
repositorySetupRouter.post('/suggestion', saveLimiter, repositorySetupController.answerSuggestion)

export default repositorySetupRouter
