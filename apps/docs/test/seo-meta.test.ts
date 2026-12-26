import { execSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

import { beforeAll, describe, expect, it } from 'bun:test'

import { version } from '../src/lib/version'

describe('apps/docs built HTML SEO & metadata verification', () => {
    const distDir = join(__dirname, '../dist')

    beforeAll(() => {
        if (!existsSync(distDir) || !existsSync(join(distDir, 'index.html'))) {
            execSync('bun run build', { cwd: join(__dirname, '..'), stdio: 'pipe' })
        }
    })

    const allPages = [
        'index.html',
        'privacy/index.html',
        'terms/index.html',
        'docs/index.html',
        'docs/quickstart/index.html',
        'docs/architecture/index.html',
        'docs/agent-loop/index.html',
        'docs/checkpoints/index.html',
        'docs/computer/index.html',
        'docs/cli/index.html',
        'docs/slash-commands/index.html',
        'docs/prompting/index.html',
        'docs/integrations/index.html',
        'docs/security/index.html',
    ]

    // Blog posts look like /me: no site header, so they skip the header check
    const blogPages = [
        'blog/context-rot/index.html',
        'blog/agent-memory/index.html',
        'blog/belief/index.html',
        'blog/copy-what-you-like/index.html',
        'blog/write-like-you-say-it/index.html',
        'blog/more-powerful/index.html',
        'blog/sent-folder/index.html',
        'blog/why-i-suck-at-communication/index.html',
        'blog/self-improving-agents/index.html',
    ]

    it('gives every built page its own canonical address', () => {
        const found: string[] = []
        const walk = (dir: string, rel: string) => {
            for (const name of readdirSync(dir)) {
                const full = join(dir, name)
                if (statSync(full).isDirectory()) walk(full, `${rel}/${name}`)
                else if (name === 'index.html') found.push(rel)
            }
        }
        walk(distDir, '')

        let checked = 0
        for (const rel of found) {
            const html = readFileSync(join(distDir, rel, 'index.html'), 'utf-8')
            // a redirect page has no content of its own
            if (html.includes('http-equiv="refresh"')) continue
            const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)
            expect(canonical, `no canonical address on ${rel || '/'}`).not.toBeNull()
            // the address ends in "/": the host redirects the address without it (13 Dec 2026)
            expect(canonical![1]).toBe(`https://trydecember.com${rel}/`)
            checked++
        }
        expect(checked).toBeGreaterThan(30)
    })

    for (const page of [...allPages, ...blogPages]) {
        describe(`page: ${page}`, () => {
            const getHtml = (): string => {
                const fullPath = join(distDir, page)
                return readFileSync(fullPath, 'utf-8')
            }

            it('contains standard HTML5 document structure and charset', () => {
                const html = getHtml()
                expect(html.toLowerCase()).toContain('<!doctype html>')
                expect(html).toContain('<html lang="en">')
                expect(html).toContain('<meta charset="UTF-8">')
                expect(html).toContain('name="viewport"')
            })

            it('contains title and meta description with December branding (blog posts: the author)', () => {
                const html = getHtml()

                expect(html).toContain('<title>')
                if (page.startsWith('blog/')) {
                    expect(html).toMatch(/<title>.* \| chetan sonawane<\/title>/)
                } else {
                    expect(html).toMatch(/<title>.*December.*<\/title>/)
                }

                expect(html).toContain('<meta name="description" content="')
                const descMatch = html.match(/<meta name="description" content="([^"]+)"/)
                expect(descMatch).not.toBeNull()
                expect(descMatch![1].trim().length).toBeGreaterThan(15)
            })

            it('contains valid canonical URL under https://trydecember.com', () => {
                const html = getHtml()

                const canonicalMatch = html.match(/<link rel="canonical" href="([^"]+)"/)
                expect(canonicalMatch).not.toBeNull()
                // each page names its own address. Until 11 Dec 2026 every docs page named the
                // home page, so a search engine could drop it as a copy of the home page
                // the address ends in "/": the host redirects the address without it (13 Dec 2026)
                const ownPath =
                    page === 'index.html' ? '/' : `/${page.replace(/\/index\.html$/, '')}/`
                expect(canonicalMatch![1]).toBe(`https://trydecember.com${ownPath}`)
                expect(html).toContain(`<meta property="og:url" content="${canonicalMatch![1]}">`)
            })

            it('contains complete Open Graph and Twitter Card tags', () => {
                const html = getHtml()

                const type = page.startsWith('blog/') ? 'article' : 'website'
                expect(html).toContain(`<meta property="og:type" content="${type}">`)
                expect(html).toContain('<meta property="og:url"')
                expect(html).toContain('<meta property="og:title"')
                expect(html).toContain('<meta property="og:description"')
                expect(html).toContain(
                    '<meta property="og:image" content="https://trydecember.com/og.png">'
                )

                // X reads these tags by "name", not by "property"
                expect(html).toContain('<meta name="twitter:card" content="summary_large_image">')
                expect(html).toContain('<meta name="twitter:url"')
                expect(html).toContain('<meta name="twitter:title"')
                expect(html).toContain('<meta name="twitter:description"')
                expect(html).toContain(
                    '<meta name="twitter:image" content="https://trydecember.com/og.png">'
                )
            })

            it('includes favicon links and loads the Geist fonts from our own site', () => {
                const html = getHtml()

                expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"')
                expect(html).toContain('rel="alternate icon" href="/favicon.ico"')
                expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"')
                // no Google Fonts: its stylesheet held up the first paint (13 Dec 2026)
                expect(html).not.toContain('fonts.googleapis.com')
                expect(html).not.toContain('fonts.gstatic.com')
                expect(html).toContain(
                    '<link rel="preload" href="/fonts/Geist-latin.woff2" as="font" type="font/woff2" crossorigin>'
                )
                expect(html).toContain(
                    '<link rel="preload" href="/fonts/GeistMono-latin.woff2" as="font" type="font/woff2" crossorigin>'
                )
            })

            it('renders persistent site header with brand name and version', () => {
                if (blogPages.includes(page)) return
                const html = getHtml()

                expect(html).toContain('December')
                expect(html).toContain(version)
                expect(html).toContain('changelog')
                expect(html).toContain('docs')
                expect(html).not.toContain('[login]')
            })
        })
    }

    it('keeps the text under the search result short', () => {
        const html = readFileSync(join(distDir, 'index.html'), 'utf-8')
        const description = html.match(/<meta name="description" content="([^"]+)"/)![1]
        expect(description.length).toBeLessThanOrEqual(155)
    })

    it('marks every blog post as an article with an author and a date', () => {
        for (const page of blogPages) {
            const html = readFileSync(join(distDir, page), 'utf-8')
            const json = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]
            const post = JSON.parse(json)['@graph'].find(
                (node: Record<string, unknown>) => node['@type'] === 'BlogPosting'
            )
            expect(post.datePublished).toMatch(/^\d{4}-\d{2}-\d{2}$/)
            expect(post.author['@id']).toBe('https://trydecember.com/me/#person')
        }
    })

    it('serves every docs page as plain Markdown, and all of them in llms-full.txt', () => {
        const full = readFileSync(join(distDir, 'llms-full.txt'), 'utf-8')
        const index = readFileSync(join(distDir, 'llms.txt'), 'utf-8')
        const sources = readdirSync(join(__dirname, '../src/pages/docs')).filter((name) =>
            name.endsWith('.mdx')
        )
        for (const name of sources) {
            const file = name.replace(/\.mdx$/, '.md')
            const markdown = readFileSync(join(distDir, 'docs', file), 'utf-8')
            expect(markdown).toMatch(/^# .+\n\n> .+\n/)
            // no JSX is left outside the code blocks and the inline code
            const text = markdown.replace(/^ *```[\s\S]*?^ *```/gm, '').replace(/`[^`\n]*`/g, '')
            expect(text, file).not.toMatch(/<\/?[a-z]+[ >]|^import |\{[a-zA-Z]/m)
            expect(full).toContain(markdown.split('\n')[0])
            expect(index).toContain(`https://trydecember.com/docs/${file}`)
        }
    })

    // every page names /og.png as its share image (the Open Graph test above)
    it('serves the share image as a 1200 x 630 PNG', () => {
        const image = readFileSync(join(distDir, 'og.png'))

        // PNG signature, then the IHDR chunk: the width and the height as 4-byte numbers
        expect(image.subarray(1, 4).toString('latin1')).toBe('PNG')
        expect(image.readUInt32BE(16)).toBe(1200)
        expect(image.readUInt32BE(20)).toBe(630)
    })
})
