import { Router } from 'express'

import { env } from '../../env'
import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { sessionCommandController } from './sessioncommand.controller'

// /compact, /btw and titles call a model; /codesearch and /tasks reach the machine
const modelCommandLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_MODEL_COMMAND,
    message: 'Too many commands. Try again in a minute.',
    prefix: 'rl:session-command-model:',
})

// the Files tab, search and Stop run a command in the machine on each call
const machineCommandLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_MACHINE_COMMAND,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:session-command-machine:',
})

// an open Terminal tab reads the process list every 5 s and an open log every 2.5 s: its own
// limit, so several tabs do not use up the one of files and search (#664)
const machinePollLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_MACHINE_POLL,
    message: 'Too many requests to the computer. Try again in a minute.',
    prefix: 'rl:session-command-poll:',
})

// Replace all writes files in the machine: the same cap as a save of the Editor
const replaceLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: 'Too many saves. Try again in a minute.',
    prefix: 'rl:session-save-file:',
})

// the Problems panel runs the project's typecheck and lint in the machine (LS2)
const checkLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many checks. Try again in a minute.',
    prefix: 'rl:session-check:',
})

// the slash commands of a session (#632 section 3). mounted on /session before the
// session router, so "check" and "review" are not read as a session id
const sessionCommandRouter = Router()

sessionCommandRouter.use(authMiddleware)

sessionCommandRouter.get('/check', sessionCommandController.getCheck)
sessionCommandRouter.post('/review', sessionCommandController.startReview)
sessionCommandRouter.get('/:id/context', sessionCommandController.getContext)
sessionCommandRouter.post(
    '/:id/compact',
    modelCommandLimiter,
    sessionCommandController.compactSession
)
sessionCommandRouter.post('/:id/clear', sessionCommandController.clearSession)
sessionCommandRouter.post('/:id/fork', sessionCommandController.forkSession)
sessionCommandRouter.get('/:id/turns', sessionCommandController.listTurns)
sessionCommandRouter.post('/:id/rewind', sessionCommandController.rewindSession)
sessionCommandRouter.post('/:id/btw', modelCommandLimiter, sessionCommandController.askSideQuestion)
sessionCommandRouter.post('/:id/title', modelCommandLimiter, sessionCommandController.generateTitle)
sessionCommandRouter.get('/:id/code-search', sessionCommandController.searchCode)
sessionCommandRouter.get('/:id/tasks', machinePollLimiter, sessionCommandController.listTasks)
sessionCommandRouter.post(
    '/:id/tasks/:pid/stop',
    machineCommandLimiter,
    sessionCommandController.stopTask
)
// TM3-B: the live log of a background process in the Terminal
sessionCommandRouter.get(
    '/:id/tasks/:pid/log',
    machinePollLimiter,
    sessionCommandController.readTaskLog
)
sessionCommandRouter.get('/:id/files', machineCommandLimiter, sessionCommandController.listFiles)
// the Editor's Search view: git grep in the machine, the same cap as the file list
sessionCommandRouter.get(
    '/:id/files/search',
    machineCommandLimiter,
    sessionCommandController.searchFiles
)
// Replace all of the Search view (FL5)
sessionCommandRouter.post(
    '/:id/files/replace',
    replaceLimiter,
    sessionCommandController.replaceInFiles
)
// the Problems panel (LS2): typecheck and lint of the project in the machine
sessionCommandRouter.post('/:id/check', checkLimiter, sessionCommandController.runCheck)
sessionCommandRouter.get('/:id/usage', sessionCommandController.getUsage)

export default sessionCommandRouter
