import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { screenController } from './screen.controller'
import { toTicketLimitKey } from './screen.utils'

// each start queues a worker job that runs the desktop in the sandbox
const screenStartLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many screen starts. Try again in a minute.',
    prefix: 'rl:screen-start:',
})

// one ticket per socket; a tab that reconnects asks again. RN9: counted per user and
// session, so one session that reconnects does not use up the tickets of the other tabs
const screenTicketLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many screen connections. Try again in a minute.',
    prefix: 'rl:screen-ticket:',
    keyBy: (req) => toTicketLimitKey({ userId: req.user?.userId, sessionId: req.params.id }),
})

// Take over and Give back
const screenControlLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many changes. Try again in a minute.',
    prefix: 'rl:screen-control:',
})

/**
 * The Computer tab's real screen (CU1-B). Mounted on /api/v1/session(s), so the paths are
 * /:id/screen/... The websocket itself (/:id/screen/ws) is an upgrade on the http server
 * (screen.proxy.ts), not an express route.
 */
const screenRouter = Router()

screenRouter.use('/:id/screen', authMiddleware)

screenRouter.get('/:id/screen', screenController.getScreenStatus)
screenRouter.post('/:id/screen/start', screenStartLimiter, screenController.startScreen)
screenRouter.post('/:id/screen/ticket', screenTicketLimiter, screenController.createScreenTicket)
screenRouter.post('/:id/screen/control', screenControlLimiter, screenController.setScreenControl)

export default screenRouter
