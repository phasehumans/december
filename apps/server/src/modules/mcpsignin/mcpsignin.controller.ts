import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { signInCallbackQuerySchema, signInPluginSchema } from './mcpsignin.schema'
import { mcpSignInService } from './mcpsignin.service'

import type { Request, Response } from 'express'

const PLUGINS_PATH = '/settings/connections/plugins'
const webUrl = (path: string) => `${env.APP_URL.replace(/\/+$/, '')}${path}`

const requireUser = (req: Request): string => {
    const userId = req.user?.userId
    if (!userId) throw new AppError('unauthorized', 401)
    return userId
}

const startSignIn = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUser(req)
    const { name: plugin } = signInPluginSchema.parse(req.params)
    return sendSuccess(
        res,
        'sign-in started',
        await mcpSignInService.startSignIn({ userId, plugin })
    )
})

// GET /callback?code&state: the sign-in page of the tool sends the browser back here
const signInCallback = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user?.userId) {
        const params = new URLSearchParams({ redirect: PLUGINS_PATH })
        return res.redirect(webUrl(`/login?${params.toString()}`))
    }
    // a query of another shape is a sign-in that did not work, never an error page
    const query = signInCallbackQuerySchema.safeParse(req.query)
    const { state = '', code = null, iss } = query.success ? query.data : {}
    const { plugin, isDone } = await mcpSignInService.finishSignIn({
        userId: req.user.userId,
        state,
        code,
        issuer: iss,
    })
    const page = plugin ? `${PLUGINS_PATH}/${encodeURIComponent(plugin)}` : PLUGINS_PATH
    return res.redirect(webUrl(isDone ? page : `${page}?signin=error`))
})

const signOut = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUser(req)
    const { name: plugin } = signInPluginSchema.parse(req.params)
    return sendSuccess(res, 'signed out', await mcpSignInService.signOut({ userId, plugin }))
})

export const mcpSignInController = {
    startSignIn,
    signInCallback,
    signOut,
}
