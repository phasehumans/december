import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'

import { platformController } from './platform.controller'

const platformRouter = Router()

// protected routes
platformRouter.use(authMiddleware)

// the repository lists. The old /sessions/:sessionId/github/{repository,sync,unlink} routes
// are gone (S2): no client called them, and sync wrote a GitHub token into the computer
platformRouter.get('/github/repos', platformController.getUserGithubRepos)
platformRouter.get('/gitlab/repos', platformController.getUserGitlabRepos)

export default platformRouter
