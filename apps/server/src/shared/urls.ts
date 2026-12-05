import { env } from '../env'

const stripSlash = (url: string) => url.replace(/\/+$/, '')

/** A page of the web app: APP_URL plus the path, like appUrl('/settings/billing'). */
export const appUrl = (path = '') => `${stripSlash(env.APP_URL)}${path}`

/** The page where a user adds December credits. */
export const billingUrl = () => appUrl('/settings/billing')

/**
 * The origins the api and the socket answer: the landing page (WEB_URL, with and without www)
 * and the web app (APP_URL), all from the env. Outside production, any localhost origin is
 * allowed too (see isLocalOrigin).
 */
export const allowedOrigins = (data: { webUrl?: string; appUrl?: string } = {}): string[] => {
    const { webUrl = env.WEB_URL, appUrl: appBase = env.APP_URL } = data
    const origins = new Set<string>()
    for (const raw of [webUrl, appBase]) {
        const url = new URL(raw)
        origins.add(url.origin)
        if (url.hostname.startsWith('www.')) {
            origins.add(`${url.protocol}//${url.host.slice(4)}`)
        } else if (url.hostname.split('.').length === 2) {
            origins.add(`${url.protocol}//www.${url.host}`)
        }
    }
    return [...origins]
}

export const isLocalOrigin = (origin: string): boolean => {
    try {
        const { hostname } = new URL(origin)
        return hostname === 'localhost' || hostname === '127.0.0.1'
    } catch {
        // Intentionally swallowed: an origin that is not a url is never local
        return false
    }
}

/** The site's own domain: the host of WEB_URL without www, like trydecember.com. */
export const siteDomain = (webUrl: string = env.WEB_URL): string =>
    new URL(webUrl).hostname.replace(/^www\./, '')

/** A host of the site itself: the site's domain or any subdomain of it. */
export const isSiteHost = (hostname: string, webUrl: string = env.WEB_URL): boolean => {
    const domain = siteDomain(webUrl)
    return hostname === domain || hostname.endsWith(`.${domain}`)
}
