import { execSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { beforeAll, describe, expect, it } from 'bun:test'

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
            expect(footerHtml).toContain('@chaitanya')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/me"[^>]*target="_blank"[^>]*>@chaitanya<\/a>/
            )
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

        it('renders docs and blog in the header on all sizes and github and email icons in the single-line mobile footer', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
            const footerHtml = html.slice(html.indexOf('<footer'))

            // Header: docs and blog visible on mobile, no social icons. blog opens /me, where the posts are listed
            expect(headerHtml).toContain('<nav class="flex items-center')
            expect(headerHtml).toContain('href="/docs"')
            expect(headerHtml).toContain('href="/me"')
            // /me always opens in a new tab
            expect(headerHtml).toMatch(/<a[^>]*href="\/me"[^>]*target="_blank"/)
            expect(headerHtml).not.toContain('href="/blog"')
            expect(headerHtml).not.toContain('https://x.com/phasehumans')
            expect(headerHtml).not.toContain('https://github.com/phasehumans')

            // Mobile Footer: single line with built by on left and GitHub & email icons on right
            const mobileFooterHtml = footerHtml.slice(
                footerHtml.indexOf('Mobile View'),
                footerHtml.indexOf('Desktop View')
            )
            expect(mobileFooterHtml).toContain('built by')
            expect(mobileFooterHtml).toContain('@chaitanya')
            expect(mobileFooterHtml).not.toContain('href="/docs"')
            expect(mobileFooterHtml).not.toContain('href="/blog"')
            expect(mobileFooterHtml.indexOf('@chaitanya')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="GitHub"')
            )
            expect(mobileFooterHtml.indexOf('aria-label="GitHub"')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="Email"')
            )
            expect(mobileFooterHtml).not.toContain('aria-label="X (Twitter)"')
        })

        it('renders non-sticky navbar without divider line, mobile hidden sign-in, and Get Started button', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))

            expect(headerHtml).not.toContain('sticky top-0')
            expect(headerHtml).toContain('relative')
            expect(headerHtml).not.toContain('border-b')
            expect(headerHtml).toContain('hidden sm:inline-flex')
            expect(headerHtml).toContain('Sign in')
            expect(headerHtml).toContain('id="header-auth-cta"')
            expect(headerHtml).toContain('Open app')
            expect(headerHtml).toContain('december_logged_in=1')
            expect(html).not.toContain('sticky top-14')
            expect(html.match(/hidden sm:flex border-y/g)?.length).toBe(4)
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

        it('renders the TerminalBench benchmark rank', () => {
            const html = getLandingHtml()

            expect(html).toContain('TerminalBench')
            expect(html).toContain('GLOBAL RANK')
            expect(html).toContain('#42')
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
            { slug: 'memory', title: 'Workspace Memory' },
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
        it('render like /me: no site header or footer, back link, lowercase title, no date or read time, own canonical url', () => {
            const html = readFileSync(join(distDir, 'blog/context-rot/index.html'), 'utf-8')

            expect(html).not.toContain('<header class="relative top-auto')
            expect(html).not.toContain('<footer')
            expect(html).toContain('href="/me#blog"')
            expect(html).toMatch(/<h1[^>]*>\s*context rot\s*<\/h1>/)
            expect(html).toContain('blog-prose')
            expect(html).not.toContain('aug 2026')
            expect(html).not.toContain('20 Aug 2026')
            expect(html).not.toContain('min read')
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
    })

    describe('portfolio page (me/index.html)', () => {
        it('renders minimal portfolio with work, projects, and blog without header or footer', () => {
            const html = readFileSync(join(distDir, 'me/index.html'), 'utf-8')

            expect(html).toContain('Chaitanya Sonawane')

            // Sections in order: work, projects, blog (no education or writing section)
            expect(html).not.toContain('id="me-education"')
            expect(html.indexOf('id="me-work"')).toBeGreaterThan(-1)
            expect(html.indexOf('id="me-work"')).toBeLessThan(html.indexOf('id="me-projects"'))
            expect(html.indexOf('id="me-projects"')).toBeLessThan(html.indexOf('id="me-blog"'))
            expect(html).not.toContain('id="me-writing"')
            expect(html).toContain('aakar foundry')
            expect(html).toContain('super dots')
            expect(html).not.toContain('campuslab')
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
            // no Codeforces icon or profile link
            expect(html).not.toContain('codeforces.com')
            // YouTube is grey like the other icons, with no red or white fill of its own
            expect(html).not.toContain('text-[#b91c1c]')
            expect(html).not.toContain('fill="#ffffff"')
            // Blog: every post listed in the order set in its frontmatter, linking to its page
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
            ].map((slug) => html.indexOf(`href="/blog/${slug}"`))
            expect(order.every((at) => at > -1)).toBe(true)
            expect([...order].sort((a, b) => a - b)).toEqual(order)
            // Posts show the title only, lowercase like the work and project names, no dates
            expect(html).toContain('>context rot</a>')
            expect(html).not.toContain('>Context Rot</a>')
            expect(html).not.toContain('sep 2026')
            expect(html).not.toContain('aug 2026')
            expect(html).not.toContain('29 Sept 2026')
            expect(html).not.toContain('href="/blog"')
            expect(html).toContain('mailto:chetan@trydecember.com')
            // Minimal: Header and footer should be hidden
            expect(html).not.toContain('<footer')
        })
    })
})
