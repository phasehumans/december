import { Router } from 'express'

import { env } from '../../env'
import { authMiddleware } from '../../middleware/auth.middleware'
import { createRateLimiter } from '../../middleware/rate-limiter'
import pullRequestRouter from '../pullrequest/pullrequest.routes'

import { sessionController } from './session.controller'

// each smart search may call a model and charge credits; cap it per user
const smartSearchLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_SMART_SEARCH,
    message: 'Too many searches. Try again in a minute.',
    prefix: 'rl:smart-search:',
})

// each stop sends an interrupt and can queue a sandbox pause; cap it per user
const stopLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_SESSION_STOP,
    message: 'Too many stops. Try again in a minute.',
    prefix: 'rl:session-stop:',
})

// each resume wakes a paused computer; the same cap as a stop
const resumeLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_SESSION_STOP,
    message: 'Too many resumes. Try again in a minute.',
    prefix: 'rl:session-resume:',
})

// each one asks the git host to open a pull request; cap it per user
const createPullRequestLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: env.RATE_LIMIT_PULL_REQUEST,
    message: 'Too many pull requests. Try again in a minute.',
    prefix: 'rl:session-pull-request:',
})

// each save writes a file into the session machine; cap it per user
const saveFileLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    limit: 60,
    message: 'Too many saves. Try again in a minute.',
    prefix: 'rl:session-save-file:',
})

const sessionRouter = Router()

sessionRouter.use(authMiddleware)

sessionRouter.get('/', sessionController.getSessions)
sessionRouter.post('/', sessionController.createSession)
sessionRouter.delete('/', sessionController.deleteAllSessions)
// before '/:id', so "smart-search", "counts" and "pull-requests" are not read as a session id
sessionRouter.get('/smart-search', smartSearchLimiter, sessionController.smartSearchSessions)
sessionRouter.get('/counts', sessionController.getSessionCounts)
sessionRouter.get('/facets', sessionController.getSessionFacets)
sessionRouter.get('/pull-requests', sessionController.getPullRequests)
sessionRouter.get('/sandboxes', sessionController.getRunningSandboxes)
// before '/:id/stop', so "sandboxes" is not read as a session id
sessionRouter.post('/sandboxes/stop', stopLimiter, sessionController.stopRunningSandboxes)
sessionRouter.post('/archive-merged', sessionController.archiveMergedSessions)
sessionRouter.post('/unarchive', sessionController.unarchiveSessions)
sessionRouter.get('/:id', sessionController.getSessionById)
sessionRouter.get('/:id/messages', sessionController.getSessionMessages)
sessionRouter.patch('/:id/rename', sessionController.renameSession)
sessionRouter.patch('/:id/archive', sessionController.archiveSession)
sessionRouter.patch('/:id/unarchive', sessionController.unarchiveSession)
sessionRouter.patch('/:id/pin', sessionController.pinSession)
sessionRouter.patch('/:id/unpin', sessionController.unpinSession)
sessionRouter.patch('/:id/switches', sessionController.saveSessionSwitches)
sessionRouter.put('/:id/tags', sessionController.updateSessionTags)
sessionRouter.delete('/:id', sessionController.deleteSession)
sessionRouter.get('/:id/diff', sessionController.getSessionDiff)
sessionRouter.get('/:id/file', sessionController.getSessionFileContent)
sessionRouter.put('/:id/file', saveFileLimiter, sessionController.saveSessionFile)
// the Editor's Explorer: delete and rename one file, the same cap as a save
sessionRouter.delete('/:id/file', saveFileLimiter, sessionController.deleteSessionFile)
sessionRouter.post('/:id/file/rename', saveFileLimiter, sessionController.renameSessionFile)
// the Editor's Format document (LS4): formats the text, does not write the file
sessionRouter.post('/:id/file/format', saveFileLimiter, sessionController.formatSessionFile)
// the Explorer's New folder and Delete on a folder (FL3), the same cap as a save
sessionRouter.post('/:id/folder', saveFileLimiter, sessionController.createSessionFolder)
sessionRouter.delete('/:id/folder', saveFileLimiter, sessionController.deleteSessionFolder)
sessionRouter.get('/:id/pull-requests', sessionController.getSessionPullRequests)
sessionRouter.post(
    '/:id/pull-request',
    createPullRequestLimiter,
    sessionController.createSessionPullRequest
)
// the pull request tab (GitHub): detail, timeline, files, commits, checks and review
// writes. after the create route above, so POST /:id/pull-request still opens one
sessionRouter.use('/:id/pull-request', pullRequestRouter)
// Start without repo, and Retry push (the service lets one push through each 30 s)
sessionRouter.delete('/:id/repo', sessionController.clearSessionRepo)
sessionRouter.post('/:id/push', sessionController.pushSessionWork)
sessionRouter.get('/:id/preview-port', sessionController.getSessionPreviewPort)
sessionRouter.post('/:id/preview-activity', sessionController.recordPreviewActivity)
sessionRouter.post('/:id/stop', stopLimiter, sessionController.stopSession)
sessionRouter.post('/:id/resume', resumeLimiter, sessionController.resumeSession)
sessionRouter.get('/:id/desktop-viewport', sessionController.getSessionDesktopViewport)
sessionRouter.get('/:id/browser-steps', sessionController.getBrowserSteps)
sessionRouter.get('/:id/browser-steps/:stepId', sessionController.getBrowserStepShot)
sessionRouter.post('/:id/question-answer', sessionController.submitQuestionAnswer)
sessionRouter.get('/:id/pending-question', sessionController.getPendingQuestion)
sessionRouter.post('/:id/disconnect', sessionController.disconnectSession)
sessionRouter.post('/:id/search/stream', sessionController.streamSearchResponse)
sessionRouter.all('/:id/preview/:port', sessionController.proxyPreview)
sessionRouter.all('/:id/preview', sessionController.proxyPreview)

export default sessionRouter
