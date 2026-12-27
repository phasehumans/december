import axios from 'axios'
import { OAuth2Client } from 'google-auth-library'

import { logger } from '../../config/logger'
import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { authCookie } from './auth.cookie'
import {
    signupSchema,
    verifySignupSchema,
    loginSchema,
    forgotPasswordRequestSchema,
    forgotPasswordVerifySchema,
    resetPasswordSchema,
    googleAuthSchema,
    githubAuthSchema,
    pollDeviceTokenSchema,
    verifyUserCodeSchema,
    getDeviceStatusSchema,
    signedInSessionParamSchema,
} from './auth.schema'
import { authService } from './auth.service'

import type { Request, Response } from 'express'

// what a person sees when a Google or GitHub sign-in fails for a reason they cannot fix.
// the cause goes to the log, not to the page
const GOOGLE_FAILED = 'Google sign-in failed. Try again.'
const GOOGLE_UNREACHABLE = "December can't reach Google. Try again."
// with no limit, a Google address that does not answer keeps the sign-in page waiting for minutes
const GOOGLE_TIMEOUT_MS = 8000
const GITHUB_FAILED = 'GitHub sign-in failed. Try again.'

const clientInfo = (req: Request) => ({
    userAgent: req.get('user-agent') || 'unknown',
    ipAddress: req.ip || req.socket.remoteAddress || 'unknown',
})

const signup = asyncHandler(async (req: Request, res: Response) => {
    const parseData = signupSchema.parse(req.body)
    const result = await authService.signup(parseData)
    return sendSuccess(res, 'otp sent to email', result)
})

const verifySignup = asyncHandler(async (req: Request, res: Response) => {
    const parseData = verifySignupSchema.parse(req.body)

    const { accessToken, isNewUser } = await authService.verifySignup({
        ...parseData,
        ...clientInfo(req),
    })
    authCookie.setAuthCookies(res, accessToken)

    // the token is only in the httpOnly cookie: page scripts can never read it
    return sendSuccess(res, 'signup successful', { isNewUser })
})

const login = asyncHandler(async (req: Request, res: Response) => {
    const parseData = loginSchema.parse(req.body)

    const { accessToken } = await authService.login({ ...parseData, ...clientInfo(req) })
    authCookie.setAuthCookies(res, accessToken)

    return sendSuccess(res, 'login successful', {})
})

const requestPasswordReset = asyncHandler(async (req: Request, res: Response) => {
    const parseData = forgotPasswordRequestSchema.parse(req.body)
    await authService.requestPasswordReset(parseData)
    // the same answer whether or not the email has an account
    return sendSuccess(res, 'if the email has an account, a reset code was sent')
})

const verifyPasswordResetCode = asyncHandler(async (req: Request, res: Response) => {
    const parseData = forgotPasswordVerifySchema.parse(req.body)
    await authService.verifyPasswordResetCode(parseData)
    return sendSuccess(res, 'code is valid')
})

const resetPassword = asyncHandler(async (req: Request, res: Response) => {
    const parseData = resetPasswordSchema.parse(req.body)
    await authService.resetPassword(parseData)
    return sendSuccess(res, 'password updated, log in with the new password')
})

const google = asyncHandler(async (req: Request, res: Response) => {
    const parseData = googleAuthSchema.parse(req.body)
    const { code, credential } = parseData

    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        throw new AppError('Google sign-in is not set up on this server.', 500)
    }

    let id_token: string | undefined = credential

    if (!id_token && code) {
        let tokenResponse
        try {
            tokenResponse = await axios.post(
                'https://oauth2.googleapis.com/token',
                {
                    code,
                    client_id: env.GOOGLE_CLIENT_ID,
                    client_secret: env.GOOGLE_CLIENT_SECRET,
                    redirect_uri: 'postmessage',
                    grant_type: 'authorization_code',
                },
                { timeout: GOOGLE_TIMEOUT_MS }
            )
            id_token = tokenResponse.data?.id_token
        } catch (error: any) {
            logger.warn(
                { cause: error?.response?.data?.error_description || error?.message },
                'google token exchange failed'
            )
            // no answer from Google at all: the code was not refused
            if (!error?.response) throw new AppError(GOOGLE_UNREACHABLE, 502)
            throw new AppError(GOOGLE_FAILED, 400)
        }
    }

    if (!id_token) throw new AppError(GOOGLE_FAILED, 400)

    const client = new OAuth2Client(env.GOOGLE_CLIENT_ID)
    let ticket
    try {
        ticket = await client.verifyIdToken({
            idToken: id_token,
            audience: env.GOOGLE_CLIENT_ID,
        })
    } catch (error: any) {
        logger.warn({ cause: error?.message }, 'google id token check failed')
        throw new AppError(GOOGLE_FAILED, 400)
    }

    const payload = ticket.getPayload()

    if (!payload) throw new AppError(GOOGLE_FAILED, 400)

    const { email, name, sub, email_verified } = payload

    if (!email || !name || !sub) throw new AppError(GOOGLE_FAILED, 400)
    if (!email_verified) throw new AppError('Your Google email is not verified.', 400)

    const userAgent = req.get('user-agent') || 'unknown'
    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown'

    const { accessToken } = await authService.google({
        email,
        name,
        sub,
        userAgent,
        ipAddress,
        referralCode: parseData.referralCode,
    })
    authCookie.setAuthCookies(res, accessToken)

    return sendSuccess(res, 'login successful', {})
})

const github = asyncHandler(async (req: Request, res: Response) => {
    const parseData = githubAuthSchema.parse(req.body)
    const { code } = parseData

    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
        throw new AppError('GitHub sign-in is not set up on this server.', 500)
    }

    let tokenResponse
    try {
        tokenResponse = await axios.post(
            'https://github.com/login/oauth/access_token',
            {
                client_id: env.GITHUB_CLIENT_ID,
                client_secret: env.GITHUB_CLIENT_SECRET,
                code,
            },
            {
                headers: {
                    Accept: 'application/json',
                },
            }
        )
    } catch (error: any) {
        logger.warn(
            { cause: error?.response?.data?.error_description || error?.message },
            'github token exchange failed'
        )
        throw new AppError(GITHUB_FAILED, 400)
    }

    if (tokenResponse.data?.error) {
        logger.warn(
            { cause: tokenResponse.data.error_description || tokenResponse.data.error },
            'github token exchange failed'
        )
        throw new AppError(GITHUB_FAILED, 400)
    }

    const { access_token } = tokenResponse.data

    if (!access_token) throw new AppError(GITHUB_FAILED, 400)

    let userResponse
    try {
        userResponse = await axios.get('https://api.github.com/user', {
            headers: {
                Authorization: `Bearer ${access_token}`,
            },
        })
    } catch (error: any) {
        throw new AppError(GITHUB_FAILED, 400)
    }

    let emailsResponse
    try {
        emailsResponse = await axios.get('https://api.github.com/user/emails', {
            headers: {
                Authorization: `Bearer ${access_token}`,
            },
        })
    } catch (error: any) {
        throw new AppError(GITHUB_FAILED, 400)
    }

    if (!Array.isArray(emailsResponse.data)) {
        throw new AppError(GITHUB_FAILED, 400)
    }

    const primaryEmailObj = emailsResponse.data.find((e: any) => e.primary)
    if (!primaryEmailObj) {
        throw new AppError('Your GitHub account has no primary email.', 400)
    }

    if (!primaryEmailObj.verified) {
        throw new AppError('Verify your primary email on GitHub first.', 400)
    }

    const email = primaryEmailObj.email
    const username = userResponse.data.login
    const name = userResponse.data.name || username
    const sub = String(userResponse.data.id)

    const userAgent = req.get('user-agent') || 'unknown'
    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown'

    const { accessToken, isNewUser } = await authService.github({
        email,
        name,
        sub,
        username,
        userAgent,
        ipAddress,
        referralCode: parseData.referralCode,
    })
    authCookie.setAuthCookies(res, accessToken)

    return sendSuccess(res, 'login successful', { isNewUser })
})

const refreshSession = asyncHandler(async (req: Request, res: Response) => {
    try {
        // the CLI sends its token in the body and gets the new one back the same way. the web
        // sends only its cookie, and the new token goes only into the cookie
        const bodyToken = req.body?.refreshToken || req.body?.token
        const token = bodyToken || req.cookies?.accessToken || req.cookies?.refreshToken
        const { accessToken } = await authService.refreshSession({
            refreshToken: token,
        })

        authCookie.setAccessTokenCookie(res, accessToken)

        return sendSuccess(
            res,
            'session refreshed successfully',
            bodyToken ? { accessToken, token: accessToken } : {}
        )
    } catch (error) {
        if (
            error instanceof AppError &&
            (error.message === 'session revoked' ||
                error.message === 'session expired' ||
                error.message === 'account no longer exists' ||
                error.message === 'account has been deleted' ||
                error.message === 'invalid refresh token' ||
                error.message === 'token reuse detected' ||
                error.message === 'invalid or expired token' ||
                error.message === 'session not found')
        ) {
            authCookie.clearAuthCookies(res)
        }

        if (error instanceof AppError) {
            throw error
        }

        throw new AppError('failed to refresh session', 401)
    }
})

const signout = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId
    const sessionId = req.user?.sessionId

    if (!userId || !sessionId) {
        throw new AppError('unauthorized', 401)
    }

    await authService.signout({ userId, sessionId })
    authCookie.clearAuthCookies(res)

    return sendSuccess(res, 'signed out successfully')
})

const signoutAll = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    await authService.signoutAll({ userId })
    authCookie.clearAuthCookies(res)

    return sendSuccess(res, 'signed out from all devices successfully')
})

const listSignedInSessions = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId
    const sessionId = req.user?.sessionId

    if (!userId || !sessionId) {
        throw new AppError('unauthorized', 401)
    }

    const result = await authService.listSignedInSessions({
        userId,
        currentSessionId: sessionId,
    })

    return sendSuccess(res, 'signed-in sessions fetched', result)
})

const revokeSignedInSession = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId
    const sessionId = req.user?.sessionId

    if (!userId || !sessionId) {
        throw new AppError('unauthorized', 401)
    }

    const { id } = signedInSessionParamSchema.parse(req.params)
    const result = await authService.revokeSignedInSession({
        userId,
        currentSessionId: sessionId,
        sessionId: id,
    })

    // signing out this device works like sign out
    if (result.isCurrent) {
        authCookie.clearAuthCookies(res)
    }

    return sendSuccess(res, 'session signed out', result)
})

const deleteAccount = asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user?.userId

    if (!userId) {
        throw new AppError('unauthorized', 401)
    }

    await authService.deleteAccount({ userId })
    authCookie.clearAuthCookies(res)

    return sendSuccess(res, 'account deleted successfully')
})

const generateDeviceCode = asyncHandler(async (req: Request, res: Response) => {
    const result = await authService.generateDeviceCode()

    return sendSuccess(res, 'Device code generated', result)
})

const pollDeviceToken = asyncHandler(async (req: Request, res: Response) => {
    const parseData = pollDeviceTokenSchema.parse(req.body)

    const rawUserAgent = req.get('user-agent')
    const userAgent = rawUserAgent
        ? rawUserAgent.toLowerCase().includes('cli')
            ? rawUserAgent
            : `device-cli (${rawUserAgent})`
        : 'device-cli'
    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown'

    const result = await authService.pollDeviceToken({ ...parseData, userAgent, ipAddress })

    return sendSuccess(res, 'Token retrieved successfully', result)
})

const verifyUserCode = asyncHandler(async (req: Request, res: Response) => {
    const parseData = verifyUserCodeSchema.parse(req.body)
    const userId = req.user?.userId

    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const result = await authService.verifyUserCode({ ...parseData, userId })

    return sendSuccess(res, 'device successfully authorized', result)
})

const getDeviceStatus = asyncHandler(async (req: Request, res: Response) => {
    const parseData = getDeviceStatusSchema.parse(req.query)
    const userId = req.user?.userId

    if (!userId) {
        throw new AppError('Unauthorized', 401)
    }

    const result = await authService.getDeviceStatus({ userId, userCode: parseData.code })

    return sendSuccess(res, 'device status retrieved', result)
})

export const authController = {
    signup,
    verifySignup,
    login,
    requestPasswordReset,
    verifyPasswordResetCode,
    resetPassword,
    google,
    github,
    refreshSession,
    signout,
    signoutAll,
    listSignedInSessions,
    revokeSignedInSession,
    deleteAccount,
    generateDeviceCode,
    pollDeviceToken,
    verifyUserCode,
    getDeviceStatus,
}
