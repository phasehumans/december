import { execSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

import { beforeAll, describe, expect, it } from 'bun:test'

import { BUILT_IN_MARKETPLACE } from '../../../packages/shared/src/plugin-catalog'
import { PROVIDER_LOGOS } from '../../../packages/shared/src/provider-logos'
import { CORE_SKILLS } from '../../../packages/shared/src/skills/core-skills.generated'
import { PROVIDER_MENU_ITEMS } from '../../../packages/tui/src/constants/providers'
import toolLogos from '../../web/src/features/connections/lib/toolLogos.json'
import { byokProviders, landingProviders, POPULAR_PROVIDER_IDS } from '../src/lib/byok-providers'
import {
    headlinesFor,
    recentHeadlines,
    releaseCount,
    releases,
    type ChangelogRelease,
} from '../src/lib/changelog'
import { countUpText, formatCount, roundDownForText } from '../src/lib/count-format'
import { landingFaq } from '../src/lib/landing-faq'
import {
    landingLater,
    landingServers,
    landingTools,
    onWhite,
    pluginCount,
    titleFromName,
    type LogoArt,
} from '../src/lib/landing-tools'
import { MARQUEE_PX_PER_SECOND, marqueeSeconds } from '../src/lib/logo-marquee'
import { STEP_TIME, workAt } from '../src/lib/steps-crew'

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
            expect(html).toContain('a coding agent')
            expect(html).toContain('with its own')
            expect(html).toContain('computer.')
            expect(html).toContain('npm install -g @trydecember/cli')
        })

        it('has the cloud agent popup with its sign-up link and its clip', () => {
            const html = getLandingHtml()
            const popup =
                html.match(/<aside[^>]*id="cloud-agent-popup"[\s\S]*?<\/aside>/)?.[0] ?? ''

            expect(popup).toContain('hidden')
            // Tablets get the card, phones do not (27 Dec 2026)
            expect(popup).not.toContain('max-lg:hidden')
            expect(popup).toContain('max-sm:hidden')
            expect(popup).toContain('Try December Cloud')
            expect(popup).toContain('Send a task, get a pull request.')
            expect(popup).toMatch(/<button[^>]*data-cloud-agent-close[^>]*aria-label="Close"/)
            expect(popup).not.toContain('Not now')
            expect(popup).toMatch(/<a[^>]*href="[^"]*\/signup"[^>]*data-cloud-agent-signup/)
            // CLIP_READY is true in CloudAgentPopup.astro: the video is there, and the script gives
            // it its files only when the card opens
            expect(popup).not.toContain('data-cloud-agent-empty')
            expect(popup).toContain('<video')
            expect(popup).toContain('data-poster="/illustrations/cloud-agent-poster.jpg"')
            expect(popup).not.toMatch(/<source[^>]* src=/)
        })

        it('shows npm as the only install command', () => {
            const html = getLandingHtml()

            expect(html).toContain('data-install-cmd="npm install -g @trydecember/cli"')
            expect(html).not.toMatch(/install\.(sh|ps1)/)
            expect(html).not.toContain('data-install-option')
        })

        it('renders full footer with legal and contact links', () => {
            const html = getLandingHtml()
            const footerHtml = html.slice(html.indexOf('<footer'))

            expect(footerHtml).toContain('built by')
            expect(footerHtml).toContain('href="/me/"')
            expect(footerHtml).toContain('@chetan')
            expect(footerHtml).toMatch(/<a[^>]*href="\/me\/"[^>]*target="_blank"[^>]*>@chetan<\/a>/)
            expect(footerHtml).toContain('href="/privacy/"')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/privacy\/"[^>]*target="_blank"[^>]*>privacy<\/a>/
            )
            expect(footerHtml).toContain('href="/terms/"')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/terms\/"[^>]*target="_blank"[^>]*>terms<\/a>/
            )
            expect(footerHtml).toContain('href="/docs/changelog/"')
            expect(footerHtml).toMatch(
                /<a[^>]*href="\/docs\/changelog\/"[^>]*target="_blank"[^>]*>changelog<\/a>/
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
            // a closed answer: a grid row of 0fr, so it can open with a transition, and invisible,
            // so it has no Tab stop (L1, 26 Dec 2026)
            expect(html).toMatch(/class="faq-content grid grid-rows-\[0fr\] invisible /)
            expect(html).not.toContain('faq-content hidden')
            expect(html).not.toContain('or bun / pnpm')
            expect(html).not.toContain('id="back-to-top-btn"')
        })

        it('has the demo loop on phones only, with no file loaded before it is near the screen (27 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="hero-demo"')
            const demoHtml = html.slice(start, html.indexOf('</section>', start))

            expect(html).not.toContain('See December ship a real change.')
            expect(html).toMatch(/id="hero-demo" class="sm:hidden /)
            expect(start).toBeLessThan(html.indexOf('id="how-it-works"'))
            // it is silent and plays in place; the script sets the src
            const video = demoHtml.match(/<video[^>]*>/)?.[0] ?? ''
            expect(video).toContain('data-src="/illustrations/demo-loop.mp4"')
            expect(video).not.toMatch(/ src=/)
            expect(video).toMatch(/ muted/)
            expect(video).toMatch(/ playsinline/)
            expect(demoHtml).toMatch(/<img[^>]*demo-loop-poster\.webp[^>]*loading="lazy"/)
            // the play button is hidden until the loop does not play
            expect(demoHtml).toMatch(/<span data-demo-play hidden/)
            for (const name of ['demo-loop.mp4', 'demo-loop-poster.webp', 'demo-loop-frame.webp']) {
                const size = statSync(join(__dirname, '../public/illustrations', name)).size
                expect(size).toBeLessThan(600_000)
            }
            // no YouTube player on the page
            expect(html).not.toMatch(/youtube-nocookie|ytimg/)
            expect(html).not.toContain('<iframe')
            // below lg the corner card opens when the hero is above the screen
            expect(html).toContain('<section id="hero"')
            const card = readFileSync(
                join(__dirname, '../src/components/CloudAgentPopup.astro'),
                'utf-8'
            )
            expect(card).toContain("const HERO_ID = 'hero'")
        })

        it('renders environments card auth links to /login and no floating cloud nudge', () => {
            const html = getLandingHtml()

            expect(html).toContain('/login')
            // The floating "Start December in Web" popup was removed: it covered the footer race
            expect(html).not.toContain('december-cloud-nudge')
            expect(html).not.toContain('december_cloud_nudge_dismissed')
        })

        it('renders the how it works steps in the place of the feature cards, after the hero (decided 12 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="how-it-works"')
            expect(start).toBeGreaterThan(html.indexOf('<section id="hero"'))
            expect(start).toBeLessThan(html.indexOf('Built in public. Used every day.'))
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))

            expect(html).not.toContain('Everything you need to write, test, and ship code.')
            expect(sectionHtml).toContain('From a task to a merged pull request.')
            // four steps in order, each with a picture and no link (the docs links were removed 12 Dec 2026)
            const titles = [...sectionHtml.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map(
                (match) => match[1]
            )
            expect(titles).toEqual(['Plan', 'Code and test', 'Review', 'Fix and merge'])
            expect(sectionHtml).not.toContain('Read the docs')
            expect(sectionHtml).not.toContain('<a ')
            expect(sectionHtml.match(/role="img"/g)?.length).toBe(4)
            // the GitHub steps show the commands of the app: the review command and the commit subject of a check fix
            expect(sectionHtml).toContain('@trydecember review')
            expect(sectionHtml).toContain('fix failed checks')
        })

        it('puts the crew people that fit each step on its picture, hidden from screen readers (decided 27 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="how-it-works"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            const crew = [
                ...sectionHtml.matchAll(/<div data-steps-crew="(\w+)"([^>]*)>([\s\S]*?)<\/div>/g),
            ].map(([, step, attributes, content]) => {
                expect(attributes).toContain('aria-hidden="true"')
                return [step, [...content.matchAll(/<span[^>]*>([^<]+)</g)].map((name) => name[1])]
            })
            expect(crew).toEqual([
                ['plan', ['planner']],
                ['code', ['frontend', 'tester']],
                ['review', ['reviewer']],
                ['fix', ['ops', 'backend']],
            ])
            // the names are tags in the style of the page's boxes, not black pills (decided 28 Dec 2026)
            for (const [, , , content] of sectionHtml.matchAll(
                /<div data-steps-crew="(\w+)"([^>]*)>([\s\S]*?)<\/div>/g
            )) {
                expect(content).toContain('border-[#d6e6fd] bg-white')
                expect(content).not.toContain('bg-[#171717]')
            }
            // only the people of this section, not the full 80 KB picture of the web app
            const picture = join(__dirname, '../public/illustrations/steps-crew.webp')
            expect(statSync(picture).size).toBeLessThan(40_000)
        })

        it('plays the work in each window one time and has the complete picture without the script (decided 28 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="how-it-works"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            const windows = sectionHtml.split('data-steps-window').slice(1)
            const steps = Object.values(STEP_TIME)
            expect(windows.length).toBe(steps.length)
            windows.forEach((windowHtml, i) => {
                // nothing is off or playing in the HTML, so the picture is complete before the script runs
                expect(windowHtml).not.toMatch(/ data-(off|playing|busy|folded)[ =>]/)
                const times = [
                    ...windowHtml.matchAll(
                        / data-(?:at|until|busy-until|fold-at|scroll-at)="([^"]+)"/g
                    ),
                ].map(([, second]) => Number(second))
                expect(times.length).toBeGreaterThan(5)
                // each part comes before the end of its step
                times.forEach((second) => expect(second).toBeLessThan(steps[i].end))
            })
            // step 4 ends with a green merge button that you press: December does not merge
            expect(windows[3]).toContain('All checks have passed')
            expect(windows[3]).toContain('Merge pull request')
        })

        it('shows the plan and the test output as in the web app, with no plan command (decided 29 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="how-it-works"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            const [, plan, code] = sectionHtml.split('data-steps-window')

            expect(sectionHtml).not.toContain('/plan ')
            expect(plan).toContain('Artifacts')
            expect(plan).toContain('Keep the filters in the URL in filters.ts')
            expect(code).toContain('14 passed (14)')
            expect(code).not.toContain('Using the computer')
        })

        it('has the hand that holds the magnifier in the picture of the crew', async () => {
            // six people, the bubbles, then the reviewer without the right hand and that hand
            const picture = join(__dirname, '../public/illustrations/steps-crew.webp')
            const file = Buffer.from(await Bun.file(picture).arrayBuffer())
            // VP8L: 14 bits for the width and 14 for the height, after a one byte mark
            const at = file.indexOf('VP8L') + 9
            const bits = file.readUInt32LE(at)
            expect([(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]).toEqual([612, 503])
        })

        it('hands the task card from the first person to the second one, then the work is done', () => {
            const { handOver, done } = STEP_TIME.code
            const [ready, begin] = handOver!
            expect(workAt('code', 0.5).works.map(({ active }) => active)).toEqual([true, false])
            expect(workAt('code', ready).card).toBe(0)
            expect(workAt('code', begin).card).toBeNull()
            expect(workAt('code', begin).works.map(({ active }) => active)).toEqual([false, true])
            expect(workAt('code', done).works.every((work) => work.done)).toBe(true)
            expect(workAt('plan', STEP_TIME.plan.done).works).toHaveLength(1)
        })

        it('renders docs and github text links in the header on all sizes and github and email icons in the single-line mobile footer', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
            const footerHtml = html.slice(html.indexOf('<footer'))

            // Header: docs and github as text on all sizes, no icon, no changelog (decided 13 Dec 2026)
            expect(headerHtml).toContain('<nav class="flex items-center')
            expect(headerHtml).toMatch(/<a[^>]*href="\/docs\/"[^>]*>\s*docs\s*<\/a>/)
            expect(headerHtml).toMatch(
                /<a[^>]*href="https:\/\/github.com\/phasehumans"[^>]*>\s*github\s*<\/a>/
            )
            expect(headerHtml).not.toContain('href="/docs/changelog/"')
            const navHtml = headerHtml.slice(
                headerHtml.indexOf('<nav'),
                headerHtml.indexOf('</nav>')
            )
            expect(navHtml).not.toContain('<svg')
            // The blog is listed on /me. The navbar has no link to it: the footer has ("built by")
            expect(headerHtml).not.toContain('href="/me/"')
            expect(headerHtml).not.toContain('href="/blog/"')
            expect(headerHtml).not.toContain('https://x.com/phasehumans')

            // Mobile Footer: single line with built by on left and GitHub & email icons on right
            const mobileFooterHtml = footerHtml.slice(
                footerHtml.indexOf('Mobile View'),
                footerHtml.indexOf('Desktop View')
            )
            expect(mobileFooterHtml).toContain('built by')
            expect(mobileFooterHtml).toContain('@chetan')
            expect(mobileFooterHtml).not.toContain('href="/docs/"')
            expect(mobileFooterHtml).not.toContain('href="/blog/"')
            expect(mobileFooterHtml.indexOf('@chetan')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="GitHub"')
            )
            expect(mobileFooterHtml.indexOf('aria-label="GitHub"')).toBeLessThan(
                mobileFooterHtml.indexOf('aria-label="Email"')
            )
            expect(mobileFooterHtml).not.toContain('aria-label="X (Twitter)"')
        })

        it('renders non-sticky navbar with docs and GitHub links, no sign in, and Get started button', () => {
            const html = getLandingHtml()
            const headerHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>'))

            expect(headerHtml).not.toContain('sticky top-0')
            expect(headerHtml).toContain('relative')
            expect(headerHtml).not.toContain('border-b')
            expect(headerHtml).toContain('href="/docs/"')
            expect(headerHtml).toContain('href="https://github.com/phasehumans"')
            expect(headerHtml).not.toContain('/login')
            expect(headerHtml.toLowerCase()).not.toContain('sign in')
            expect(html).not.toContain('sticky top-14')
            // one name for the sign-up link in the hero and at the bottom, in sentence case
            // (L2-A, 26 Dec 2026). The corner card keeps "Sign up"
            expect(html.match(/<span>Get started<\/span>/g)?.length).toBe(3)
            expect(html).not.toContain('Get Started')
            expect(html).not.toContain('Try in Web')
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

        it('renders the benchmarks table with sample results marked (27 Dec 2026)', () => {
            const html = getLandingHtml()
            const start = html.indexOf('>Benchmarks<')
            const cardHtml = html.slice(start, html.indexOf('>Community<', start))

            expect(start).toBeGreaterThan(-1)
            expect(cardHtml).toContain('Terminal-Bench 2.1')
            expect(cardHtml).toContain('SWE-bench Pro')
            expect(cardHtml).toContain('SWE-bench Multilingual')
            expect(cardHtml).toContain('SWE-bench Verified')
            // the numbers are samples until the first full run (issue #499), and the card says so
            expect(html).not.toContain('Global rank')
            expect(cardHtml).toContain('Sample results. Our first full run is in progress.')
            // December only, in black, with no other agent and no report link (decided 29 Dec 2026)
            expect(cardHtml).not.toMatch(/Claude Code|Terminus|every agent|evaluation report/i)
            expect(
                cardHtml.match(/font-semibold whitespace-nowrap text-\[#090a0f\]">[\d.]+%</g)
            ).toHaveLength(4)
            // the cards are in the order of their numbers: Adoption, Benchmarks, Community
            expect(html.indexOf('>Adoption<')).toBeLessThan(start)
            expect(html).toMatch(/>02<\/span>\s*<span[^>]*>\/<\/span>\s*<span>Benchmarks</)
            expect(html).toMatch(/>03<\/span>\s*<span[^>]*>\/<\/span>\s*<span>Community</)
            // with the table the Benchmarks card is two rows high, beside Adoption and Community
            expect(html).toMatch(/class="group\/github [^"]*lg:col-span-5"/)
            expect(html).toContain('lg:row-span-2')
        })

        it('closes the corner card at the last section, and has the corner layout from sm up (L13, L14)', () => {
            const html = getLandingHtml()
            const popup =
                html.match(/<aside[^>]*id="cloud-agent-popup"[\s\S]*?<\/aside>/)?.[0] ?? ''

            // the small corner card starts at sm (640px): a tablet does not get the phone layout
            expect(popup).toContain(' w-[320px]')
            expect(popup).toContain(' right-5')
            expect(popup).toContain(' bottom-5')
            expect(popup).not.toContain('lg:w-[320px]')
            // one section has the mark. It is the last one, and it has the same sign-up link
            expect(html.match(/<section[^>]*data-cloud-agent-end/g)?.length).toBe(1)
            const end = html.indexOf('data-cloud-agent-end')
            const endHtml = html.slice(end, html.indexOf('</section>', end))
            expect(end).toBeGreaterThan(html.indexOf('id="faq"'))
            expect(end).toBeLessThan(html.indexOf('<footer'))
            expect(endHtml).toMatch(/href="[^"]*\/signup"/)
            // the script of the card watches that section and closes the card
            const source = readFileSync(
                join(__dirname, '../src/components/CloudAgentPopup.astro'),
                'utf-8'
            )
            expect(source).toContain("const PAGE_END_SELECTOR = '[data-cloud-agent-end]'")
            expect(source).toMatch(
                /new IntersectionObserver\(\(entries\) => \{\s*if \(entries\.some\(\(entry\) => entry\.isIntersecting\)\) close\(\);/
            )
            expect(source).toContain('endObserver.observe(pageEnd)')
        })

        it('keeps the clip of the corner card under 1 MB (L15)', () => {
            // 640 x 400: two times the width of the 320px card
            for (const name of ['cloud-agent.webm', 'cloud-agent.mp4']) {
                const size = Bun.file(join(__dirname, '../public/illustrations', name)).size
                expect(size).toBeGreaterThan(100_000)
                expect(size).toBeLessThan(1_000_000)
            }
        })

        it('moves every logo row at one speed (L23)', () => {
            const html = getLandingHtml()

            expect(marqueeSeconds(67, 32)).toBe(57.9)
            expect(marqueeSeconds(50, 52)).toBe(70.3)
            // the hero strip, the two rows of tools and the two rows of provider tiles, in page order
            const tracks = [
                ...html.matchAll(
                    /class="(?:provider-marquee-track|logo-marquee-track)[^"]*" style="animation-duration: ?([\d.]+)s;?"/g
                ),
            ].map((match) => Number(match[1]))
            const toolsHalf = Math.ceil(landingTools.length / 2)
            const providersHalf = Math.ceil(landingProviders.length / 2)
            // the length of one copy of each row: the logos times the width of a logo and its gap
            const lengths = [
                landingProviders.length * 32,
                toolsHalf * 52,
                (landingTools.length - toolsHalf) * 52,
                providersHalf * 52,
                (landingProviders.length - providersHalf) * 52,
            ]
            expect(tracks.length).toBe(lengths.length)
            tracks.forEach((seconds, index) => {
                expect(Math.abs(lengths[index] / seconds - MARQUEE_PX_PER_SECOND)).toBeLessThan(0.1)
            })
        })

        it('has the small fixes of round 2 (L11, L16, L17, L21, L24 to L28)', () => {
            const html = getLandingHtml()
            const statusHtml = readFileSync(join(distDir, 'status/index.html'), 'utf-8')

            // L27: the title is in sentence case, as the titles of all other pages
            expect(html).toContain('<title>December | A coding agent with its own computer</title>')
            // L28: a phone browser gives its bar the colour of the page
            expect(html).toContain('<meta name="theme-color" content="#ffffff">')
            expect(statusHtml).toContain('<meta name="theme-color" content="#141414">')
            // L25: the row of the hero is wide enough for the whole curl command
            expect(html).toContain('max-w-[400px] sm:max-w-[668px]')
            // L26: the pricing line names the computer only
            expect(html).toContain('Own cloud computer included')
            expect(html).not.toMatch(/live preview/i)
            // L16: an answer stops at 720px. L17: the + box is on the middle of its row
            expect(html.match(/<p class="max-w-\[720px\]/g)?.length).toBeGreaterThanOrEqual(
                landingFaq.length
            )
            expect(html).toMatch(/class="faq-toggle [^"]*items-center/)
            expect(html).toMatch(/class="faq-icon-box shrink-0 w-6 h-6 border/)
            // no text on the right of the three card names (29 Dec 2026)
            const names = html.slice(
                html.indexOf('>Adoption<'),
                html.indexOf('Read how December works')
            )
            expect(names).not.toMatch(/>(npm registry|View evaluation report|GitHub)</)
            // L11: a small link is in the brand blue and turns black on hover
            expect(html).toMatch(/text-\[#87b2f4\] group-hover:text-\[#090a0f\][^"]*">\s*v\d/)
            // no link of the page is in the light brand blue: it is too light for text
            expect(html).not.toMatch(/<a [^>]*class="[^"]*(?<![:\w-])text-\[#87b2f4\]/)
            // L24: the status dot keeps its space before it has a colour. "@chetan" turns to the
            // one brand blue on hover (1 Jan 2027)
            const footerHtml = html.slice(html.indexOf('<footer'))
            expect(footerHtml.match(/footer-status-dot invisible/g)?.length).toBe(2)
            expect(footerHtml).not.toContain('footer-status-dot hidden')
            expect(footerHtml).toMatch(/hover:text-\[#87b2f4\][^>]*>@chetan/)
            const footer = readFileSync(join(__dirname, '../src/components/Footer.astro'), 'utf-8')
            expect(footer).toContain("dot.classList.remove('invisible')")
        })

        it('opens the tooltip of a first-row tile below the tile (L22)', () => {
            const source = readFileSync(
                join(__dirname, '../src/components/LogoTooltip.astro'),
                'utf-8'
            )
            expect(source).toContain('const inFirstRow = tile.offsetTop - grid.offsetTop < 1;')
            expect(source).toMatch(
                /tip\.style\.top = inFirstRow\s*\? `\$\{tile\.offsetTop \+ tile\.offsetHeight \+ 6\}px`\s*: `\$\{tile\.offsetTop - tip\.offsetHeight - 6\}px`;/
            )
        })

        it('has no release pill above the heading (26 Dec 2026)', () => {
            const html = getLandingHtml()
            expect(html).not.toContain('View latest release changelog')
        })

        it('names 70+ providers in the models strip of the hero', () => {
            const html = getLandingHtml()

            // from sm up the strip names the total; phones show the moving row of logos and no text
            // (decided 12 Dec 2026)
            expect(html).toMatch(/class="[^"]*max-sm:hidden[^"]*"[^>]*>\s*all 70\+ providers\s*</)
            expect(html).not.toContain('70+ more')
            expect(html).not.toContain('35+ more')
        })

        it('draws the light marks of the dark web app in black on the white page (27 Dec 2026)', () => {
            const svgOf = (art: LogoArt): string => {
                if (art.kind !== 'image') return JSON.stringify(art)
                const [, base64] = art.src.split('base64,')
                return Buffer.from(base64 ?? '', 'base64').toString('utf-8')
            }
            for (const tool of landingTools) {
                expect(svgOf(tool.logo)).not.toMatch(/#EDEDED/i)
            }
            for (const title of ['Ref', 'Pinecone', 'Axiom', 'AWS']) {
                const tool = landingTools.find((item) => item.title === title)
                expect(tool && svgOf(tool.logo)).toContain('#000000')
            }
        })

        it('shows every provider that takes your own key in a moving row of the hero strip on phones', () => {
            const html = getLandingHtml()
            const stripStart = html.lastIndexOf('<div', html.indexOf('>Use models from<'))
            const stripHtml = html.slice(stripStart, html.indexOf('all 70+ providers', stripStart))
            const start = stripHtml.indexOf('data-provider-marquee')
            const marqueeHtml = stripHtml.slice(
                start,
                stripHtml.indexOf('title="OpenAI" role="img"')
            )

            // one moving row, on phones only (sm:hidden): from sm up the static logos stay as they were
            expect(html.match(/data-provider-marquee/g)?.length).toBe(1)
            expect(stripHtml.slice(stripHtml.lastIndexOf('<div', start), start)).toContain(
                'sm:hidden'
            )
            // the static logos do not show on phones: each one is hidden below sm
            const staticLogos = [
                ...stripHtml.matchAll(/<span title="[^"]*" role="img"[^>]*class="([^"]*)"/g),
            ]
            expect(staticLogos.length).toBeGreaterThan(0)
            for (const [, className] of staticLogos) {
                expect(className).toMatch(/^hidden (sm|md|lg):inline-flex /)
            }

            // the list two times for the loop: the second copy is for the eye only
            const copies = marqueeHtml.split('<ul').slice(1)
            expect(copies.length).toBe(2)
            expect(copies[0].slice(0, copies[0].indexOf('>'))).not.toContain('aria-hidden')
            expect(copies[1].slice(0, copies[1].indexOf('>'))).toContain('aria-hidden="true"')
            for (const copy of copies) {
                // every provider of the pricing tiles, in the same order, each one a logo
                const names = [...copy.matchAll(/<li title="([^"]*)"/g)].map((match) => match[1])
                expect(names).toEqual(landingProviders.map((provider) => asPageText(provider.name)))
                expect(copy.match(/<li title="[^"]*"[^>]*>\s*<svg/g)?.length).toBe(
                    landingProviders.length
                )
            }
            // screen readers get each name one time, not two
            for (const provider of landingProviders) {
                const name = asPageText(provider.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                const srName = new RegExp(`<span class="sr-only"[^>]*>${name}</span>`)
                expect(copies[0]).toMatch(srName)
                expect(copies[1]).not.toMatch(srName)
            }

            // the logos are in their brand colours, like the pricing tiles: each copy has every
            // colour and gradient of the data
            for (const copy of copies) {
                for (const provider of landingProviders) {
                    for (const path of provider.logo?.paths ?? []) {
                        if (path.fill && !path.fill.startsWith('url(')) {
                            expect(copy).toContain(`fill="${path.fill}"`)
                        }
                    }
                }
            }
            // a logo is on the page three times (a tile and two copies here): each gradient id is
            // on the page one time, and each url(#...) points to a gradient of the page
            const ids = [...html.matchAll(/<(?:linear|radial)Gradient[^>]* id="([^"]+)"/g)].map(
                (match) => match[1]
            )
            const gradientCount = landingProviders.reduce(
                (count, provider) => count + (provider.logo?.gradients?.length ?? 0),
                0
            )
            expect(marqueeHtml.match(/<(?:linear|radial)Gradient/g)?.length ?? 0).toBe(
                gradientCount * 2
            )
            expect(new Set(ids).size).toBe(ids.length)
            for (const [, id] of html.matchAll(/url\(#([^)]+)\)/g)) {
                expect(ids).toContain(id)
            }
        })

        it('renders the adoption numbers: all downloads, the last 30 days, and the releases', () => {
            const html = getLandingHtml()
            const start = html.indexOf('>Adoption<')
            const cardHtml = html.slice(start, html.indexOf('>Community<', start))
            const stats = [
                ...cardHtml.matchAll(
                    /font-pixel[^>]*>\s*([^<]+?)\s*<\/div>\s*<p[^>]*>([\s\S]*?)<\/p>/g
                ),
            ].map((match) => {
                // a phone label sits in a sm:hidden span: the wide label is the one in "hidden sm:inline"
                const wide = match[2].match(/class="hidden sm:inline">([^<]+)</)
                return { value: match[1], label: (wide ? wide[1] : match[2]).trim() }
            })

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
            expect(html).toMatch(/installed from npm more than [\d,]+ times\./)
            expect(html).not.toContain('times a month')
            // the week is much less than the month, so the page has no weekly number
            expect(html).not.toContain('Weekly downloads')
            expect(html).not.toContain('times a week')
        })

        it('links the Adoption card to npm, and the Community card has no Star (2 Jan 2027)', () => {
            const html = getLandingHtml()
            expect(html).toMatch(
                /<a href="https:\/\/www\.npmjs\.com\/package\/@trydecember\/cli"[^>]*class="group\/npm /
            )
            const start = html.indexOf('>Adoption<')
            expect(html.slice(start, html.indexOf('>Benchmarks<', start))).toContain('View on npm')
            const community = html.indexOf('>Community<')
            expect(html.slice(community, html.indexOf('</a>', community))).not.toMatch(/\bStar\b/)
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

        it('counts a card number up to its short form (L10, 26 Dec 2026)', () => {
            // a number of 1000 or more keeps the "k+" form from the start
            expect(countUpText(2678, 0)).toBe('0.0k+')
            expect(countUpText(19539, 0)).toBe('0.0k+')
            expect(countUpText(101, 0)).toBe('0')
            // ease-out cubic: half of the time is 87.5% of the way
            expect(countUpText(101, 0.5)).toBe('88')
            expect(countUpText(2678, 0.5)).toBe('2.3k+')
            expect(countUpText(19539, 0.5)).toBe('17k+')
            expect(countUpText(19539, 0.1)).toBe('5.2k+')
            // never more than the end text, and the end is the text of the page
            const amount = (text: string) =>
                parseFloat(text) * (text.includes('M') ? 1_000_000 : text.includes('k') ? 1000 : 1)
            for (const to of [101, 999, 1000, 2678, 9999, 19539, 1_250_000]) {
                for (let progress = 0; progress < 1; progress += 0.01) {
                    expect(amount(countUpText(to, progress))).toBeLessThanOrEqual(
                        amount(formatCount(to))
                    )
                }
                expect(countUpText(to, 1)).toBe(formatCount(to))
                expect(countUpText(to, 1.2)).toBe(formatCount(to))
            }
            expect(countUpText(19999, 0.9999)).toBe('19k+')
        })

        it('gives each adoption number the full count for the count-up', () => {
            const html = getLandingHtml()
            const start = html.indexOf('>Adoption<')
            const cardHtml = html.slice(start, html.indexOf('>Community<', start))
            const numbers = [
                ...cardHtml.matchAll(/<div data-count-to="(\d+)"[^>]*>\s*([^<]+?)\s*<\/div>/g),
            ].map((match) => ({ to: Number(match[1]), text: match[2] }))

            expect(numbers.length).toBe(3)
            // the text of the page is the end of the count: with no script the numbers are right
            expect(formatCount(numbers[0].to)).toBe(numbers[0].text)
            expect(formatCount(numbers[1].to)).toBe(numbers[1].text)
            expect(numbers[2].to).toBe(releaseCount)
        })

        it('opens the mail app from the footer on phones and copies the address from sm up, as /me', () => {
            // the script of the footer: below sm the click is left to the mailto link
            const footer = readFileSync(join(__dirname, '../src/components/Footer.astro'), 'utf-8')
            const handler = footer.slice(
                footer.indexOf("btn.addEventListener('click'"),
                footer.indexOf('navigator.clipboard.writeText')
            )
            const guard = "if (!window.matchMedia('(min-width: 640px)').matches) return;"
            expect(handler).toContain(guard)
            expect(handler.indexOf(guard)).toBeLessThan(handler.indexOf('e.preventDefault()'))
            const me = readFileSync(join(__dirname, '../src/pages/me.astro'), 'utf-8')
            expect(me).toContain(guard)
            // the phone footer does not say "Click to copy": a tap there opens the mail app
            const html = getLandingHtml()
            const footerHtml = html.slice(html.indexOf('<footer'))
            const phoneFooter = footerHtml.slice(0, footerHtml.indexOf('hidden sm:flex'))
            expect(phoneFooter).toContain('href="mailto:team@trydecember.com"')
            expect(phoneFooter).not.toContain('Click to copy')
        })

        it('shows a copy for 1.8 s on each copy button, with no "Copied!" (L3, 26 Dec 2026)', () => {
            const read = (file: string) => readFileSync(join(__dirname, '../src', file), 'utf-8')
            expect(read('components/InstallCommand.astro')).toContain('const COPIED_MS = 1800;')
            const page = read('pages/index.astro')
            expect(page).toContain("bottomInstallCliLabel.textContent = 'Copied';")
            expect(page).not.toContain('Copied!')
            for (const file of [
                'pages/index.astro',
                'components/Footer.astro',
                'layouts/DocsLayout.astro',
                'pages/me.astro',
            ]) {
                expect(read(file)).toContain('}, 1800);')
                expect(read(file)).not.toMatch(/\}, (1200|2000)\);/)
            }
            // the bottom button keeps its width when its text changes
            expect(getLandingHtml()).toMatch(
                /<button id="bottom-install-cli-btn"[^>]*sm:min-w-\[124px\]/
            )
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
            // heading picked on 12 Dec 2026 (was "Free in your terminal. Pay as you go in the cloud.", wrong: the cloud is $0 with your keys too)
            expect(sectionHtml).toContain('$0 with your own keys.')
            expect(sectionHtml).not.toContain('Pay as you go in the cloud')
            // grey line picked on 12 Dec 2026 (SH-A): the heading covers the $0 plans, this line the credits
            expect(sectionHtml).toContain('Or buy credits from $1. No subscription.')
            expect(sectionHtml).not.toContain('December sells no subscription.')
            // the CLI, the cloud with your own keys, and the cloud with credits
            expect(sectionHtml).toContain(
                '<span class="max-sm:font-sans max-sm:text-[15px]">Terminal</span>'
            )
            expect(sectionHtml).toContain(
                '<span class="max-sm:font-sans max-sm:text-[15px]">Cloud, your keys</span>'
            )
            expect(sectionHtml).toContain(
                '<span class="max-sm:font-sans max-sm:text-[15px]">Cloud, credits</span>'
            )
            expect(sectionHtml.match(/>\s*\$0\s*</g)?.length).toBe(2)
            // $1 is the smallest credit payment
            expect(sectionHtml).toMatch(/>\s*From \$1\s*</)
            // three short points a card (decided 12 Dec 2026)
            expect(sectionHtml).toContain('Uses no credits')
            // a credit payment has a 5% fee (#668). the lines about your own keys stay
            expect(sectionHtml).toContain(
                'Pay for the tokens you use, plus a 5% fee on each payment'
            )
            expect(sectionHtml).not.toContain('Pay only for the tokens you use')
            expect(sectionHtml).toContain('No December fee')
            // phones: no box around a plan, the price on the right of the name; from sm up each plan is a card
            const cards =
                sectionHtml.match(/<div class="grid grid-cols-\[minmax\(0,1fr\)_auto\][^"]*"/g) ??
                []
            expect(cards.length).toBe(3)
            for (const card of cards) {
                expect(card).toContain(' sm:flex sm:flex-col ')
                expect(card).toContain(' sm:border ')
                expect(card).not.toMatch(/ hover:/)
            }
            // phones: one row a plan, the name and the caption on the left and the price on the
            // right; the number and the three points show from sm up
            expect(
                sectionHtml.match(
                    /<span class="hidden sm:inline text-\[#87b2f4\] font-semibold">0[123]</g
                )?.length
            ).toBe(3)
            expect(sectionHtml.match(/<ul class="hidden sm:block col-span-2/g)?.length).toBe(3)
            // PM-B (picked 12 Dec 2026): the plans sit in one thin box on phones
            // and from lg up (DK-B, picked 12 Dec 2026) one box split into three columns by thin lines
            expect(sectionHtml).toContain(
                '<div class="grid grid-cols-1 lg:grid-cols-3 sm:gap-4 lg:gap-0 max-sm:border lg:border border-[#e2e8f0]">'
            )
            for (const card of cards) {
                expect(card).toContain(' lg:border-y-0 lg:border-r-0 lg:first:border-l-0 ')
            }
            // no tag beside the name of a plan (removed 29 Dec 2026)
            expect(sectionHtml).not.toMatch(/>(Any model|70\+ providers|No subscription)</)
            expect(
                sectionHtml.match(/<li class="flex items-start gap-2"><svg class="w-3 h-3/g)?.length
            ).toBe(9)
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
            // "70+" in the models strip of the hero stays true
            expect(byokProviders.length).toBeGreaterThanOrEqual(70)

            // tiles only under the price cards: no card label, no count and no text (decided 10 Dec 2026)
            expect(sectionHtml).not.toContain('<span>Your own keys</span>')
            expect(sectionHtml).not.toContain(`${byokProviders.length} providers`)
            expect(sectionHtml).toContain('aria-label="Providers that take your own key"')
            // one tile for each provider. Its name is in the text for screen readers and in the
            // dark tooltip of the tools grid, with how the key works (asked for on 12 Dec 2026)
            const gridStart = sectionHtml.indexOf('data-logo-grid')
            const gridHtml = sectionHtml.slice(gridStart, sectionHtml.indexOf('</ul>', gridStart))
            expect(gridHtml).not.toContain(' title="')
            expect(sectionHtml).toContain('data-logo-tip')
            expect(gridHtml.match(/<li data-tip-name="/g)?.length).toBe(landingProviders.length)
            // whole rows only: rows of 20 on wide screens and rows of 14 on tablets (L18, 26 Dec
            // 2026). The tiles after the last full row are hidden there
            const tiles = gridHtml.split('<li data-tip-name="').slice(1)
            const wideRowsEnd = Math.floor(landingProviders.length / 20) * 20
            const tabletRowsEnd = Math.floor(landingProviders.length / 14) * 14
            tiles.forEach((tile, index) => {
                const head = tile.slice(0, tile.indexOf('>'))
                const classes = (head.match(/class="([^"]*)"/)?.[1] ?? '').split(' ')
                expect(classes.includes('lg:hidden')).toBe(index >= wideRowsEnd)
                expect(classes.includes('sm:max-lg:hidden')).toBe(index >= tabletRowsEnd)
            })
            for (const provider of landingProviders) {
                const detail =
                    provider.id === 'anthropic' ? 'Your own key or credits' : 'Your own key'
                expect(gridHtml).toContain(
                    `<li data-tip-name="${asPageText(provider.name)}" data-tip-detail="${detail}"`
                )
                expect(gridHtml).toContain(
                    `<span class="sr-only">${asPageText(provider.name)}</span>`
                )
            }
            // a credit price list is not on the page (decided 10 Dec 2026)
            expect(sectionHtml).not.toContain('Credit prices')
            // one link under the tiles to the full list in the docs, like the links under the tools (13 Dec 2026)
            expect(sectionHtml).toMatch(
                /<a href="\/docs\/integrations\/#all-providers"[^>]*>\s*All providers\s*<svg/
            )
            // each tile is a logo, not a letter (asked for on 11 Dec 2026). A new provider in the
            // product needs its mark in packages/shared/src/provider-logos.json
            expect(
                byokProviders.filter((provider) => !provider.logo).map((provider) => provider.id)
            ).toEqual([])
            expect(gridHtml.match(/<li data-tip-name="[^"]*"[^>]*>\s*<svg/g)?.length).toBe(
                landingProviders.length
            )
        })

        it('shows the providers on phones in two rows that move in opposite directions, like the tools', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="pricing"')
            const sectionHtml = html.slice(start, html.indexOf('id="shipped"'))
            const marqueeHtml = sectionHtml.slice(sectionHtml.indexOf('data-logo-marquee'))

            expect(sectionHtml).toMatch(/class="[^"]*hidden sm:grid [^"]*"[^>]*data-logo-grid/)
            expect(sectionHtml).toMatch(/class="[^"]*sm:hidden [^"]*"[^>]*data-logo-marquee/)
            const copies = [
                ...marqueeHtml.matchAll(
                    /<ul class="logo-marquee-copy[^"]*"([^>]*)>([\s\S]*?)<\/ul>/g
                ),
            ]
            expect(copies.length).toBe(4)
            for (const [index, copy] of copies.entries()) {
                expect(copy[1].includes('aria-hidden="true"')).toBe(index % 2 === 1)
                // the first row has the extra logo when the count is odd
                const half = Math.ceil(landingProviders.length / 2)
                expect(copy[2].match(/<li /g)?.length).toBe(
                    index < 2 ? half : landingProviders.length - half
                )
            }
            const names = copies
                .filter((copy) => !copy[1].includes('aria-hidden'))
                .flatMap((copy) =>
                    [...copy[2].matchAll(/<span class="sr-only"[^>]*>([^<]*)<\/span>/g)].map(
                        (m) => m[1]
                    )
                )
            expect(names).toEqual(landingProviders.map((provider) => asPageText(provider.name)))
            expect(marqueeHtml.match(/logo-marquee-track [^"]*logo-marquee-reverse/g)?.length).toBe(
                1
            )
            // no gradient id is on the page two times
            const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
            expect(ids.length).toBe(new Set(ids).size)
        })

        it('shows each provider logo one time on the landing page: plans and regions of one company share it', () => {
            const marks = landingProviders.map((provider) =>
                JSON.stringify(provider.logo?.paths.map((path) => path.d))
            )
            expect(new Set(marks).size).toBe(marks.length)
            // the first provider of each logo stays, in the order of the full list
            expect(landingProviders.map((provider) => provider.id)).toEqual(
                byokProviders
                    .filter((provider) => landingProviders.includes(provider))
                    .map((provider) => provider.id)
            )
            for (const id of [
                'moonshot-cn',
                'minimax-cn',
                'bigmodel-coding-plan',
                'xiaomi-token-plan',
            ]) {
                expect(landingProviders.some((provider) => provider.id === id)).toBe(false)
            }
            expect(landingProviders.some((provider) => provider.id === 'moonshot')).toBe(true)
        })

        it('keeps a provider logo only for a provider of the list, as brand colours and plain path data', () => {
            const ids = new Set(byokProviders.map((provider) => provider.id))
            const logos = PROVIDER_LOGOS
            const colour = /^#[0-9A-F]{6}$/
            const number = /^-?[0-9.]+%?$/
            const gradientAttrs = 'x1 x2 y1 y2 cx cy r fx fy gradientUnits'.split(' ')
            const gradientUnits = /^(userSpaceOnUse|objectBoundingBox)$/
            let coloured = 0

            expect(Object.keys(logos).length).toBeGreaterThan(0)
            for (const [id, logo] of Object.entries(logos)) {
                expect(ids.has(id), `a logo for "${id}", which is not in the provider list`).toBe(
                    true
                )
                expect(logo.paths.length).toBeGreaterThan(0)
                if (logo.fill !== undefined) {
                    expect(logo.fill).toMatch(colour)
                }
                // a gradient id is unique on the page: all the marks share one page
                const gradientIds = new Set<string>()
                for (const gradient of logo.gradients ?? []) {
                    expect(
                        gradient.id.startsWith(`provider-logo-${id.replace(/[^a-z0-9]+/g, '-')}-`)
                    ).toBe(true)
                    expect(['linear', 'radial']).toContain(gradient.kind)
                    for (const [name, value] of Object.entries(gradient.attrs)) {
                        expect(gradientAttrs).toContain(name)
                        expect(value).toMatch(name === 'gradientUnits' ? gradientUnits : number)
                    }
                    for (const stop of gradient.stops) {
                        expect(stop.color).toMatch(colour)
                        if (stop.offset !== undefined) expect(stop.offset).toMatch(number)
                    }
                    gradientIds.add(gradient.id)
                }
                for (const path of logo.paths) {
                    // the page writes this text into an SVG path: only path commands and numbers
                    expect(path.d).toMatch(/^[MmZzLlHhVvCcSsQqTtAaEe0-9 ,.-]+$/)
                    if (path.fill?.startsWith('url(')) {
                        expect(gradientIds.has(path.fill.slice(5, -1)), `${id}: ${path.fill}`).toBe(
                            true
                        )
                    } else if (path.fill !== undefined) {
                        expect(path.fill).toMatch(colour)
                    }
                }
                if (logo.fill || logo.paths.some((path) => path.fill)) coloured++
            }
            // brand colours, not black and white (decided 12 Dec 2026): only a mark that is black in
            // the brand takes the dark text colour of the tile. OpenRouter is dark too: its lime
            // #C8FF00 is hard to see on a white tile (decided 12 Dec 2026). The providers added on
            // 22 Dec 2026 bring 10 more black marks (OpenCode Go, Moonshot AI China, Kilo, Chutes,
            // NanoGPT, ZenMux, Friendli, ClinePass, CoreWeave, Amazon Nova)
            expect(coloured).toBeGreaterThanOrEqual(Object.keys(logos).length - 23)
            expect(logos.openrouter.fill).toBeUndefined()
            expect(logos.openrouter.paths.some((path) => path.fill)).toBe(false)
            for (const id of ['openai', 'anthropic', 'google', 'mistral', 'deepseek']) {
                expect(logos[id].fill || logos[id].paths.some((path) => path.fill), id).toBeTruthy()
            }
            // OpenAI and Anthropic have the colours of the models strip of the hero
            expect(logos.openai.fill).toBe('#10A37F')
            expect(logos.anthropic.fill).toBe('#D97757')
        })

        it('renders the tools section between the places and the pricing: one list of logos and names, with no groups and no cards', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="tools"')
            const end = html.indexOf('id="pricing"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            // the grid (sm and up); phones show the moving rows below it
            const gridStart = sectionHtml.indexOf('data-logo-grid')
            const gridHtml = sectionHtml.slice(gridStart, sectionHtml.indexOf('</ul>', gridStart))

            expect(start).toBeGreaterThan(html.indexOf('Use December everywhere you work'))
            expect(end).toBeGreaterThan(start)
            expect(sectionHtml).toContain('Connect the tools you already use')

            // each cell is a logo and a name: the plugins, then the tools for later (the plugins
            // and their servers are one list since 20 Dec 2026)
            expect(landingTools.length).toBe(pluginCount + landingLater.length)
            expect(landingServers.length).toBe(pluginCount)
            expect(gridHtml.match(/<li /g)?.length).toBe(landingTools.length)
            // a logo is a drawing, or a picture for a logo with many colours
            expect(gridHtml.match(/<li [^>]*>\s*<(?:svg|img) /g)?.length).toBe(landingTools.length)
            for (const tool of landingTools) {
                expect(gridHtml).toContain(`>${asPageText(tool.title)}</span>`)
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

            // one list (decided 11 Dec 2026): no group labels, no description lines. The grid is
            // one list; the moving rows of phones are 2 rows of 2 copies
            expect(sectionHtml.match(/<ul /g)?.length).toBe(1 + 2 * 2)
            expect(sectionHtml).not.toContain('aria-label="Plugins"')
            expect(sectionHtml).not.toContain(
                asPageText(BUILT_IN_MARKETPLACE.plugins[0].description)
            )
            expect(sectionHtml).not.toContain('Add an MCP server by its address')
            // no lines between the columns (decided 11 Dec 2026)
            expect(sectionHtml).not.toContain('border-l')
            // one link under the list: the plugins page (no MCP servers link since 29 Dec 2026)
            const linksHtml = sectionHtml.slice(sectionHtml.lastIndexOf('</ul>'))
            expect(linksHtml.match(/<a href="/g)?.length).toBe(1)
            expect(linksHtml).toContain('href="/docs/plugins/"')

            // tiles like the provider logos of the pricing section (decided 12 Dec 2026):
            // no visible names, each name in the text for a screen reader and in a dark tooltip
            // with how the tool connects (T1-B), not in the slow tooltip of the browser
            expect(gridHtml.match(/<span class="sr-only"[^>]*>/g)?.length).toBe(landingTools.length)
            expect(gridHtml).not.toContain(' title="')
            expect(sectionHtml).toContain('data-logo-tip')
            // Astro writes "&" in an attribute as "&#38;" (Weights & Biases)
            const attributesHtml = gridHtml.replaceAll('&#38;', '&amp;')
            const labels = { plugin: 'Plugin', server: 'MCP server', later: 'Coming later' }
            for (const tool of landingTools) {
                expect(attributesHtml).toContain(
                    `data-tip-name="${asPageText(tool.title)}" data-tip-detail="${labels[tool.kind]}"`
                )
            }
            // the tools for later look like the others (T2-D): no mark, only the tooltip says it
            expect(gridHtml).not.toContain('Soon')
        })

        it('shows all the tools on phones in two rows that move in opposite directions', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="tools"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            const marqueeHtml = sectionHtml.slice(sectionHtml.indexOf('data-logo-marquee'))

            // phones do not show the grid (decided 12 Dec 2026, T8-A)
            expect(sectionHtml).toMatch(/class="hidden sm:grid [^"]*" data-logo-grid/)
            expect(sectionHtml).toMatch(/class="sm:hidden [^"]*" data-logo-marquee/)

            const copies = [
                ...marqueeHtml.matchAll(
                    /<ul class="logo-marquee-copy[^"]*"([^>]*)>([\s\S]*?)<\/ul>/g
                ),
            ]
            expect(copies.length).toBe(4)
            // each row: a copy with the names, then the same logos hidden from screen readers
            const named = copies.filter((copy) => !copy[1].includes('aria-hidden'))
            expect(named.length).toBe(2)
            for (const [index, copy] of copies.entries()) {
                expect(copy[1].includes('aria-hidden="true"')).toBe(index % 2 === 1)
                expect(copy[2].match(/<li /g)?.length).toBe(landingTools.length / 2)
            }
            // the names of the two rows together are all the tools, once each
            const names = named.flatMap((copy) =>
                [...copy[2].matchAll(/<span class="sr-only"[^>]*>([^<]*)<\/span>/g)].map(
                    (m) => m[1]
                )
            )
            expect(names).toEqual(landingTools.map((tool) => asPageText(tool.title)))
            // the second row moves the other way
            expect(marqueeHtml.match(/logo-marquee-track [^"]*logo-marquee-reverse/g)?.length).toBe(
                1
            )
        })

        it('shows 60 tools at all widths and 20 more only on wide screens, so each row is full', () => {
            const html = getLandingHtml()
            const start = html.indexOf('id="tools"')
            const sectionHtml = html.slice(start, html.indexOf('</section>', start))
            const gridStart = sectionHtml.indexOf('data-logo-grid')
            const tiles =
                sectionHtml
                    .slice(gridStart, sectionHtml.indexOf('</ul>', gridStart))
                    .match(/<li [^>]*>/g) ?? []
            const wideTiles = tiles.filter((tile) => /class="hidden lg:flex /.test(tile))

            // 4 rows of 15 on tablets, 4 rows of 20 on wide screens (asked for on 12 Dec 2026);
            // phones show the moving rows
            expect(sectionHtml).toContain('hidden sm:grid grid-cols-15 lg:grid-cols-20')
            expect(tiles.length).toBe(100)
            expect(wideTiles.length).toBe(10)
            expect(tiles.length - wideTiles.length).toBe(90)
            // the tiles for wide screens come last, so a smaller screen keeps its full rows
            expect(tiles.slice(-10)).toEqual(wideTiles)
            for (const tile of tiles.slice(0, 90)) {
                expect(tile).toContain('class="flex ')
            }

            expect(landingTools.length).toBe(100)
            expect(landingTools.filter((tool) => tool.wideOnly).length).toBe(10)
            expect(landingTools.slice(-10).every((tool) => tool.wideOnly)).toBe(true)
            // a tool for wide screens only is a plugin that works, with its name for a screen reader
            for (const tool of landingTools.slice(-10)) {
                expect(tool.kind).toBe('plugin')
                expect(sectionHtml).toContain(`>${asPageText(tool.title)}</span>`)
            }
        })

        it('shows the tools for later last of the tools for all widths, and keeps them out of the list of servers that work', () => {
            // the owner asked for these logos before the product connects to the tools (11 Dec 2026)
            expect(landingLater.length).toBeGreaterThan(0)
            const allWidths = landingTools.filter((tool) => !tool.wideOnly)
            expect(allWidths.slice(-landingLater.length).map((tool) => tool.title)).toEqual(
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
                // (a server of your own, like Kibana, has its address in a setting: ${KIBANA_URL})
                expect(server.via, server.title).toMatch(
                    /^(https:\/\/\S+|\$\{[A-Z_]+\}\S*|(npx|uvx|uv) \S.*)$/
                )
                expect(server.docs, server.title).toMatch(/^https:\/\/\S+$/)
            }
            const names = landingServers.map((server) => server.title)
            for (const name of [
                'Linear',
                'Stripe',
                'Supabase',
                'Datadog',
                'Cloudflare',
                'MongoDB',
                'AWS',
            ]) {
                expect(names).toContain(name)
            }
            // a sign-in in the browser (#671)
            for (const name of ['Notion', 'GitLab', 'Jira', 'Confluence', 'Sentry', 'Prisma']) {
                expect(names).toContain(name)
            }
            // their sign-in pages do not take December, or the servers are no longer maintained
            for (const name of [
                'Figma',
                'Vercel',
                'PagerDuty',
                'Atlassian',
                'Asana',
                'Razorpay',
                // HubSpot is in: its local server takes a private app token (20 Dec 2026)
                'Webflow',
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

        it('keeps a mark in toolLogos.json only for a tool of the page, as colours and plain path data or a small picture', () => {
            const marks: Record<string, { art: LogoArt }> = toolLogos as Record<
                string,
                { art: LogoArt }
            >
            const used = new Set(landingTools.map((tool) => JSON.stringify(tool.logo)))
            const colour = /^#[0-9A-F]{6}$/
            const pathData = /^[MmZzLlHhVvCcSsQqTtAa0-9 ,.e-]+$/

            expect(Object.keys(marks).length).toBeGreaterThan(0)
            for (const [key, mark] of Object.entries(marks)) {
                expect(
                    used.has(JSON.stringify(onWhite(mark.art))),
                    `the mark "${key}" is not on the page`
                ).toBe(true)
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
                } else if (mark.art.kind === 'image') {
                    // a mark with many colours or a gradient, from the Devin marketplace (MIT)
                    expect(mark.art.src).toMatch(/^data:image\/(png|webp|svg\+xml);base64,/)
                    expect(mark.art.src.length, key).toBeLessThan(40_000)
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
            expect(sectionHtml).toContain('href="/docs/changelog/"')

            expect(rows.length).toBe(5)
            expect(sectionHtml.match(/href="\/docs\/changelog\/#v/g)?.length).toBe(rows.length)
            for (const row of rows) {
                expect(sectionHtml).toContain(`href="/docs/changelog/#v${row.version}"`)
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

        it('sends a signed-in visitor from the home page to the app, unless ?home asks for the page', () => {
            const html = getLandingHtml()
            const script = html.match(/<script data-astro-rerun>([\s\S]*?)<\/script>/)?.[1] ?? ''
            // in the head, so it runs before the page draws
            expect(html.indexOf('december_logged_in')).toBeGreaterThan(0)
            expect(html.indexOf('december_logged_in')).toBeLessThan(html.indexOf('</head>'))

            const run = (cookie: string, search: string, stored: Record<string, string> = {}) => {
                const replaced: string[] = []
                const storage = {
                    getItem: (key: string) => stored[key] ?? null,
                    setItem: (key: string, value: string) => {
                        stored[key] = value
                    },
                }
                new Function('location', 'document', 'sessionStorage', script)(
                    { search, replace: (url: string) => replaced.push(url) },
                    { cookie },
                    storage
                )
                return { replaced, stored }
            }

            // ?from=site: with a cookie that outlived the session, the app sends the visitor back
            expect(run('a=1; december_logged_in=1', '').replaced).toEqual([
                'https://app.trydecember.com/?from=site',
            ])
            expect(run('', '').replaced).toEqual([])
            expect(run('december_logged_in=0', '').replaced).toEqual([])
            // ?home shows the page, and the rest of the tab's visit stays on the site
            const withHome = run('december_logged_in=1', '?home')
            expect(withHome.replaced).toEqual([])
            expect(withHome.stored['december-show-home']).toBe('1')
            expect(run('december_logged_in=1', '', { 'december-show-home': '1' }).replaced).toEqual(
                []
            )

            // only the home page moves: the docs, blog and legal pages do not
            for (const page of ['docs/index.html', 'blog/index.html', 'privacy/index.html']) {
                expect(readFileSync(join(distDir, page), 'utf-8')).not.toContain(
                    'december_logged_in'
                )
            }
        })

        it('answers five questions in the FAQ, the last one about privacy and training, and gives the same list to search engines', () => {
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

            // 22 Dec 2026: five questions; the training answer is part of the privacy one
            expect(landingFaq.length).toBe(5)
            expect(landingFaq.at(-1)?.question).toBe('Does my code leave my machine?')
            for (const entry of landingFaq) {
                expect(faqHtml).toContain(asPageText(entry.question))
            }
            expect(faqHtml).toContain('>05<')
            expect(faqHtml).not.toContain('>06<')
            expect(faqHtml).toContain(
                'December does not use your code, your prompts, or your repositories to train models.'
            )
            // the structured data has the same questions in the same order
            expect(faqPage?.mainEntity.map((item: Record<string, any>) => item.name)).toEqual(
                landingFaq.map((entry) => entry.question)
            )
            // the privacy page makes the same promise
            const privacyHtml = readFileSync(join(distDir, 'privacy/index.html'), 'utf-8')
            expect(privacyHtml).toContain('We do not train on your code')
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
            // only the name and the links: the full person data is on /me (issue 675)
            expect(organization?.founder).toEqual({
                '@type': 'Person',
                '@id': 'https://trydecember.com/me/#person',
                name: 'Chetan Sonawane',
                url: 'https://trydecember.com/me/',
            })
            expect(application?.author).toEqual({ '@id': organizationId })
            expect(application?.creator).toEqual({ '@id': organizationId })
            expect(application?.publisher).toEqual({ '@id': organizationId })
            expect(graph.some((node) => node['@type'] === 'Person')).toBe(false)
            const me = readFileSync(join(distDir, 'me/index.html'), 'utf-8')
            expect(me).toContain('"@id":"https://trydecember.com/me/#person"')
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

            // D7-A (12 Dec 2026): "All pages" with no grey line, and no "(60s)" claim
            expect(html).toContain('All pages')
            expect(html).not.toContain('Documentation Directory')
            expect(html).not.toContain('(60s)')
            expect(html).toContain('href="/docs/quickstart/"')
            expect(html).toContain('href="/docs/architecture/"')
            expect(html).toContain('href="/docs/agent-loop/"')
            expect(html).toContain('href="/docs/checkpoints/"')
            expect(html).toContain('href="/docs/computer/"')
            expect(html).toContain('href="/docs/cli/"')
            expect(html).toContain('href="/docs/slash-commands/"')
            expect(html).toContain('href="/docs/prompting/"')
            expect(html).toContain('href="/docs/integrations/"')
            expect(html).toContain('href="/docs/security/"')
        })
    })

    describe('docs subpages (e.g. quickstart, architecture, cli)', () => {
        const subpages = [
            // D5-A (12 Dec 2026): short titles in sentence case, the same as the page list
            { slug: 'quickstart', title: 'Quickstart' },
            { slug: 'architecture', title: 'System architecture' },
            { slug: 'cli', title: 'CLI reference' },
            { slug: 'agent-loop', title: 'Agent loop' },
            { slug: 'checkpoints', title: 'Git checkpoints' },
            { slug: 'worktrees', title: 'Git worktrees' },
            { slug: 'artifacts', title: 'Plans and artifacts' },
            { slug: 'computer', title: 'Agent computer' },
            { slug: 'slash-commands', title: 'Slash commands' },
            { slug: 'memory', title: 'Project rules and /learn' },
            { slug: 'prompting', title: 'Prompting guide' },
            { slug: 'mcp', title: 'MCP servers' },
            { slug: 'integrations', title: 'Model providers and your own keys' },
            { slug: 'github-app', title: 'GitHub App' },
            { slug: 'security', title: 'Security' },
        ]

        for (const { slug, title } of subpages) {
            it(`subpage ${slug} renders breadcrumbs, title, and linear navigation`, () => {
                const html = readFileSync(join(distDir, `docs/${slug}/index.html`), 'utf-8')

                // Breadcrumbs
                expect(html).toContain('href="/docs/"')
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

    describe('docs round of 12 Dec 2026 (subpages review)', () => {
        const docsDir = join(distDir, 'docs')
        const subpageSlugs = readdirSync(docsDir).filter(
            // previews is the redirect to computer (20 Dec 2026), not a page
            (name) =>
                name !== 'changelog' &&
                name !== 'previews' &&
                existsSync(join(docsDir, name, 'index.html'))
        )

        it('D1-A: every docs page has the page list at the left and a Pages row for phones, with the open page marked', () => {
            expect(subpageSlugs.length).toBe(21)
            for (const slug of subpageSlugs) {
                const html = readFileSync(join(docsDir, slug, 'index.html'), 'utf-8')
                expect(html).toContain('aria-label="Docs pages"')
                expect(html).toContain('<details class="docs-pages')
                // marked once in the list at the left and once in the Pages row
                expect(html.split(`href="/docs/${slug}/" aria-current="page"`).length - 1).toBe(2)
            }
            // the docs home has its own "All pages" grid instead
            const home = readFileSync(join(docsDir, 'index.html'), 'utf-8')
            expect(home).not.toContain('aria-label="Docs pages"')
        })

        it('D2-A + D4-A: no page repeats its grey line, and the install command is a plain code box', () => {
            for (const slug of ['', ...subpageSlugs]) {
                const html = readFileSync(join(docsDir, slug, 'index.html'), 'utf-8')
                expect(html).not.toMatch(/<p>This page (helps|tells|lists)/)
                // the docs home has the install command in its terminal card (29 Dec 2026)
                expect(html.includes('data-install-cmd')).toBe(slug === '')
                // links are black on the light blue mark, not underlined (29 Dec 2026)
                expect(html).not.toContain('underline decoration-')
                // only the docs home has pictures of the product (decided 29 Dec 2026)
                expect(html.includes('December running in a terminal')).toBe(slug === '')
                expect(html.includes('/illustrations/web-app.webp')).toBe(slug === '')
                expect(html).not.toContain('data-steps-window')
            }
            const quickstart = readFileSync(join(docsDir, 'quickstart', 'index.html'), 'utf-8')
            expect(quickstart).toMatch(
                /<pre class="astro-code[^>]*data-language="bash"><code><span class="line cmd-line"><span[^>]*>npm <\/span><span[^>]*>install<\/span><span style="color:#87B2F4"> -g<\/span><span[^>]*> @trydecember\/cli<\/span>/
            )
        })

        it('lists every skill of the product on the All skills page, under its plugin (issue 675)', () => {
            const html = readFileSync(join(docsDir, 'all-skills', 'index.html'), 'utf-8')
            const markdown = readFileSync(join(docsDir, 'all-skills.md'), 'utf-8')
            const plugins = BUILT_IN_MARKETPLACE.plugins.filter((plugin) => plugin.skills?.length)
            const pluginSkills = plugins.flatMap((plugin) => plugin.skills!)
            expect(html.match(/<tr[ >]/g)!.length).toBe(
                pluginSkills.length + CORE_SKILLS.length + plugins.length + 1
            )
            expect(html).toContain(`There are ${pluginSkills.length + CORE_SKILLS.length} skills.`)
            for (const plugin of plugins) {
                const start = html.indexOf(`<h3 id="${plugin.name}"`)
                expect(start, plugin.name).toBeGreaterThan(0)
                const group = html.slice(start, html.indexOf('</table>', start))
                expect(group).toContain(`december plugin install ${plugin.name}`)
                expect(html).toContain(`href="#${plugin.name}"`)
                for (const skill of plugin.skills!) {
                    expect(group, skill.name).toContain(`>${skill.name}</code>`)
                    expect(markdown).toContain(`[\`${skill.name}\`](https://github.com/`)
                }
                const repo = plugin.remote?.repo ?? plugin.skills!.find((skill) => skill.from)?.from
                if (repo)
                    expect(group).toMatch(new RegExp(`from <a href="https://github.com/${repo}"`))
            }
            // house style: the texts of other teams come without em dashes
            expect(markdown).not.toContain('\u2014')
        })

        it('D6-A: tables stack on phones, and wide tables label each cell', () => {
            const html = readFileSync(join(docsDir, 'cli', 'index.html'), 'utf-8')
            // the script (minified in the page) sets the labels; the stacked rows are in the docs css
            expect(html).toContain('"is-wide"')
            expect(html).toContain('"data-label"')
            const css = readdirSync(join(distDir, '_astro'))
                .filter((name) => name.endsWith('.css'))
                .map((name) => readFileSync(join(distDir, '_astro', name), 'utf-8'))
                .join('')
            expect(css).toContain('attr(data-label)')
        })

        it('D8-A: the changelog shows the newest 10 releases and links to the older ones on GitHub', () => {
            const html = readFileSync(join(docsDir, 'changelog', 'index.html'), 'utf-8')
            const shownCount = (html.match(/<section id="v/g) ?? []).length
            expect(shownCount).toBeGreaterThanOrEqual(10)
            expect(shownCount).toBeLessThan(releases.length)
            const older = releases.filter((release) => !release.isUnreleased).length - shownCount
            expect(html).toContain(`${older} older versions on GitHub`)
            // every release that "Recently shipped" links to is still on the page
            for (const row of recentHeadlines.slice(0, 5))
                expect(html).toContain(`id="v${row.version}"`)
        })

        it('S2-A: footer links to our own pages open a new tab only from the landing page', () => {
            const landing = readFileSync(join(distDir, 'index.html'), 'utf-8')
            expect(landing).toContain('href="/privacy/" target="_blank"')
            for (const page of ['docs/quickstart', 'privacy', 'contact']) {
                const html = readFileSync(join(distDir, page, 'index.html'), 'utf-8')
                expect(html).toContain('href="/privacy/"')
                expect(html).not.toContain('href="/privacy/" target="_blank"')
                expect(html).not.toContain('href="/me/" target="_blank"')
            }
        })

        it('S3-A: the /me icons have a 32px tap area on phones', () => {
            const html = readFileSync(join(distDir, 'me', 'index.html'), 'utf-8')
            expect(
                (
                    html.match(
                        /p-0\.5 max-sm:inline-flex max-sm:items-center max-sm:justify-center max-sm:size-8 max-sm:-my-1\.5/g
                    ) ?? []
                ).length
            ).toBe(5)
        })
    })

    describe('legal pages (privacy & terms)', () => {
        it('L3 (12 Dec 2026): privacy and terms say what the code does', () => {
            const privacy = readFileSync(join(distDir, 'privacy/index.html'), 'utf-8')
            // the CLI keeps keys on the computer, so "encrypted" is only said of December Cloud
            expect(privacy).toContain('December Cloud stores your AI provider keys')
            expect(privacy).not.toContain('never accessible to staff')
            expect(privacy).not.toContain('profile picture')
            for (const service of [
                'AWS',
                'E2B',
                'Resend',
                'Razorpay',
                'Cloudflare',
                'Langfuse',
                'DuckDuckGo',
            ]) {
                expect(privacy).toContain(`<strong>${service}</strong>`)
            }
            expect(privacy).not.toContain('Buttondown')
            expect(privacy).toContain(
                'If you asked for free credits, December keeps your email address'
            )
            expect(privacy).toContain('December uses cookies only to keep you signed in.')
            const terms = readFileSync(join(distDir, 'terms/index.html'), 'utf-8')
            expect(terms).toContain('December credits pay for Anthropic (Claude) models only')
        })

        it('terms, refund, the docs and llms.txt say that a credit payment has a 5% fee (#668)', () => {
            const fee =
                'December adds a 5% fee to each credit payment, so $10 of credits costs $10.50.'
            const terms = readFileSync(join(distDir, 'terms/index.html'), 'utf-8')
            expect(terms).toContain(fee)
            expect(terms).toContain(
                'A refund of a duplicate or failed payment includes the 5% fee.'
            )
            const refund = readFileSync(join(distDir, 'refund/index.html'), 'utf-8')
            expect(refund).toContain(fee)
            expect(refund).toContain('The refund includes the 5% fee.')
            const docs = readFileSync(join(distDir, 'docs/integrations/index.html'), 'utf-8')
            expect(docs).toContain(fee)
            expect(readFileSync(join(distDir, 'llms.txt'), 'utf-8')).toContain(fee)
        })

        it('privacy page renders policy sections and security contact', () => {
            const html = readFileSync(join(distDir, 'privacy/index.html'), 'utf-8')
            // the blog has no email sign-up (removed 29 Dec 2026)
            expect(html).not.toContain('Blog email updates')

            expect(html).toContain('Privacy policy')
            expect(html).toContain('team@trydecember.com')
            expect(html).toContain('href="/terms/"')
        })

        it('terms page renders terms sections and contact information', () => {
            const html = readFileSync(join(distDir, 'terms/index.html'), 'utf-8')

            expect(html).toContain('Terms of service')
            expect(html).toContain('team@trydecember.com')
            expect(html).toContain('href="/privacy/"')
        })

        // L1-A, L2-A, L4-A (12 Dec 2026): a date line, sentence case headings, no "legal" crumb
        // the date of the last change to the text: privacy and terms were checked against the code (L3)
        const lastUpdated: Record<string, string> = {
            privacy: '29 December 2026',
            terms: '26 December 2026',
            refund: '25 December 2026',
        }
        for (const page of ['privacy', 'terms', 'refund']) {
            it(`${page} page has a last updated date, sentence case headings and a short breadcrumb`, () => {
                const html = readFileSync(join(distDir, `${page}/index.html`), 'utf-8')
                expect(html).toContain(`Last updated ${lastUpdated[page]}`)
                expect(html).not.toContain('>legal<')
                const headings = [...html.matchAll(/<h[12][^>]*>\s*([^<]+?)\s*<\/h[12]>/g)].map(
                    (m) => m[1]
                )
                expect(headings.length).toBeGreaterThan(3)
                for (const heading of headings) {
                    // after the first word, only names keep a capital letter
                    const words = heading.split(' ').slice(1)
                    for (const word of words) {
                        if (/^[A-Z]/.test(word))
                            expect(['December', 'Google', 'API', 'AI']).toContain(word)
                    }
                }
            })
        }
    })

    describe('blog post pages (blog/*/index.html)', () => {
        it('render like /me: no site header, footer or scroll marks, back link, lowercase title, date, no read time, own canonical url', () => {
            const html = readFileSync(join(distDir, 'blog/context-rot/index.html'), 'utf-8')

            expect(html).not.toContain('<header class="relative top-auto')
            expect(html).not.toContain('<footer')
            // "back" link to the post list, same tab
            expect(html).toMatch(/<a href="\/me\/#blog" class="[^"]*">[\s\S]*?back\s*<\/a>/)
            expect(html).not.toMatch(/<a href="\/me\/#blog"[^>]*target="_blank"/)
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
                '<link rel="canonical" href="https://trydecember.com/blog/context-rot/"'
            )
        })

        it('have no links to other posts at the bottom', () => {
            const html = readFileSync(
                join(distDir, 'blog/self-improving-agents/index.html'),
                'utf-8'
            )
            expect(html).not.toContain('aria-label="Other posts"')
            expect(html).not.toContain('href="/blog/context-rot/"')
        })

        it('keep links to own posts in the same tab', () => {
            const html = readFileSync(join(distDir, 'blog/agent-memory/index.html'), 'utf-8')
            expect(html).toContain('<a href="/blog/context-rot/">')
            expect(html).toMatch(/<a href="https:\/\/www\.anthropic\.com[^"]*" target="_blank"/)
        })

        it('have no email sign-up (removed 29 Dec 2026), and the feed is still there', () => {
            const html = readFileSync(join(distDir, 'blog/sent-folder/index.html'), 'utf-8')
            expect(html).not.toMatch(/buttondown|subscribe/i)
            expect(html).toContain('href="/rss.xml"')
            expect(existsSync(join(distDir, 'rss.xml'))).toBe(true)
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
            expect(html).toContain('href="/blog/self-improving-agents/"')
            expect(html).not.toContain('how-to-build-tools-for-ai-agents')
            expect(html).toContain('href="/blog/context-rot/"')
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
            ].map((slug) => html.indexOf(`href="/blog/${slug}/"`))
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
            expect(html).not.toContain('href="/blog/"')
            expect(html).toContain('mailto:chetan@trydecember.com')
            // Minimal: Header and footer should be hidden
            expect(html).not.toContain('<footer')
        })
    })

    describe('the full provider list in the docs', () => {
        it('lists every provider that takes your own key, with its name for december key', () => {
            const html = readFileSync(join(distDir, 'docs/integrations/index.html'), 'utf-8')
            expect(html).toContain('id="all-providers"')
            expect(html).toContain(`December works with ${byokProviders.length} providers.`)
            const listStart = html.indexOf('id="all-providers"')
            const listHtml = html.slice(listStart, html.indexOf('</table>', listStart))
            expect(listHtml.match(/<tr>/g)?.length).toBe(byokProviders.length + 1)
            for (const provider of byokProviders) {
                expect(listHtml).toContain(
                    `<td>${asPageText(provider.name)}</td><td><code>${provider.id}</code></td>`
                )
            }
        })
    })
})
