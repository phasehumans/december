import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { machineController } from './machine.controller'

// each start makes or wakes a sandbox
const startLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many starts. Try again in a minute.',
    prefix: 'rl:machine-start:',
})

const pauseLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many pauses. Try again in a minute.',
    prefix: 'rl:machine-pause:',
})

const warmLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many warm starts. Try again in a minute.',
    prefix: 'rl:machine-warm:',
})

/**
 * The session's computer from the Computer tab, without a prompt (AS1-B, AS2-B). Mounted
 * on /api/v1/session(s): /:id/machine/start and /:id/machine/pause. Each route names its
 * own middleware, so the other /session requests pass through untouched.
 */
const machineRouter = Router()

machineRouter.post(
    '/:id/machine/start',
    authMiddleware,
    startLimiter,
    machineController.startMachine
)
machineRouter.post(
    '/:id/machine/pause',
    authMiddleware,
    pauseLimiter,
    machineController.pauseMachine
)

/** mounted on /api/v1/machine: a computer for a prompt that has no session yet */
export const machineWarmRouter = Router()

machineWarmRouter.post('/warm', authMiddleware, warmLimiter, machineController.warmMachine)

export default machineRouter
