import cookieParser from 'cookie-parser'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'

import { httpLogger } from './config/logger'
import { env } from './env'
import { parseAuthToken } from './middleware/auth.middleware'
import { errorHandler } from './middleware/error.middleware'
import { cliRateLimiter, globalRateLimiter, runtimeRateLimiter } from './middleware/rate-limiter'
import adminRouter from './modules/admin/admin.routes'
import announcementRouter from './modules/announcement/announcement.routes'
import artifactRouter from './modules/artifact/artifact.routes'
import attachmentRouter from './modules/attachment/attachment.routes'
import authRouter from './modules/auth/auth.routes'
import billingRouter from './modules/billing/billing.routes'
import browserProfileRouter from './modules/browserprofile/browserprofile.routes'
import byokRouter from './modules/byok/byok.routes'
import cliRouter from './modules/cli/cli.routes'
import connectionRouter from './modules/connection/connection.routes'
import githubAppRouter from './modules/githubapp/githubapp.routes'
import integrationsRouter from './modules/integration/integration.routes'
import machineRouter, { machineWarmRouter } from './modules/machine/machine.routes'
import mcpSignInRouter from './modules/mcpsignin/mcpsignin.routes'
import memoryRouter from './modules/memory/memory.routes'
import notificationRouter from './modules/notification/notification.routes'
import platformRouter from './modules/platform/platform.routes'
import pluginRouter from './modules/plugin/plugin.routes'
import repositorySetupRouter from './modules/repositorysetup/repositorysetup.routes'
import runtimeRouter from './modules/runtime/runtime.routes'
import screenRouter from './modules/screen/screen.routes'
import screenFilesRouter from './modules/screenfiles/screenfiles.routes'
import screenToolsRouter from './modules/screentools/screentools.routes'
import secretsRouter from './modules/secrets/secrets.routes'
import sessionRouter from './modules/session/session.routes'
import sessionCommandRouter from './modules/sessioncommand/sessioncommand.routes'
import settingRouter from './modules/setting/setting.routes'
import teamRouter from './modules/team/team.routes'
import usageRouter from './modules/usage/usage.routes'
import waitlistRouter from './modules/waitlist/waitlist.routes'
import { countServerErrors } from './shared/error-counter'
import { allowedOrigins, isLocalOrigin } from './shared/urls'

const app = express()

app.use(helmet())
// one proxy in front: nginx on the same host adds the client's address last. with `true`,
// anyone could send their own X-Forwarded-For and pick the IP that rate limits see
app.set('trust proxy', 1)
app.use(httpLogger)
app.use(countServerErrors)

app.use(
    express.json({
        limit: '25mb',
        verify: (req: any, _res, buf) => {
            req.rawBody = buf
        },
    })
)
app.use(cookieParser())
app.use(express.urlencoded({ extended: true, limit: '25mb' }))
const corsOrigins = allowedOrigins()

app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin || (env.NODE_ENV !== 'production' && origin === 'null')) {
                return callback(null, true)
            }
            if (
                corsOrigins.includes(origin) ||
                (env.NODE_ENV !== 'production' && isLocalOrigin(origin))
            ) {
                return callback(null, true)
            }
            return callback(null, false)
        },
        credentials: true,
        // the web reads the file name of a receipt or an export from this header
        exposedHeaders: ['Content-Disposition'],
    })
)

// public health check for docker, nginx and uptime monitors. it says only "ok": versions,
// uptime and counts are on the admin system tab, never in public
const healthCheckHandler = (_req: express.Request, res: express.Response) => {
    res.set('Cache-Control', 'no-store')
    res.status(200).json({ status: 'ok' })
}

// the only health route: docker, the deploy script and the Better Stack monitor use it
app.get('/health', healthCheckHandler)

// Pre-parse token context for user-aware rate limiting and auth routing
app.use(parseAuthToken)

// Mount auth router before global rate limiter so auth endpoints (signup, login, otp, etc.)
// are governed exclusively by their dedicated strict rate limiters (authRateLimiter, refreshRateLimiter)
// and are not blocked by generic API traffic quota exhaustion.
app.use('/api/v1/auth', authRouter)

// Apply global baseline rate limiter to all other API endpoints
app.use('/api', globalRateLimiter)

app.use('/api/v1/setting', settingRouter)

app.use('/api/v1/runtime', runtimeRateLimiter, runtimeRouter)
app.use('/api/v1/usage', usageRouter)
app.use('/api/v1/integrations', integrationsRouter)
app.use('/api/v1/notification', notificationRouter)
app.use('/api/v1/waitlist', waitlistRouter)
app.use('/api/v1/announcements', announcementRouter)
app.use('/api/v1/billing', billingRouter)
app.use('/api/v1/platform', platformRouter)
app.use('/api/v1/cli', cliRateLimiter, cliRouter)
// files sent with a prompt (#634): POST /session/:id/attachments
app.use('/api/v1/session', attachmentRouter)
app.use('/api/v1/sessions', attachmentRouter)
// screenshots and files the agent shared: GET/DELETE /session/:id/artifacts
app.use('/api/v1/session', artifactRouter)
app.use('/api/v1/sessions', artifactRouter)
// "Keep logins" of the Computer tab (DV2-B): GET/POST/DELETE /session/:id/browser-profile
app.use('/api/v1/session', browserProfileRouter)
app.use('/api/v1/sessions', browserProfileRouter)
// files out of the Computer tab's screen: /session/:id/screen/downloads
app.use('/api/v1/session', screenFilesRouter)
app.use('/api/v1/sessions', screenFilesRouter)
// the Computer tab's ⋯ menu: /screen/restart, /screen/clipboard, /screen/size, /screen/screenshot
app.use('/api/v1/session', screenToolsRouter)
app.use('/api/v1/sessions', screenToolsRouter)
// the Computer tab's real screen: /session/:id/screen, /screen/start, /screen/ticket
app.use('/api/v1/session', screenRouter)
app.use('/api/v1/sessions', screenRouter)
// the Computer tab starts, wakes and pauses the computer: /session/:id/machine/start, /pause
app.use('/api/v1/session', machineRouter)
app.use('/api/v1/sessions', machineRouter)
// a computer made ready while a prompt is typed: /machine/warm
app.use('/api/v1/machine', machineWarmRouter)
// the setup commands of a repository (#661)
app.use('/api/v1/repository-setup', repositorySetupRouter)
// the slash commands first: their /check and /review must not reach the /:id route
app.use('/api/v1/session', sessionCommandRouter)
app.use('/api/v1/sessions', sessionCommandRouter)
app.use('/api/v1/session', sessionRouter)
app.use('/api/v1/sessions', sessionRouter)
app.use('/api/v1/secrets', secretsRouter)
// memory (the old account rules are memories now), before the rest of connections
app.use('/api/v1/connections/memory', memoryRouter)
// plugins of the connections page, before the rest of /connections
app.use('/api/v1/connections/plugins', pluginRouter)
app.use('/api/v1/connections/sign-ins', mcpSignInRouter)
app.use('/api/v1/connections', connectionRouter)
app.use('/api/v1/byok', byokRouter)
app.use('/api/v1/githubapp', githubAppRouter)
app.use('/api/v1/team', teamRouter)
app.use('/api/v1/admin', adminRouter)

app.use(errorHandler)

export default app
