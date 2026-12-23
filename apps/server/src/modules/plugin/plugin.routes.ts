import express, { Router } from 'express'

import { env } from '../../env'
import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'
import { AppError } from '../../shared/appError'

import { pluginController } from './plugin.controller'
import { MAX_ZIP_BYTES } from './plugin.zip'

import type { NextFunction, Request, Response } from 'express'

// an install or an update downloads a repository from github: a per-user limit keeps one
// account from making the server download all day
const pluginFetchLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: env.RATE_LIMIT_PLUGIN_FETCH,
    message: 'Too many plugin installs. Try again in 15 minutes.',
    prefix: 'rl:plugin-fetch:',
})

const readZip = express.raw({ type: 'application/octet-stream', limit: MAX_ZIP_BYTES })

/** reads the .zip from the body. a body over the cap stops here with a 413 */
const readZipBody = (req: Request, res: Response, next: NextFunction) =>
    readZip(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
            return next(new AppError('The .zip is over 5 MB.', 413))
        }
        return next(error)
    })

// plugins installed on the account (connections page), mounted at /connections/plugins
const pluginRouter = Router()

pluginRouter.use(authMiddleware)

pluginRouter.get('/', pluginController.listPlugins)
pluginRouter.get('/marketplace', pluginController.listMarketplace)
pluginRouter.post('/', pluginFetchLimiter, pluginController.installPlugin)
pluginRouter.post(
    '/upload/check',
    pluginFetchLimiter,
    readZipBody,
    pluginController.checkPluginUpload
)
pluginRouter.post('/upload', pluginFetchLimiter, readZipBody, pluginController.installPluginUpload)
pluginRouter.patch('/:name', pluginController.setPluginEnabled)
pluginRouter.post('/:name/update', pluginFetchLimiter, pluginController.updatePlugin)
pluginRouter.delete('/:name', pluginController.uninstallPlugin)

export default pluginRouter
