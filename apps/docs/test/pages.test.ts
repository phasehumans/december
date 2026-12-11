import { execSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { beforeAll, describe, expect, it } from 'bun:test'

import { BUILT_IN_MARKETPLACE } from '../../../packages/shared/src/plugin-catalog'
import { PROVIDER_MENU_ITEMS } from '../../../packages/tui/src/constants/providers'
import { POPULAR_PROVIDER_IDS } from '../../web/src/features/onboarding/providerKeys'
import providerLogos from '../src/data/provider-logos.json'
import toolLogos from '../src/data/tool-logos.json'
import { byokProviders } from '../src/lib/byok-providers'
import {
    headlinesFor,
    latestHeadline,
    recentHeadlines,
    releaseCount,
    type ChangelogRelease,
} from '../src/lib/changelog'
import { formatCount, roundDownForText } from '../src/lib/count-format'
import { landingFaq } from '../src/lib/landing-faq'
import {
    landingLater,
    landingServers,
    landingTools,
    pluginCount,
    titleFromName,
    type LogoArt,
} from '../src/lib/landing-tools'
import { BUTTONDOWN_USERNAME, buttondownSubscribeUrl } from '../src/lib/newsletter'
import { version } from '../src/lib/version'

// A text as the built page has it: Astro writes these five characters as entities
const HTML_ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
}
const asPageText = (text: string) => text.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char])

describe('apps/docs page content & layout tests', () => {
    const distDir = join(__dirname, '../dist')

    beforeAll(() => {
        if (!existsSync(distDir) || !existsSync(join(distDir, 'index.html'))) {
            execSync('bun run build', { cwd: join(__dirname, '..'), stdio: 'pipe' })
        }
    })

    describe('landing page (index.html)', () => {
        const getLandingHtml = () => readFileSync(join(distDir, 'index.html'), 'utf-8')

        it('renders hero title, description, and install command', () => {
            const html = getLandingHtml()

            expect(html).toContain('december')
            expect(html).toContain('a better')
            expect(html).toContain('coding agent.')
            expect(html).toContain('npm install -g @trydecember/cli')
        })

        it('renders npm install command without bash, powershell, or dropdown switches', () => {
            const html = getLandingHtml()

            expect(html).toContain('npm install -g @trydecember/cli')
            expect(html).not.toContain('data-pm="bash"')
            expect(html).not.toContain('data-pm="powershell"')
            expect(html).not.toContain('id="pm-dropdown-toggle"')
        })

        it('includes instant authenticated redirect check for logged-in sessions', () => {
            const html = getLandingHtml()

            expect(html).toContain('december_logged_in=1')
            expect(html).toContain('window.location.replace')
        })

        it('renders full footer with legal and contact links', () => {
            const html = getLandingHtml()
            const footerHtml = html.slice(html.indexOf('<footer'))

            expect(footerHtml).toContain('built by')
            expect(footerHtml).toContain('href="/me"')
            expect(footerHtml).toContain('@chetan')
            expect(footerHtml).toMatch(/<a[^>]*href="\/me"[^>]*target="_blank"[^>]*>@chetan<\/a>/)
            expect(footerHtml).toContain('href="/privacy"')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/privacy"[^>]*target="_blank"[^>]*>privacy<\/a>/
            )
            expect(footerHtml).toContain('href="/terms"')
            expect(footerHtml).toMatch(/<a[^>]*href="\/terms"[^>]*target="_blank"[^>]*>terms<\/a>/)
            expect(footerHtml).toContain('href="/docs/changelog"')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/docs\/changelog"[^>]*target="_blank"[^>]*>changelog<\/a>/
            )
            expect(footerHtml).toContain('mailto:team@trydecember.com')
            expect(footerHtml).toContain('https://github.com/phasehumans')
            expect(footerHtml).not.toContain('https://x.com/phasehumans')
            expect(footerHtml).not.toContain('https://www.linkedin.com/in/phasehumans/')
            expect(footerHtml).not.toContain('https://github.com/phasehumans/december')
            expect(footerHtml).not.toContain('https://www.npmjs.com/package/@trydecember/cli')
            expect(footerHtml).not.toContain('https://www.youtube.com/@phasehumans')
            expect(html).not.toContain('id="faq-copy-btn"')
            expect(html).toContain('faq-toggle')
            expect(html).toContain('faq-content hidden')
            expect(html).not.toContain('or bun / pnpm')
            expect(html).not.toContain('id="back-to-top-btn"')
        })

        it('renders hero video as a click-to-load privacy-enhanced YouTube facade', () => {
            const html = getLandingHtml()

            expect(html).toContain('id="hero-media-placeholder"')
            expect(html).toContain('id="hero-video-facade"')
            expect(html).toContain('data-video-id="n1gXOdLLTz4"')
            expect(html).not.toContain('<iframe')
        })

        it('renders environments card auth links to /login and no floating cloud nudge', () => {
            const html = getLandingHtml()

            expect(html).toContain('/login')
            expect(html).toContain('Skills teach December your conventions and workflows')
            // The floating "Start December in Web" popup was removed: it covered the footer race
            expect(html).not.toContain('december-cloud-nudge')
            expect(html).not.toContain('december_cloud_nudge_dismissed')
        })

        it('renders docs and changelog in the header on all sizes and github and email icons in the single-line mobile footer', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
            const footerHtml = html.slice(html.indexOf('<footer'))

            // Header: docs, changelog and the December GitHub repo visible on mobile
            expect(headerHtml).toContain('<nav class="flex items-center')
            expect(headerHtml).toContain('href="/docs"')
            expect(headerHtml).toMatch(/<a[^>]*href="\/docs\/changelog"[^>]*>\s*changelog\s*<\/a>/)
            // The changelog is a docs page with the same navbar: it opens in the same tab
            expect(headerHtml).not.toMatch(/<a[^>]*href="\/docs\/changelog"[^>]*target="_blank"/)
            // The blog is listed on /me. The navbar has no link to it: the footer has ("built by")
            expect(headerHtml).not.toContain('href="/me"')
            expect(headerHtml).not.toContain('href="/blog"')
            expect(headerHtml).not.toContain('https://x.com/phasehumans')
            expect(headerHtml).toContain('href="https://github.com/phasehumans/december"')

            // Mobile Footer: single line with built by on left and GitHub & email icons on right
            const mobileFooterHtml = footerHtml.slice(
                footerHtml.indexOf('Mobile View'),
                footerHtml.indexOf('Desktop View')
            )
            expect(mobileFooterHtml).toContain('built by')
            expect(mobileFooterHtml).toContain('@chetan')
            expect(mobileFooterHtml).not.toContain('href="/docs"')
            expect(mobileFooterHtml).not.toContain('href="/blog"')
            expect(mobileFooterHtml.indexOf('@chetan')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="GitHub"')
            )
            expect(mobileFooterHtml.indexOf('aria-label="GitHub"')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="Email"')
            )
            expect(mobileFooterHtml).not.toContain('aria-label="X (Twitter)"')
        })

        it('renders non-sticky navbar with docs, changelog and GitHub links, no sign in, and Get Started button', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))

            expect(headerHtml).not.toContain('sticky top-0')
            expect(headerHtml).toContain('relative')
            expect(headerHtml).not.toContain('border-b')
            expect(headerHtml).toContain('href="/docs"')
            expect(headerHtml).toContain('href="/docs/changelog"')
            expect(headerHtml).toContain('href="https://github.com/phasehumans/december"')
            expect(headerHtml).toContain('aria-label="December on GitHub"')
            expect(headerHtml).not.toContain('/login')
            expect(headerHtml.toLowerCase()).not.toContain('sign in')
            expect(html).not.toContain('sticky top-14')
            expect(html).toContain('Get Started')
            expect(html).toContain('Try in Web')
            expect(html).not.toContain('Try in Cloud Sandbox')
            expect(html).not.toContain('Launch Cloud Sandbox')
            expect(html).not.toContain('or install CLI on your workstation')
            expect(html).toContain('Start building with December')
            expect(html).toContain('id="bottom-install-cli-btn"')
            expect(html).not.toContain('bottom-copy-tooltip')
            expect(html).not.toContain('Zero Source Retention')
        })

        it('does not render telemetry indicators in side gutters', () => {
            const html = getLandingHtml()

            expect(html).not.toContain('DEC ENGINE')
            expect(html).not.toContain('AUTONOMOUS RUNTIME')
            expect(html).not.toContain('SPEC: ARCH 01')
            expect(html).not.toContain('DUAL-ENGINE CORE')
            expect(html).not.toContain('METRICS: BENCHMARKS')
            expect(html).not.toContain('SWE-BENCH VERIFIED')
            expect(html).not.toContain('RUNTIMES: MULTI-HOST')
            expect(html).not.toContain('PROTOCOL: TRUST')
        })

        it('does not render the side gutter model tickers', () => {
            const html = getLandingHtml()

            expect(html).not.toContain('gutter-ticker-container')
            expect(html).not.toContain('claude-3-7-sonnet')
        })

        it('renders the benchmarks table with sample results marked', () => {
            const html = getLandingHtml()

            expect(html).toContain('Terminal-Bench 2.1')
            expect(html).toContain('SWE-bench Pro')
            expect(html).toContain('SWE-bench Multilingual')
            expect(html).toContain('SWE-bench Verified')
            expect(html).toContain('Sample results')
            expect(html).not.toContain('Global rank')
        })

        it('renders the release badge with a hand-written headline and no version number', () => {
            const html = getLandingHtml()
            const badgeHtml = html.slice(
                html.indexOf('title="View latest release changelog"'),
                html.indexOf('<h1')
            )
            const headlineHtml = asPageText(latestHeadline)

            // data/release-headlines.json has a headline, so the badge is on the page
            expect(latestHeadline.length).toBeGreaterThan(0)
            expect(badgeHtml).toContain('>New<')
            expect(badgeHtml).toContain(headlineHtml)
            expect(badgeHtml).not.toContain(version)
            expect(badgeHtml).not.toMatch(/\bv\d+\.\d+\.\d+\b/)
        })

        it('names 40+ providers in the models strip of the hero', () => {
            const html = getLandingHtml()

            // wide screens name the total, phones show 5 logos and the same number
            expect(html).toContain('all 40+ providers')
            expect(html).toContain('40+ more')
            expect(html).not.toContain('35+ more')
        })

        it('renders the adoption numbers: all downloads, the last 30 days, and the releases', () => {
            const html = getLandingHtml()
            const start = html.indexOf('>npm registry<')
            const cardHtml = html.slice(start, html.indexOf('MIT license', start))
            const stats = [
                ...cardHtml.matchAll(
                    /font-pixel[^>]*>\s*([^<]+?)\s*<\/div>\s*<p[^>]*>\s*([^<]+?)\s*<\/p>/g
                ),
            ].map((match) => ({ value: match[1], label: match[2] }))

            expect(start).toBeGreaterThan(-1)
            expect(stats.map((stat) => stat.label)).toEqual([
                'Downloads',
                'Last 30 days',
                'Releases',
            ])
            // the downloads come from the npm registry when the site builds: a count or its short form
            expect(stats[0].value).toMatch(/^\d+(\.\d)?[kM]\+$|^\d+$/)
            expect(stats[1].value).toMatch(/^\d+(\.\d)?[kM]\+$|^\d+$/)
            // the releases are the entries of CHANGELOG.md
            expect(stats[2].value).toBe(String(releaseCount))
            expect(html).toMatch(/installed from npm more than [\d,]+ times a month/)
            // the week is much less than the month, so the page has no weekly number
            expect(html).not.toContain('Weekly downloads')
            expect(html).not.toContain('times a week')
        })

        it('writes counts in a short form and rounds them down', () => {
            expect(formatCount(211)).toBe('211')
            expect(formatCount(999)).toBe('999')
            expect(formatCount(1000)).toBe('1k+')
            expect(formatCount(1723)).toBe('1.7k+')
            expect(formatCount(9999)).toBe('9.9k+')
            expect(formatCount(17489)).toBe('17k+')
            expect(formatCount(1_250_000)).toBe('1.2M+')

            expect(roundDownForText(87)).toBe('87')
            expect(roundDownForText(211)).toBe('210')
            expect(roundDownForText(1723)).toBe('1,700')
            expect(roundDownForText(17489)).toBe('17,000')
        })

        it('renders the four places to use December: terminal, web, GitHub and phone', () => {
            const html = getLandingHtml()
            const start = html.indexOf('Use December everywhere you work')
            const sectionHtml = html.slice(start, html.indexOf('id="tools"'))

            expect(start).toBeGreaterThan(-1)
            for (const label of ['Terminal', 'Web', 'GitHub', 'Phone']) {
                expect(sectionHtml).toContain(`<span>${label}</span>`)
            }
            expect(sectionHtml).toContain('Comment @trydecember on an issue.')

            // GitHub card: an issue of the December repo, and the pull request that December opens
            expect(sectionHtml).toContain('github.com/phasehumans/december/issues/')
            expect(sectionHtml).toContain('linked a pull request that will close this issue')
            expect(sectionHtml).not.toContain('acme')

            // every picture of the section is a file of the site
            const pictures = [
                ...sectionHtml.matchAll(/<img[^>]*src="(\/illustrations\/[^"]+)"/g),
            ].map((match) => match[1])
            expect(pictures).toContain('/illustrations/web-app.webp')
            expect(pictures).toContain('/illustrations/github-avatar.webp')
            expect(pictures).toContain('/illustrations/phone-session.webp')
            expect(pictures).toContain('/illustrations/phone-changes.webp')
            for (const picture of pictures) {
                expect(existsSync(join(distDir, picture))).toBe(true)
            }
        })

        it('renders the pricing section between the tools and the FAQ: three cards, and two of them cost $0', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="pricing"')
            const sectionHtml = html.slice(start, html.indexOf('id="shipped"'))

            expect(start).toBeGreaterThan(html.indexOf('id="tools"'))
            expect(start).toBeLessThan(html.indexOf('id="shipped"'))
            expect(start).toBeLessThan(html.indexOf('id="faq"'))
            expect(sectionHtml).toContain('Free in your terminal. Pay as you go in the cloud.')
            expect(sectionHtml).toContain('December sells no subscription.')
            // the CLI, the cloud with your own keys, and the cloud with credits
            expect(sectionHtml).toContain('<span>Terminal</span>')
            expect(sectionHtml).toContain('<span>Cloud, your keys</span>')
            expect(sectionHtml).toContain('<span>Cloud, credits</span>')
            expect(sectionHtml.match(/>\s*\$0\s*</g)?.length).toBe(2)
            // $1 is the smallest credit payment
            expect(sectionHtml).toMatch(/>\s*From \$1\s*</)
            expect(sectionHtml).toContain('A run on your own keys uses no credits.')
        })

        it('shows a logo tile for every provider that takes your own key in the pricing section, the best known first', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="pricing"')
            const sectionHtml = html.slice(start, html.indexOf('id="shipped"'))

            // the list is the provider menu of the CLI. December Cloud has the same list
            // (apps/cli/test/unit/byok-parity.unit.test.ts)
            expect(byokProviders.map((provider) => provider.id).sort()).toEqual(
                PROVIDER_MENU_ITEMS.map((item) => item.value).sort()
            )
            // the order of the web app: the best known first
            expect(
                byokProviders.slice(0, POPULAR_PROVIDER_IDS.length).map((provider) => provider.id)
            ).toEqual(POPULAR_PROVIDER_IDS)
            // "40+" in the models strip of the hero stays true
            expect(byokProviders.length).toBeGreaterThanOrEqual(40)

            // tiles only under the price cards: no card label, no count and no text (decided 10 Dec 2026)
            expect(sectionHtml).not.toContain('<span>Your own keys</span>')
            expect(sectionHtml).not.toContain(`${byokProviders.length} providers`)
            expect(sectionHtml).toContain('aria-label="Providers that take your own key"')
            // one tile for each provider. Its name is in the tooltip and in the text for screen readers
            expect(sectionHtml.match(/<li title="/g)?.length).toBe(byokProviders.length)
            for (const provider of byokProviders) {
                expect(sectionHtml).toContain(`<li title="${asPageText(provider.name)}"`)
                expect(sectionHtml).toContain(
                    `<span class="sr-only">${asPageText(provider.name)}</span>`
                )
            }
            // a credit price list is not on the page (decided 10 Dec 2026)
            expect(sectionHtml).not.toContain('Credit prices')
            // each tile is a logo, not a letter (asked for on 11 Dec 2026). A new provider in the
            // product needs its mark in data/provider-logos.json
            expect(
                byokProviders.filter((provider) => !provider.logo).map((provider) => provider.id)
            ).toEqual([])
            expect(sectionHtml.match(/<li title="[^"]*"[^>]*>\s*<svg/g)?.length).toBe(
                byokProviders.length
            )
        })

        it('keeps a provider logo only for a provider of the list, as plain path data', () => {
            const ids = new Set(byokProviders.map((provider) => provider.id))
            const logos: Record<string, { d: string; opacity?: number }[]> = providerLogos

            expect(Object.keys(logos).length).toBeGreaterThan(0)
            for (const [id, paths] of Object.entries(logos)) {
                expect(ids.has(id), `a logo for "${id}", which is not in the provider list`).toBe(
                    true
                )
                expect(paths.length).toBeGreaterThan(0)
                for (const path of paths) {
                    // the page writes this text into an SVG path: only path commands and numbers
                    expect(path.d).toMatch(/^[MmZzLlHhVvCcSsQqTtAaEe0-9 ,.-]+$/)
                }
            }
        })

        it('renders the tools section between the places and the pricing: one list of logos and names, with no groups and no cards', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="tools"')
            const end = html.indexOf('id="pricing"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))

            expect(start).toBeGreaterThan(html.indexOf('Use December everywhere you work'))
            expect(end).toBeGreaterThan(start)
            expect(sectionHtml).toContain('Connect the tools you already use')

            // each cell is a logo and a name: the plugins, then the servers, then the tools for later
            expect(landingTools.length).toBe(
                pluginCount + landingServers.length + landingLater.length
            )
            expect(sectionHtml.match(/<li /g)?.length).toBe(landingTools.length)
            // a logo is a drawing, or a picture for a logo with many colours
            expect(sectionHtml.match(/<li [^>]*>\s*<(?:svg|img) /g)?.length).toBe(
                landingTools.length
            )
            for (const tool of landingTools) {
                expect(sectionHtml).toContain(`>${asPageText(tool.title)}</span>`)
            }
            const titles = landingTools.map((tool) => tool.title)
            expect(new Set(titles).size).toBe(titles.length)
            expect(titles[0]).toBe('GitHub')

            // a plugin is on the page only with a logo of its own: four cells with the mark of
            // the MCP project looked wrong (decided 11 Dec 2026). Playwright is not on the page
            const marketplace = BUILT_IN_MARKETPLACE.plugins.map((plugin) => plugin.name)
            expect(marketplace).toContain('playwright')
            expect(marketplace).toContain('sequential-thinking')
            expect(pluginCount).toBeGreaterThanOrEqual(7)
            expect(pluginCount).toBeLessThan(marketplace.length)
            for (const name of [
                'Playwright',
                'Fetch',
                'Filesystem',
                'Memory',
                'Sequential Thinking',
            ]) {
                expect(titles).not.toContain(name)
                expect(sectionHtml).not.toContain(`>${name}</span>`)
            }

            // one list (decided 11 Dec 2026): no group labels, no description lines, no boxes
            expect(sectionHtml.match(/<ul /g)?.length).toBe(1)
            expect(sectionHtml).not.toContain('aria-label="Plugins"')
            expect(sectionHtml).not.toContain(
                asPageText(BUILT_IN_MARKETPLACE.plugins[0].description)
            )
            expect(sectionHtml).not.toContain('bg-white')
            expect(sectionHtml).not.toContain('Add an MCP server by its address')
            // no lines between the columns (decided 11 Dec 2026)
            expect(sectionHtml).not.toContain('border-l')
            // one link under the list: the docs page of the plugins (decided 11 Dec 2026)
            expect(sectionHtml).toContain('href="/docs/plugins"')
            expect(sectionHtml).not.toContain('href="/docs/mcp"')

            // on a phone the list is a grid of logos: each name stays in the page for a screen reader
            expect(sectionHtml.match(/<span class="sr-only sm:not-sr-only /g)?.length).toBe(
                landingTools.length
            )
        })

        it('shows the tools for later last, and keeps them out of the list of servers that work', () => {
            // the owner asked for these logos before the product connects to the tools (11 Dec 2026)
            expect(landingLater.length).toBeGreaterThan(0)
            expect(landingTools.slice(-landingLater.length).map((tool) => tool.title)).toEqual(
                landingLater.map((tool) => tool.title)
            )
            const working = new Set(landingServers.map((server) => server.title))
            for (const tool of landingLater) {
                expect(working.has(tool.title), `${tool.title} is in both lists`).toBe(false)
            }
        })

        it('lists an MCP server only with the command or the address that its own docs give', () => {
            expect(landingServers.length).toBeGreaterThanOrEqual(30)
            for (const server of landingServers) {
                // December starts a local server with a command, or adds a hosted one by its address
                expect(server.via, server.title).toMatch(
                    /^(https:\/\/\S+|(npx|uvx|uv|docker) \S.*)$/
                )
                expect(server.docs, server.title).toMatch(/^https:\/\/\S+$/)
            }
            const names = landingServers.map((server) => server.title)
            for (const name of [
                'Linear',
                'Sentry',
                'Stripe',
                'Supabase',
                'Datadog',
                'Cloudflare',
                'MongoDB',
                'AWS',
            ]) {
                expect(names).toContain(name)
            }
            // their servers need a sign-in in a browser, which December does not have, or are no longer maintained
            for (const name of [
                'Notion',
                'Figma',
                'Vercel',
                'GitLab',
                'PagerDuty',
                'Atlassian',
                'Jira',
                'Asana',
                'HubSpot',
                'Webflow',
                'Prisma',
                'Auth0',
                'Snyk',
                'CircleCI',
                'Elasticsearch',
                'Salesforce',
                'Snowflake',
            ]) {
                expect(names).not.toContain(name)
            }
        })

        it('keeps a mark in tool-logos.json only for a tool of the page, as colours and plain path data', () => {
            const marks: Record<string, { art: LogoArt }> = toolLogos as Record<
                string,
                { art: LogoArt }
            >
            const used = new Set(landingTools.map((tool) => tool.logo))
            const colour = /^#[0-9A-F]{6}$/
            const pathData = /^[MmZzLlHhVvCcSsQqTtAa0-9 ,.e-]+$/

            expect(Object.keys(marks).length).toBeGreaterThan(0)
            for (const [key, mark] of Object.entries(marks)) {
                expect(used.has(mark.art), `the mark "${key}" is not on the page`).toBe(true)
                if (mark.art.kind === 'path') {
                    expect(mark.art.hex).toMatch(colour)
                    expect(mark.art.d).toMatch(pathData)
                } else if (mark.art.kind === 'paths') {
                    expect(mark.art.viewBox).toMatch(/^[0-9 .-]+$/)
                    expect(mark.art.paths.length).toBeGreaterThan(0)
                    for (const path of mark.art.paths) {
                        expect(path.fill).toMatch(colour)
                        expect(path.d).toMatch(pathData)
                    }
                } else {
                    throw new Error(`the mark "${key}" has the kind ${mark.art.kind}`)
                }
            }
        })

        it('writes a plugin name as a title', () => {
            expect(titleFromName('brave-search')).toBe('Brave Search')
            expect(titleFromName('fetch')).toBe('Fetch')
        })

        it('renders Recently shipped: the five newest releases that have a headline, each a link to its part of the changelog', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="shipped"')
            const sectionHtml = html.slice(start, html.indexOf('id="faq"'))
            const changelogHtml = readFileSync(join(distDir, 'docs/changelog/index.html'), 'utf-8')
            const rows = recentHeadlines.slice(0, 5)

            expect(start).toBeGreaterThan(html.indexOf('id="pricing"'))
            expect(start).toBeLessThan(html.indexOf('id="faq"'))
            expect(sectionHtml).toContain('Recently shipped')
            // a row of blog posts was tried and removed the same day (10 Dec 2026)
            expect(html).not.toContain('Notes on how agents work')
            expect(sectionHtml).toContain(`${releaseCount} releases since `)
            expect(sectionHtml).toContain('href="/docs/changelog"')

            expect(rows.length).toBe(5)
            expect(sectionHtml.match(/href="\/docs\/changelog#v/g)?.length).toBe(rows.length)
            for (const row of rows) {
                expect(sectionHtml).toContain(`href="/docs/changelog#v${row.version}"`)
                expect(sectionHtml).toContain(`datetime="${row.date}"`)
                expect(sectionHtml).toContain(`>${asPageText(row.headline)}</span>`)
                // the link opens that release on the changelog page
                expect(changelogHtml).toContain(`id="v${row.version}"`)
            }
            // newest first
            const dates = rows.map((row) => row.date)
            expect(dates).toEqual([...dates].sort().reverse())
        })

        it('reads a release headline only for a release that has a date', () => {
            const release = (
                version: string,
                date: string,
                isUnreleased = false
            ): ChangelogRelease => ({
                version,
                date,
                isUnreleased,
                sections: [],
            })
            const list = [
                release('unreleased', 'Upcoming', true),
                release('1.2.0', '2026-03-02'),
                release('1.1.0', '2026-02-01'),
                release('1.0.0', ''),
            ]
            const lines = { unreleased: 'Not out', '1.2.0': 'Second', '1.0.0': 'No date' }

            // 1.1.0 has no headline, 1.0.0 has no date, and "unreleased" is not a release
            expect(headlinesFor(list, lines)).toEqual([
                { version: '1.2.0', date: '2026-03-02', headline: 'Second' },
            ])
        })

        it('answers five questions in the FAQ, the last one about training on your code, and gives the same list to search engines', () => {
            const html = getLandingHtml()
            const faqHtml = html.slice(
                html.indexOf('id="faq"'),
                html.indexOf('Start building with December')
            )
            const json =
                html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? ''
            const faqPage = (JSON.parse(json)['@graph'] as Record<string, any>[]).find(
                (node) => node['@type'] === 'FAQPage'
            )

            expect(landingFaq.length).toBe(5)
            expect(landingFaq.at(-1)?.question).toBe('Does December train on my code?')
            for (const entry of landingFaq) {
                expect(faqHtml).toContain(asPageText(entry.question))
            }
            expect(faqHtml).toContain('>05<')
            expect(faqHtml).toContain(
                'December does not use your code, your prompts, or your repositories to train models.'
            )
            // the structured data has the same questions in the same order
            expect(faqPage?.mainEntity.map((item: Record<string, any>) => item.name)).toEqual(
                landingFaq.map((entry) => entry.question)
            )
            // the privacy page makes the same promise
            const privacyHtml = readFileSync(join(distDir, 'privacy/index.html'), 'utf-8')
            expect(privacyHtml).toContain('We Do Not Train On Your Code')
        })

        it('names no plan on the landing page: the docs keep the list of plans', () => {
            const html = getLandingHtml()

            // decided 10 Dec 2026: the page says "a plan you already pay for" and names none.
            // This holds for the release headlines of "Recently shipped" too
            for (const plan of [
                'Claude Subscription',
                'ChatGPT',
                'Copilot',
                'Amazon Q',
                'GitLab Duo',
                'Cursor Pro',
            ]) {
                expect(html).not.toContain(plan)
            }
        })

        it('names the organization as the maker of the app in the structured data, with its founder', () => {
            const html = getLandingHtml()
            const json =
                html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? ''
            const graph: Record<string, any>[] = JSON.parse(json)['@graph']
            const organization = graph.find((node) => node['@type'] === 'Organization')
            const application = graph.find((node) => node['@type'] === 'SoftwareApplication')
            const organizationId = 'https://trydecember.com/#organization'

            expect(organization?.['@id']).toBe(organizationId)
            expect(organization?.founder).toEqual({ '@id': 'https://trydecember.com/me#person' })
            expect(application?.author).toEqual({ '@id': organizationId })
            expect(application?.creator).toEqual({ '@id': organizationId })
            expect(application?.publisher).toEqual({ '@id': organizationId })
            expect(graph.some((node) => node['@id'] === 'https://trydecember.com/me#person')).toBe(
                true
            )
        })
    })

    describe('docs overview page (docs/index.html)', () => {
        const getDocsIndexHtml = () => readFileSync(join(distDir, 'docs/index.html'), 'utf-8')

        it('renders breadcrumbs showing home and docs root', () => {
            const html = getDocsIndexHtml()

            expect(html).toContain('href="/"')
            expect(html).toContain('[docs]')
        })

        it('renders documentation directory grid linking to all sections', () => {
            const html = getDocsIndexHtml()

            expect(html).toContain('Documentation Directory')
            expect(html).toContain('href="/docs/quickstart"')
            expect(html).toContain('href="/docs/architecture"')
            expect(html).toContain('href="/docs/agent-loop"')
            expect(html).toContain('href="/docs/checkpoints"')
            expect(html).toContain('href="/docs/previews"')
            expect(html).toContain('href="/docs/cli"')
            expect(html).toContain('href="/docs/slash-commands"')
            expect(html).toContain('href="/docs/prompting"')
            expect(html).toContain('href="/docs/integrations"')
            expect(html).toContain('href="/docs/security"')
        })
    })

    describe('docs subpages (e.g. quickstart, architecture, cli)', () => {
        const subpages = [
            { slug: 'quickstart', title: 'Getting Started' },
            { slug: 'architecture', title: 'System Architecture' },
            { slug: 'cli', title: 'CLI Reference' },
            { slug: 'agent-loop', title: 'Agent Reasoning Loop' },
            { slug: 'checkpoints', title: 'Git Checkpoints' },
            { slug: 'worktrees', title: 'Git Worktrees' },
            { slug: 'artifacts', title: 'Session Artifacts' },
            { slug: 'previews', title: 'Live Sandboxed Previews' },
            { slug: 'slash-commands', title: 'Slash Commands' },
            { slug: 'memory', title: 'Project Rules &amp; /learn' },
            { slug: 'prompting', title: 'Prompting Guide' },
            { slug: 'mcp', title: 'Model Context Protocol' },
            { slug: 'integrations', title: 'Model Providers' },
            { slug: 'github-app', title: 'GitHub App' },
            { slug: 'security', title: 'Security &amp; Isolation' },
        ]

        for (const { slug, title } of subpages) {
            it(`subpage ${slug} renders breadcrumbs, title, and linear navigation`, () => {
                const html = readFileSync(join(distDir, `docs/${slug}/index.html`), 'utf-8')

                // Breadcrumbs
                expect(html).toContain('href="/docs"')
                expect(html).toContain(slug)

                // Title
                expect(html).toContain(title)

                // Linear Prev / Next navigation container
                expect(html).toContain('mt-14 flex flex-col sm:flex-row items-center')

                // Code block copy button / script inclusion
                expect(html).toContain('code-copy-btn')
            })
        }
    })

    describe('legal pages (privacy & terms)', () => {
        it('privacy page renders policy sections and security contact', () => {
            const html = readFileSync(join(distDir, 'privacy/index.html'), 'utf-8')
            expect(html).toContain('Blog Email Updates')

            expect(html).toContain('Privacy Policy')
            expect(html).toContain('team@trydecember.com')
            expect(html).toContain('href="/terms"')
        })

        it('terms page renders terms sections and contact information', () => {
            const html = readFileSync(join(distDir, 'terms/index.html'), 'utf-8')

            expect(html).toContain('Terms of Service')
            expect(html).toContain('team@trydecember.com')
            expect(html).toContain('href="/privacy"')
        })
    })

    describe('blog post pages (blog/*/index.html)', () => {
        it('render like /me: no site header, footer or scroll marks, back link, lowercase title, date, no read time, own canonical url', () => {
            const html = readFileSync(join(distDir, 'blog/context-rot/index.html'), 'utf-8')

            expect(html).not.toContain('<header class="relative top-auto')
            expect(html).not.toContain('<footer')
            // "back" link to the post list, same tab
            expect(html).toMatch(/<a href="\/me#blog" class="[^"]*">[\s\S]*?back\s*<\/a>/)
            expect(html).not.toMatch(/<a href="\/me#blog"[^>]*target="_blank"/)
            expect(html).toMatch(/<h1[^>]*>\s*context rot\s*<\/h1>/)
            expect(html).toContain('blog-prose')
            // Date under the title, like the /me list
            expect(html).toMatch(/<\/h1>\s*<time datetime="2026-05-23"[^>]*>23 may<\/time>/)
            expect(html).not.toContain('min read')
            expect(html).not.toContain('custom-scrollbar-track')
            // Tab title: lowercase post title and the author's name
            expect(html).toContain('<title>context rot | chetan sonawane</title>')
            // Links to other sites open in a new tab
            expect(html).toMatch(
                /<a href="https:\/\/www\.trychroma\.com\/research\/context-rot" target="_blank" rel="noopener noreferrer">/
            )
            expect(html).toContain(
                '<link rel="canonical" href="https://trydecember.com/blog/context-rot"'
            )
        })

        it('have no links to other posts at the bottom', () => {
            const html = readFileSync(
                join(distDir, 'blog/self-improving-agents/index.html'),
                'utf-8'
            )
            expect(html).not.toContain('aria-label="Other posts"')
            expect(html).not.toContain('href="/blog/context-rot"')
        })

        it('keep links to own posts in the same tab', () => {
            const html = readFileSync(join(distDir, 'blog/agent-memory/index.html'), 'utf-8')
            expect(html).toContain('<a href="/blog/context-rot">')
            expect(html).toMatch(/<a href="https:\/\/www\.anthropic\.com[^"]*" target="_blank"/)
        })

        it('end with the Buttondown email form and rss link only when a Buttondown account is set', () => {
            const html = readFileSync(join(distDir, 'blog/sent-folder/index.html'), 'utf-8')
            if (BUTTONDOWN_USERNAME) {
                expect(html).toContain(`action="${buttondownSubscribeUrl(BUTTONDOWN_USERNAME)}"`)
                expect(html).toContain('id="blog-subscribe-email"')
                expect(html).toContain('href="/rss.xml"')
                // The form comes after the post text
                expect(html.indexOf('blog-prose')).toBeLessThan(html.indexOf('id="blog-subscribe"'))
            } else {
                expect(html).not.toContain('id="blog-subscribe"')
                expect(html).not.toContain('buttondown.com')
            }
        })
    })

    describe('portfolio page (me/index.html)', () => {
        it('renders minimal portfolio with education, work, projects, and blog without header or footer', () => {
            const html = readFileSync(join(distDir, 'me/index.html'), 'utf-8')

            expect(html).toContain('Chetan Sonawane')

            // Sections in order: education, work, projects, blog (no writing section)
            expect(html.indexOf('id="me-education"')).toBeGreaterThan(-1)
            expect(html.indexOf('id="me-education"')).toBeLessThan(html.indexOf('id="me-work"'))
            expect(html).toContain('r. c. patel institute of technology')
            expect(html.indexOf('id="me-work"')).toBeLessThan(html.indexOf('id="me-projects"'))
            expect(html.indexOf('id="me-projects"')).toBeLessThan(html.indexOf('id="me-blog"'))
            expect(html).not.toContain('id="me-writing"')
            expect(html).toContain('aakar foundry')
            expect(html).toContain('super dots')
            expect(html).toContain('https://github.com/phasehumans/campuslab')
            expect(html).toContain('https://github.com/phasehumans/spacetime')
            expect(html).toContain('software engineer')
            expect(html).toContain('@trydecember')
            // Short page: no custom scroll indicator
            expect(html).not.toContain('custom-scrollbar-track')
            expect(html).toContain('https://github.com/phasehumans')
            expect(html).toContain('https://www.youtube.com/@phasehumans')
            expect(html).toContain('https://x.com/phasehumans')
            // No LinkedIn icon (the profile stays in the Person schema sameAs list)
            expect(html).not.toContain('aria-label="LinkedIn"')
            expect(html).not.toContain('href="https://www.npmjs.com/~phasehumans"')
            // Codeforces icon is grey like the other icons, with no colored bars
            expect(html).toContain('aria-label="Codeforces"')
            expect(html).toContain('https://codeforces.com/profile/phasehumans')
            expect(html).not.toContain('fill="#0284c7"')
            // YouTube is grey like the other icons, with no red or white fill of its own
            expect(html).not.toContain('text-[#b91c1c]')
            expect(html).not.toContain('fill="#ffffff"')
            // Blog: every post listed newest first by its publishDate, linking to its page
            expect(html).toContain('href="/blog/self-improving-agents"')
            expect(html).not.toContain('how-to-build-tools-for-ai-agents')
            expect(html).toContain('href="/blog/context-rot"')
            const order = [
                'sent-folder',
                'agent-memory',
                'self-improving-agents',
                'more-powerful',
                'context-rot',
                'belief',
                'copy-what-you-like',
                'write-like-you-say-it',
                'why-i-suck-at-communication',
            ].map((slug) => html.indexOf(`href="/blog/${slug}"`))
            expect(order.every((at) => at > -1)).toBe(true)
            expect([...order].sort((a, b) => a - b)).toEqual(order)
            // Posts show the lowercase title and the date on the right, newest first
            expect(html).toContain('>context rot</a>')
            expect(html).not.toContain('>Context Rot</a>')
            // No year on the page; the datetime attribute keeps it
            expect(html).toMatch(/<time datetime="2026-11-10"[^>]*>10 nov<\/time>/)
            expect(html).toMatch(/<time datetime="2026-01-28"[^>]*>28 jan<\/time>/)
            expect(html).not.toMatch(/>\d{1,2} [a-z]{3} 2026<\/time>/)
            expect(html).not.toContain('10 Nov 2026')
            expect(html).not.toContain('href="/blog"')
            expect(html).toContain('mailto:chetan@trydecember.com')
            // Minimal: Header and footer should be hidden
            expect(html).not.toContain('<footer')
        })
    })
})
