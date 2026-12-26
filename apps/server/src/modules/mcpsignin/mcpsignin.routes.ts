import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { mcpSignInController } from './mcpsignin.controller'

// each start asks a server outside december for its sign-in page
const signInLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    message: 'Too many sign-ins. Try again in 15 minutes.',
    prefix: 'rl:mcp-sign-in:',
})

// sign-in to the hosted mcp servers of plugins (#671), mounted at /connections/sign-ins
const mcpSignInRouter = Router()

// a browser redirect, so it checks the user itself
mcpSignInRouter.get('/callback', signInLimiter, mcpSignInController.signInCallback)
mcpSignInRouter.post('/:name', authMiddleware, signInLimiter, mcpSignInController.startSignIn)
mcpSignInRouter.delete('/:name', authMiddleware, mcpSignInController.signOut)

export default mcpSignInRouter
