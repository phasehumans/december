import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { screenToolsController } from './screentools.controller'

import type { Request } from 'express'

/** counted per session (of this user) rather than per user */
const sessionKey = (req: Request): string | null =>
    typeof req.params.id === 'string' && req.user?.userId
        ? `session:${req.params.id}:${req.user.userId}`
        : null

// a restart starts programs in the machine
const restartLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many restarts. Try again in a minute.',
    prefix: 'rl:screen-restart:',
})

// the tab sends its shape after each resize (SZ1-C): counted per session
const sizeLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 20,
    message: 'Too many size changes. Try again in a minute.',
    prefix: 'rl:screen-size:',
    keyBy: (req) => sessionKey(req),
})

const clipboardLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:screen-clipboard:',
})

// each open starts Chromium on the screen or adds a tab
const openPortLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:screen-open-port:',
    keyBy: (req) => sessionKey(req),
})

// each open writes a page into the machine and adds a Chromium tab (ONE1-B)
const openArtifactLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:screen-open-artifact:',
    keyBy: (req) => sessionKey(req),
})

// each screenshot is stored in the file store
const screenshotLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many screenshots. Try again in a minute.',
    prefix: 'rl:screen-screenshot:',
})

// the ⋯ menu of the Computer tab (DT8-A, DT11-A, DT12-A). mounted on /session beside the
// screen routes; each route names its own middleware, so the other /session requests pass
// through untouched
const screenToolsRouter = Router()

screenToolsRouter.post(
    '/:id/screen/restart',
    authMiddleware,
    restartLimiter,
    screenToolsController.restart
)
screenToolsRouter.get(
    '/:id/screen/clipboard',
    authMiddleware,
    clipboardLimiter,
    screenToolsController.readClipboard
)
screenToolsRouter.post(
    '/:id/screen/size',
    authMiddleware,
    sizeLimiter,
    screenToolsController.setSize
)
screenToolsRouter.post(
    '/:id/screen/open-port',
    authMiddleware,
    openPortLimiter,
    screenToolsController.openPort
)
// ONE1-B: an HTML artifact opened in the screen's Chromium
screenToolsRouter.post(
    '/:id/artifacts/:artifactId/open',
    authMiddleware,
    openArtifactLimiter,
    screenToolsController.openArtifact
)
screenToolsRouter.post(
    '/:id/screen/screenshot',
    authMiddleware,
    screenshotLimiter,
    screenToolsController.saveScreenshot
)

export default screenToolsRouter
