import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { memoryController } from './memory.controller'

// what December remembers (connections, memory tab), under /connections/memory
const memoryRouter = Router()

// a session changes at most 20 notes; this stops a client that loops
const noteLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 30,
    message: 'Too many changes. Try again in a minute.',
    prefix: 'rl:memory-note:',
})

memoryRouter.use(authMiddleware)

memoryRouter.get('/', memoryController.listMemories)
memoryRouter.put('/settings', memoryController.setMemoryEnabled)
memoryRouter.post('/', memoryController.addMemory)
memoryRouter.delete('/', memoryController.deleteAllMemories)
// December's own notes, saved by the memory tool of a terminal session. before /:id
memoryRouter.post('/notes', noteLimiter, memoryController.addNote)
memoryRouter.patch('/notes/:id', noteLimiter, memoryController.updateNote)
memoryRouter.delete('/notes/:id', noteLimiter, memoryController.deleteNote)
memoryRouter.patch('/:id', memoryController.updateMemory)
memoryRouter.delete('/:id', memoryController.deleteMemory)

export default memoryRouter
