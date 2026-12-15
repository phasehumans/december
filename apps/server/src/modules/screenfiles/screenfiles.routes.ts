import { Router } from 'express'

import { env } from '../../env'
import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { screenFilesController } from './screenfiles.controller'

// the Downloads list and each download run a command in the machine
const downloadsLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_MACHINE_COMMAND,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:screen-files-downloads:',
})

// files out of the Computer tab's screen (RC6-A). mounted on /session beside the session
// routes; each route names its own middleware, so the other /session requests pass through
// untouched. The drop of files onto the screen went with take over (TK1-B)
const screenFilesRouter = Router()

screenFilesRouter.get(
    '/:id/screen/downloads',
    authMiddleware,
    downloadsLimiter,
    screenFilesController.listDownloads
)

screenFilesRouter.get(
    '/:id/screen/downloads/:name',
    authMiddleware,
    downloadsLimiter,
    screenFilesController.getDownload
)

export default screenFilesRouter
