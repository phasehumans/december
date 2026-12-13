import { existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'

import { describe, expect, it } from 'bun:test'

// public/_headers for Cloudflare Pages. When two rules match one file, Pages joins their
// Cache-Control values, so each file must match one rule at most.
const headersFile = join(__dirname, '../public/_headers')
const distDir = join(__dirname, '../dist')

const rules = readFileSync(headersFile, 'utf-8')
    .split('\n')
    .reduce<{ path: string; cacheControl: string; cdn: string }[]>((list, line) => {
        if (line.startsWith('/')) list.push({ path: line.trim(), cacheControl: '', cdn: '' })
        const header = line.match(/^\s+Cache-Control:\s*(.+)$/)
        if (header && list.length) list[list.length - 1].cacheControl = header[1].trim()
        const cdn = line.match(/^\s+Cloudflare-CDN-Cache-Control:\s*(.+)$/)
        if (cdn && list.length) list[list.length - 1].cdn = cdn[1].trim()
        return list
    }, [])

const matches = (rule: string, url: string) =>
    rule.endsWith('*') ? url.startsWith(rule.slice(0, -1)) : url === rule
const rulesFor = (url: string) => rules.filter((rule) => matches(rule.path, url))

const pageUrls = (): string[] => {
    const urls = ['/', '/me/', '/status/', '/terms/', '/privacy/', '/refund/', '/contact/']
    for (const dir of ['docs', 'blog']) {
        urls.push(`/${dir}/`)
        for (const name of readdirSync(join(distDir, dir), { withFileTypes: true })) {
            if (name.isDirectory()) urls.push(`/${dir}/${name.name}/`)
        }
    }
    return urls
}

describe('cache headers (public/_headers)', () => {
    it('has no rule for every file', () => {
        expect(rules.map((rule) => rule.path)).not.toContain('/*')
    })

    it('lets a browser keep each page for 60 s, so a page fetched ahead opens at once on a click', () => {
        if (!existsSync(join(distDir, 'index.html'))) return
        for (const url of pageUrls()) {
            const found = rulesFor(url)
            expect(found.length, `rules for ${url}`).toBe(1)
            expect(found[0].cacheControl).toBe('public, max-age=60')
            // the Cloudflare servers keep the page and send it at once while they get a new copy
            expect(found[0].cdn).toBe('max-age=60, stale-while-revalidate=86400')
        }
    })

    it('keeps the built assets and fonts for a year, each under one rule', () => {
        for (const url of ['/_astro/app.css', '/fonts/Geist-latin.woff2']) {
            const found = rulesFor(url)
            expect(found.length, `rules for ${url}`).toBe(1)
            expect(found[0].cacheControl).toBe('public, max-age=31536000, immutable')
        }
        expect(rulesFor('/illustrations/github-avatar.webp').length).toBe(1)
    })
})
