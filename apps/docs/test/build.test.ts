import { execSync } from 'child_process'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { Glob } from 'bun'
import { beforeAll, describe, expect, it } from 'bun:test'

describe('apps/docs static build verification', () => {
    const distDir = join(__dirname, '../dist')

    beforeAll(() => {
        if (!existsSync(distDir) || !existsSync(join(distDir, 'index.html'))) {
            execSync('bun run build', { cwd: join(__dirname, '..'), stdio: 'pipe' })
        }
    })

    it('generates dist directory with required HTML pages', () => {
        const requiredPages = [
            'index.html',
            'docs/index.html',
            'docs/quickstart/index.html',
            'docs/cli/index.html',
            'docs/architecture/index.html',
            'docs/agent-loop/index.html',
            'docs/checkpoints/index.html',
            'docs/computer/index.html',
            'docs/slash-commands/index.html',
            'docs/prompting/index.html',
            'docs/integrations/index.html',
            'docs/security/index.html',
            'privacy/index.html',
            'terms/index.html',
        ]

        for (const page of requiredPages) {
            const fullPath = join(distDir, page)
            expect(existsSync(fullPath)).toBe(true)
        }
    })

    it('landing page contains canonical domain, CLI install command, and app.trydecember.com links', () => {
        const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf-8')

        // Canonical link
        expect(indexHtml).toContain('https://trydecember.com')

        // CLI install command
        expect(indexHtml).toContain('npm install -g @trydecember/cli')

        // Links to app.trydecember.com: the sign up buttons (the navbar has no sign in)
        expect(indexHtml).toContain('https://app.trydecember.com')
        expect(indexHtml).toContain('https://app.trydecember.com/signup')

        // signed in, the home page goes to the app (22 Dec 2026). The old redirect (#626) sent a
        // stale december_logged_in cookie to /signup: ?from=site lets the app send it back here
        expect(indexHtml).toContain('december_logged_in=1')
        expect(indexHtml).toContain('/?from=site')
    })

    it('docs overview page contains documentation layout and links to subsections', () => {
        const docsHtml = readFileSync(join(distDir, 'docs/index.html'), 'utf-8')

        expect(docsHtml).toContain('December docs')
        // the two ways to start: the terminal, with the command, and December Cloud
        expect(docsHtml).toContain('npm install -g @trydecember/cli')
        expect(docsHtml).toMatch(/href="[^"]*\/signup"[^>]*>Open December Cloud</)
        expect(docsHtml).toContain('/docs/quickstart')
        expect(docsHtml).toContain('/docs/cli')
    })

    it('guards each email address on a page against the email hiding of Cloudflare', () => {
        // Cloudflare changes an address to "[email protected]". Its script puts the address back on
        // the first page only, not after a move between pages
        const pages = [...new Glob('**/*.html').scanSync(distDir)]
        expect(pages.length).toBeGreaterThan(20)
        const open = pages.flatMap((path) => {
            const text = readFileSync(join(distDir, path), 'utf-8')
                .replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '')
                .replace(/<(script|style|head)[\s\S]*?<\/\1>/g, '')
            const found = text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []
            return found.map((address) => `${path}: ${address}`)
        })
        expect(open).toEqual([])
    })

    it('generates robots.txt, sitemap.xml, and favicon static assets', () => {
        expect(existsSync(join(distDir, 'robots.txt'))).toBe(true)
        expect(existsSync(join(distDir, 'sitemap.xml'))).toBe(true)
        expect(existsSync(join(distDir, 'favicon.ico'))).toBe(true)
        expect(existsSync(join(distDir, 'favicon.svg'))).toBe(true)
        // the Home Screen icon of iPhone: 180 px, the same picture as the app's
        expect(existsSync(join(distDir, 'apple-touch-icon.png'))).toBe(true)

        const robotsTxt = readFileSync(join(distDir, 'robots.txt'), 'utf-8')
        expect(robotsTxt).toContain('Sitemap: https://trydecember.com/sitemap.xml')

        const sitemapXml = readFileSync(join(distDir, 'sitemap.xml'), 'utf-8')
        expect(sitemapXml).toContain('https://trydecember.com/')
        expect(sitemapXml).toContain('https://trydecember.com/docs')
        expect(sitemapXml).toContain('https://trydecember.com/privacy')
        expect(sitemapXml).toContain('https://trydecember.com/terms')
    })

    it('generates an rss feed of every blog post, newest first', () => {
        const rssXml = readFileSync(join(distDir, 'rss.xml'), 'utf-8')
        expect(rssXml).toContain('<rss version="2.0"')
        expect(rssXml).toContain('<atom:link href="https://trydecember.com/rss.xml" rel="self"')
        const postCount = readdirSync(join(import.meta.dir, '../src/pages/blog')).filter((file) =>
            file.endsWith('.mdx')
        ).length
        expect(rssXml.match(/<item>/g)?.length).toBe(postCount)
        expect(rssXml).toContain('<link>https://trydecember.com/blog/sent-folder/</link>')
        // the guid keeps the address without "/": a new guid makes feed readers send the post again
        expect(rssXml).toContain(
            '<guid isPermaLink="true">https://trydecember.com/blog/sent-folder</guid>'
        )
        // Newest first: the May post comes after the November post
        expect(rssXml.indexOf('/blog/sent-folder/</link>')).toBeLessThan(
            rssXml.indexOf('/blog/context-rot/</link>')
        )
        expect(rssXml).not.toContain('Invalid Date')

        // Pages point feed readers at it, and /me links to it beside the blog heading
        const meHtml = readFileSync(join(distDir, 'me/index.html'), 'utf-8')
        expect(meHtml).toContain('type="application/rss+xml"')
        expect(meHtml).toContain('href="/rss.xml"')
    })
})
