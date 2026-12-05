import { env } from '../../env'
import { isSiteHost, siteDomain } from '../../shared/urls'

import { sessionTtlMs } from './auth.utils'

import type { Response } from 'express'

const isProduction = env.NODE_ENV === 'production'

const getCookieDomain = (): string | undefined => {
    if (!isProduction) return undefined
    try {
        const hostname = new URL(env.APP_URL || env.WEB_URL).hostname
        if (hostname === 'localhost' || hostname === '127.0.0.1') return undefined

        // Prevent setting domain cookies on Public Suffixes (which browsers reject)
        if (
            hostname.endsWith('.vercel.app') ||
            hostname.endsWith('.pages.dev') ||
            hostname.endsWith('.onrender.com') ||
            hostname.endsWith('.railway.app') ||
            hostname.endsWith('.up.railway.app')
        ) {
            return undefined
        }

        // the web app on a subdomain of the site (app.trydecember.com): the cookie is for the
        // whole site domain, from WEB_URL
        if (siteDomain().includes('.') && isSiteHost(hostname)) {
            return `.${siteDomain()}`
        }

        const parts = hostname.split('.')
        if (parts.length === 2) {
            return `.${parts.join('.')}`
        }

        return undefined
    } catch {
        return undefined
    }
}

const cookieDomain = getCookieDomain()

const getBaseCookieOptions = () => ({
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax' as const,
    path: '/',
    ...(cookieDomain ? { domain: cookieDomain } : {}),
})

const LOGGED_IN_COOKIE_NAME = 'december_logged_in'

const getClientVisibleCookieOptions = () => ({
    httpOnly: false,
    secure: isProduction,
    sameSite: 'lax' as const,
    path: '/',
    ...(cookieDomain ? { domain: cookieDomain } : {}),
})

// the cookies last as long as the session (ACCESS_TOKEN_EXPIRES_IN)
const SESSION_COOKIE_MAX_AGE = sessionTtlMs()

const setAuthCookies = (res: Response, accessToken: string, refreshToken?: string) => {
    const base = getBaseCookieOptions()
    res.cookie('accessToken', accessToken, {
        ...base,
        maxAge: SESSION_COOKIE_MAX_AGE,
    })

    if (refreshToken) {
        res.cookie('refreshToken', refreshToken, {
            ...base,
            maxAge: SESSION_COOKIE_MAX_AGE,
        })
    }

    res.cookie(LOGGED_IN_COOKIE_NAME, '1', {
        ...getClientVisibleCookieOptions(),
        maxAge: SESSION_COOKIE_MAX_AGE,
    })
}

const setAccessTokenCookie = (res: Response, accessToken: string) => {
    const base = getBaseCookieOptions()
    res.cookie('accessToken', accessToken, {
        ...base,
        maxAge: SESSION_COOKIE_MAX_AGE,
    })

    res.cookie(LOGGED_IN_COOKIE_NAME, '1', {
        ...getClientVisibleCookieOptions(),
        maxAge: SESSION_COOKIE_MAX_AGE,
    })
}

const setRefreshTokenCookie = (res: Response, refreshToken: string) => {
    const base = getBaseCookieOptions()
    res.cookie('refreshToken', refreshToken, {
        ...base,
        maxAge: SESSION_COOKIE_MAX_AGE,
    })
}

const clearAuthCookies = (res: Response) => {
    const base = getBaseCookieOptions()
    const clientBase = getClientVisibleCookieOptions()
    res.clearCookie('accessToken', base)
    res.clearCookie('refreshToken', base)
    res.clearCookie(LOGGED_IN_COOKIE_NAME, clientBase)
}

export const authCookie = {
    setAuthCookies,
    setAccessTokenCookie,
    setRefreshTokenCookie,
    clearAuthCookies,
}
