import { SCREEN_FILE_MAX_BYTES, SCREEN_FILE_MAX_MB } from '@december/shared'
import express, { Router } from 'express'

import { env } from '../../env'
import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'
import { AppError } from '../../shared/appError'

import { screenFilesController } from './screenfiles.controller'

import type { NextFunction, Request, Response } from 'express'

const readFile = express.raw({ type: 'application/octet-stream', limit: SCREEN_FILE_MAX_BYTES })

/** reads the file from the body. a body over the cap stops here with a 413 */
const readFileBody = (req: Request, res: Response, next: NextFunction) =>
    readFile(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
            return next(new AppError(`the file is larger than ${SCREEN_FILE_MAX_MB} MB`, 413))
        }
        return next(error)
    })

// each drop writes up to 20 MB into the machine
const putFileLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many files. Try again in a minute.',
    prefix: 'rl:screen-files-put:',
})

// the Downloads list and each download run a command in the machine
const downloadsLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_MACHINE_COMMAND,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:screen-files-downloads:',
})

// files in and out of the Computer tab's screen (RC5-A, RC6-A). mounted on /session beside
// the session routes; each route names its own middleware, so the other /session requests
// pass through untouched
const screenFilesRouter = Router()

screenFilesRouter.post(
    '/:id/screen/files',
    authMiddleware,
    putFileLimiter,
    readFileBody,
    screenFilesController.putFileOnDesktop
)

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
