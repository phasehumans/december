import { describe, expect, it } from 'bun:test'

import { env } from '../../src/env'
import {
    allowedOrigins,
    appUrl,
    billingUrl,
    isLocalOrigin,
    isSiteHost,
    siteDomain,
} from '../../src/shared/urls'

describe('shared urls', () => {
    it('builds web app links from APP_URL', () => {
        expect(appUrl()).toBe(env.APP_URL.replace(/\/+$/, ''))
        expect(appUrl('/r/abc')).toBe(`${env.APP_URL.replace(/\/+$/, '')}/r/abc`)
        expect(billingUrl()).toBe(`${env.APP_URL.replace(/\/+$/, '')}/settings/billing`)
    })

    it('allows the landing page with and without www, and the web app', () => {
        expect(
            allowedOrigins({
                webUrl: 'https://trydecember.com',
                appUrl: 'https://app.trydecember.com/',
            }).sort()
        ).toEqual(
            [
                'https://app.trydecember.com',
                'https://trydecember.com',
                'https://www.trydecember.com',
            ].sort()
        )
        expect(
            allowedOrigins({ webUrl: 'http://localhost:2000', appUrl: 'http://localhost:3000' })
        ).toEqual(['http://localhost:2000', 'http://localhost:3000'])
    })

    it('knows local origins', () => {
        expect(isLocalOrigin('http://localhost:5173')).toBe(true)
        expect(isLocalOrigin('http://127.0.0.1:3000')).toBe(true)
        expect(isLocalOrigin('https://localhost.evil.com')).toBe(false)
        expect(isLocalOrigin('null')).toBe(false)
    })

    it('knows the site domain and its subdomains', () => {
        const webUrl = 'https://www.trydecember.com'
        expect(siteDomain(webUrl)).toBe('trydecember.com')
        expect(isSiteHost('trydecember.com', webUrl)).toBe(true)
        expect(isSiteHost('app.trydecember.com', webUrl)).toBe(true)
        expect(isSiteHost('trydecember.com.evil.com', webUrl)).toBe(false)
        expect(isSiteHost('eviltrydecember.com', webUrl)).toBe(false)
    })
})
