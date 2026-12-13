import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'

import { connectionController } from './connection.controller'

// skills and remote mcp servers saved on the account (#632 section 2)
const connectionRouter = Router()

// each check connects to a server outside december: a few a minute is enough
const mcpCheckLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 10,
    message: 'Too many checks. Try again in a minute.',
    prefix: 'rl:mcp-check:',
})

connectionRouter.use(authMiddleware)

connectionRouter.get('/prompt-box', connectionController.getPromptBoxLists)
connectionRouter.get('/skills', connectionController.listSkills)
connectionRouter.put('/skills/:name', connectionController.saveSkill)
connectionRouter.patch('/skills/:name', connectionController.setSkillEnabled)
connectionRouter.delete('/skills/:name', connectionController.deleteSkill)
connectionRouter.get('/mcps', connectionController.listMcpServers)
connectionRouter.put('/mcps/:name', connectionController.saveMcpServer)
connectionRouter.patch('/mcps/:name', connectionController.updateMcpServer)
connectionRouter.post('/mcps/:name/check', mcpCheckLimiter, connectionController.checkMcpServer)
connectionRouter.delete('/mcps/:name', connectionController.deleteMcpServer)
// import setup from a repository (#637 section 6)
connectionRouter.post('/import/preview', connectionController.previewImport)
connectionRouter.post('/import', connectionController.importSetup)

export default connectionRouter
