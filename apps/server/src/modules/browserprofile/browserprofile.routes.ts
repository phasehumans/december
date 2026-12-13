import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { browserProfileController } from './browserprofile.controller'

const readProfileLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: 'Too many requests. Try again in a minute.',
    prefix: 'rl:browser-profile-read:',
})

// a save packs the profile in the machine and uploads it
const saveProfileLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 6,
    message: 'Too many saves. Try again in a minute.',
    prefix: 'rl:browser-profile-save:',
})

const forgetProfileLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 20,
    message: 'Too many requests. Try again in a minute.',
    prefix: 'rl:browser-profile-forget:',
})

// "Keep logins" / "Forget logins" of the Computer tab (DV2-B), mounted on /session beside
// the session routes. each route names its own middleware
const browserProfileRouter = Router()

browserProfileRouter.get(
    '/:id/browser-profile',
    authMiddleware,
    readProfileLimiter,
    browserProfileController.getProfile
)

browserProfileRouter.post(
    '/:id/browser-profile',
    authMiddleware,
    saveProfileLimiter,
    browserProfileController.saveProfile
)

browserProfileRouter.delete(
    '/:id/browser-profile',
    authMiddleware,
    forgetProfileLimiter,
    browserProfileController.forgetProfile
)

export default browserProfileRouter
