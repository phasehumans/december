import { execSync } from 'child_process'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { beforeAll, describe, expect, it } from 'bun:test'

import {
    isCommitNoise,
    parseChangelog,
    releaseCount,
    releases,
    shortDate,
    siteWords,
} from '../src/lib/changelog'
import { docCategories } from '../src/lib/docs-nav'
import { coreSkillList, shortText, skillSections } from '../src/lib/skill-list'

// UI polish review, round 2 (26 Dec 2026): the pages that are not the landing page (D1 to D20)
describe('docs, changelog, blog, status and legal pages: round 2 of the UI polish review', () => {
    const root = join(__dirname, '..')
    const distDir = join(root, 'dist')
    const source = (file: string) => readFileSync(join(root, 'src', file), 'utf-8')
    const page = (path: string) => readFileSync(join(distDir, path, 'index.html'), 'utf-8')
    const docsSlugs = docCategories.flatMap((group) => group.items.map((item) => item.slug))

    beforeAll(() => {
        if (!existsSync(distDir) || !existsSync(join(distDir, 'index.html'))) {
            execSync('bun run build', { cwd: root, stdio: 'pipe' })
        }
    })

    describe('D5: the changelog page has no commit noise and uses the words of the site', () => {
        const markdown = [
            '## [0.4.29] - 2026-12-26',
            '',
            '### Features',
            '',
            '- _(sandbox)_ Track the sandbox desktop scripts',
            '- Free credit requests, admin page and sandbox limits for december cloud (#12)',
            '- Sandboxes stop when idle',
            '',
            '### Documentation',
            '',
            '- _(docs)_ Better google results, no open source wording',
            '- Open-source badge',
            '',
            '### Miscellaneous Tasks',
            '',
            '- Release commits authored by trydecember[bot]',
            '- Merge origin/main',
            '- _(release)_ V0.4.29',
            '',
            '## [0.4.28] - 2026-12-25',
            '',
            '### Miscellaneous Tasks',
            '',
            '- _(release)_ V0.4.28',
            '',
            '## [unreleased]',
            '',
        ].join('\n')

        it('knows a release commit and a merge of main, and keeps a real row about releases', () => {
            expect(isCommitNoise('release', 'V0.4.28')).toBe(true)
            expect(isCommitNoise('release', 'v0.4.28')).toBe(true)
            expect(isCommitNoise(undefined, 'Merge origin/main')).toBe(true)
            expect(isCommitNoise(undefined, "Merge branch 'main' into fix")).toBe(true)
            expect(isCommitNoise(undefined, 'Release commits authored by trydecember[bot]')).toBe(
                false
            )
            expect(isCommitNoise('release', 'Ask for a headline')).toBe(false)
            expect(isCommitNoise('auth', 'Db migrations fix and merge device flow')).toBe(false)
        })

        it('changes "sandbox" to "computer" and leaves out a part that says "open source"', () => {
            expect(siteWords('Track the sandbox desktop scripts')).toBe(
                'Track the computer desktop scripts'
            )
            expect(siteWords('Sandboxes stop when idle')).toBe('Computers stop when idle')
            expect(siteWords('sandbox')).toBe('computer')
            expect(siteWords('Better google results, no open source wording')).toBe(
                'Better google results'
            )
            expect(siteWords('Open-source badge')).toBe('')
            // other words stay
            expect(siteWords('Enforce sandboxing and tasks mode')).toBe(
                'Enforce sandboxing and tasks mode'
            )
        })

        it('parses a changelog without the noise rows, with the words of the site', () => {
            const parsed = parseChangelog(markdown)
            const newest = parsed[0]
            const rows = newest.sections.flatMap((section) => section.items)
            expect(rows.map((row) => row.text)).toEqual([
                'Track the computer desktop scripts',
                'Free credit requests, admin page and computer limits for december cloud',
                'Computers stop when idle',
                'Better google results',
                'Release commits authored by trydecember[bot]',
            ])
            expect(rows[0].scope).toBe('computer')
            expect(rows[1].pr).toBe('12')
            expect(rows[3].scope).toBe('docs')
        })

        it('keeps a release whose only commit was the release commit, and drops an empty "unreleased"', () => {
            const parsed = parseChangelog(markdown)
            expect(parsed.map((release) => release.version)).toEqual(['0.4.29', '0.4.28'])
            expect(parsed[1].sections).toEqual([])
        })

        it('does not change the number of releases that the landing page shows', () => {
            const changelog = readFileSync(join(root, '../../CHANGELOG.md'), 'utf-8')
            const versions = changelog.match(/^## \[\d[^\]]*\]/gm) ?? []
            expect(versions.length).toBeGreaterThan(0)
            expect(releaseCount).toBe(versions.length)
        })

        it('has the same rules in cliff.toml, so the next CHANGELOG.md comes without the rows', () => {
            const cliff = readFileSync(join(root, '../../cliff.toml'), 'utf-8')
            // the release commit keeps a group (the release stays in the file) and the template leaves the group out
            expect(cliff).toContain(
                '{ message = "^chore\\\\(release\\\\)", group = "<!-- 11 -->Release commit" }'
            )
            expect(cliff).toContain(
                '{% if group is containing("Release commit") %}{% continue %}{% endif %}'
            )
            expect(cliff).toContain('{ message = "^chore: merge ", skip = true }')
        })

        it('shows no noise row and no word that the site does not use', () => {
            const html = page('docs/changelog')
            const rows = [
                ...html.matchAll(/<li class="flex items-start gap-2\.5">([\s\S]*?)<\/li>/g),
            ].map((match) => match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
            expect(rows.length).toBeGreaterThan(20)
            for (const row of rows) {
                expect(row).not.toMatch(/release V\d|Merge origin\/main/)
                expect(row).not.toMatch(/sandbox(es)?\b|open[- ]source/i)
            }
        })
    })

    describe('D15: the changelog page uses the date format and the labels of the site', () => {
        it('writes a date as "26 Dec 2026" and leaves other text as it is', () => {
            expect(shortDate('2026-12-26')).toBe('26 Dec 2026')
            expect(shortDate('2026-06-04')).toBe('4 Jun 2026')
            expect(shortDate('Upcoming')).toBe('Upcoming')
            expect(shortDate('')).toBe('')
        })

        it('shows that format, "View on GitHub" and a back link with a back arrow', () => {
            const html = page('docs/changelog')
            const newest = releases.find((release) => !release.isUnreleased)!
            expect(html).toContain(shortDate(newest.date))
            expect(html).not.toMatch(
                /<span class="font-mono text-xs text-\[#64748b\]">\s*\d{4}-\d{2}-\d{2}/
            )
            expect(html).toContain('View on GitHub')
            expect(html).not.toContain('view on github')
            expect(html).toContain('<span>← Docs overview</span>')
            expect(html).not.toContain('Back to Documentation')
            // the landing page uses the same function
            expect(source('components/ShippedSection.astro')).toContain(
                "import { firstReleaseDate, recentHeadlines, releaseCount, shortDate } from '../lib/changelog';"
            )
        })
    })

    describe('D9: the breadcrumb brackets mark the open page', () => {
        it('on a docs page, on the docs home and on the changelog', () => {
            for (const slug of docsSlugs) {
                const crumb = page(`docs/${slug}`).match(
                    /<nav class="flex items-center flex-wrap font-mono[\s\S]*?<\/nav>/
                )![0]
                expect(crumb).toMatch(/<a href="\/docs\/"[^>]*>docs<\/a>/)
                expect(crumb).toContain(`>[${slug}]</span>`)
                expect(crumb).not.toContain('[docs]')
            }
            expect(page('docs')).toContain('>[docs]</span>')
            const changelog = page('docs/changelog')
            expect(changelog).toMatch(/<a href="\/docs\/"[^>]*>docs<\/a>/)
            expect(changelog).toContain('>[changelog]</span>')
        })
    })

    describe('D10 to D14: docs text', () => {
        const mdx = (slug: string) => source(`pages/docs/${slug}.mdx`)

        it('D10: a link that names a docs page uses the title of that page', () => {
            const titles = new Map(
                docCategories.flatMap((group) => group.items.map((item) => [item.slug, item.label]))
            )
            const old = [
                'Project Rules & /learn',
                'Session Artifacts & Planning',
                'Plugins & Marketplaces',
                'Git Checkpoints',
                'Slash Commands',
                'Skills & Playbooks',
                'Model Context Protocol (MCP)',
            ]
            for (const slug of docsSlugs) {
                const text = mdx(slug)
                for (const title of old)
                    expect(text.includes(`[${title}](/docs/`), `${slug}: ${title}`).toBe(false)
                // "See [Title](/docs/slug/)." and "read [Title](/docs/slug/)": the name of the page
                for (const match of text.matchAll(
                    /(?:See|read) \[([^\]]+)\]\(\/docs\/([a-z-]+)\/\)/g
                )) {
                    if (match[2] === 'mcp' && match[1] === 'MCP') continue
                    expect(match[1], `${slug} -> ${match[2]}`).toBe(titles.get(match[2])!)
                }
            }
        })

        it('D11: headings are in sentence case, and no heading only repeats the page title', () => {
            const names = [
                'December',
                'December Cloud',
                'CLI',
                'API',
                'MCP',
                'GitHub',
                'AGENTS.md',
                'BYOK',
            ]
            for (const slug of docsSlugs) {
                const text = mdx(slug).replace(/```[\s\S]*?```/g, '')
                const headings = [...text.matchAll(/^#{2,4} (.+)$/gm)].map((match) => match[1])
                for (const heading of headings) {
                    const words = heading
                        .replace(/`[^`]*`/g, '')
                        .replace(/\([^)]*\)/g, '')
                        .replace(/^\d+\. /, '')
                        .split(/\s+/)
                        .slice(1)
                    for (const word of words) {
                        if (!/^[A-Z][a-z]/.test(word)) continue
                        const isName =
                            names.some((name) => name.split(' ').includes(word)) ||
                            // a name from another team or a person ("Matt Pocock's skills")
                            slug === 'all-skills'
                        expect(isName, `${slug}: "${heading}"`).toBe(true)
                    }
                }
            }
            expect(mdx('prompting')).not.toContain('Effective Prompting Strategies')
            expect(mdx('security')).not.toContain('Security & Privacy Model')
        })

        it('D12: the cards of the docs home use plain lines', () => {
            const html = page('docs')
            for (const old of [
                'isolated cloud sandboxes',
                'Automatic restore points',
                'risky experiments',
                'specialized workflows',
                'great results',
                'zero markup',
            ]) {
                expect(html).not.toContain(old)
            }
            expect(html).toContain(
                'How the CLI, December Cloud, and the agent computer work together.'
            )
            for (const item of docCategories.flatMap((group) => group.items)) {
                expect(item.desc).not.toMatch(/sandbox/i)
                expect(item.desc.endsWith('.')).toBe(true)
            }
        })

        it('D13: the machine of the reader is "your own machine", not a computer', () => {
            for (const slug of docsSlugs) {
                expect(mdx(slug), slug).not.toContain('on your computer')
            }
            expect(mdx('integrations')).toContain('on your own machine.')
            expect(mdx('memory')).toContain('every project on your own machine.')
            expect(mdx('cli')).toContain('If `rg` is not on your own machine,')
            expect(mdx('cli')).toContain('from other CLIs on your own machine.')
            // "this computer" is the computer of the agent
            expect(mdx('architecture')).toContain('run on this computer, not on your own machine.')
        })

        it('D14: full stops in the settings tables, a link with words, and a table for the two places of a worktree', () => {
            const rows = mdx('configuration')
                .split('\n')
                .filter((line) => /^\| `/.test(line))
            expect(rows.length).toBe(16)
            for (const row of rows) {
                const cells = row.split(/(?<!\\)\|/).map((cell) => cell.trim())
                expect(cells[cells.length - 2], row).toMatch(/\.$/)
            }
            expect(mdx('troubleshooting')).toContain('[see the changelog](/docs/changelog/)')
            expect(mdx('troubleshooting')).not.toContain('[/docs/changelog]')
            const worktrees = page('docs/worktrees')
            expect(worktrees).not.toContain('───')
            expect(worktrees).toMatch(/<td[^>]*>Your working folder<\/td>/)
            expect(worktrees).toMatch(/<td[^>]*>December(&#39;|'|’)s worktree<\/td>/)
        })
    })

    describe('D20: the all-skills page and the Pages row', () => {
        it('cuts a long description before a joining word', () => {
            const long =
                'Shared vocabulary for designing deep modules that hide much behind a small interface, with words for seams and depth, to use when the user wants to design or improve the interface of a module, find deepening opportunities, or make the code easy to test'
            expect(long.length).toBeGreaterThan(220)
            const cut = shortText(`${long.slice(0, 213)}, or ${long.slice(213)}`)
            expect(cut.endsWith('...')).toBe(true)
            expect(cut).not.toMatch(/(,|\b(and|or|but|nor))\.\.\.$/i)
            const all = [
                ...coreSkillList,
                ...skillSections.flatMap((section) =>
                    section.groups.flatMap((group) => group.skills)
                ),
            ]
            expect(all.length).toBeGreaterThan(50)
            for (const skill of all) {
                expect(skill.text, skill.name).not.toMatch(/(,|\b(and|or|but|nor))\.\.\.$/i)
                expect(skill.text.length).toBeLessThanOrEqual(220)
            }
        })

        it('keeps the page name of the Pages row on one line', () => {
            const html = page('docs/integrations')
            expect(html).toContain(
                '<span class="truncate">Model providers and your own keys</span>'
            )
        })
    })

    describe('layout and style (D1, D2, D3, D4, D6, D7, D8, D16, D17, D18, D19)', () => {
        const css = () =>
            readdirSync(join(distDir, '_astro'))
                .filter((name) => name.endsWith('.css'))
                .map((name) => readFileSync(join(distDir, '_astro', name), 'utf-8'))
                .join('')

        it('D1: the legal pages, contact and 404 stop their text at 720px', () => {
            for (const name of ['privacy', 'terms', 'refund', 'contact']) {
                const html = page(name)
                expect(html).toContain('<header class="mb-8 max-w-[720px] min-w-0">')
                expect(html).not.toContain('max-w-3xl')
            }
            expect(source('styles/global.css')).toMatch(
                /\.docs-prose > section > :where\(p, ul, ol, h2, h3, h4\) \{\s*max-width: 720px;/
            )
        })

        it('D2 + D3 + D7 + D17: table commands on one line, closed code chips, space above a linked heading, a ring on the copy button', () => {
            const layout = source('layouts/DocsLayout.astro')
            // the rule is not inside the phone media query any more
            const phones = layout.slice(
                layout.indexOf('@media (max-width: 639px) {\n    .docs-prose table,')
            )
            expect(layout).toMatch(
                /\.docs-prose table:not\(\.skill-table\) td:first-child code \{\s*white-space: nowrap;/
            )
            expect(phones).not.toMatch(/td:first-child code \{\s*white-space: nowrap;/)
            expect(layout).toMatch(
                /\.code-copy-btn:focus-visible \{\s*outline: 2px solid #87b2f4;\s*outline-offset: 2px;/
            )
            expect(layout).toMatch(
                /\.code-copy-btn::before \{\s*content: '';\s*position: absolute;\s*inset: -6px;/
            )
            const built = css()
            expect(built).toContain('box-decoration-break:clone')
            expect(built).toContain('scroll-margin-top:24px')
        })

        it('D4: the browser scrollbar hides only where the ruler shows', () => {
            const global = source('styles/global.css')
            expect(global).toMatch(
                /@media \(min-width: 1024px\) \{\s*html:has\(#custom-scrollbar-root\) \{\s*scrollbar-width: none;/
            )
            expect(global).not.toMatch(
                /@media \(min-width: 768px\) \{\s*html \{\s*scrollbar-width: none;/
            )
            // the ruler shows from 1024px (lg), and these pages have none
            expect(source('components/CustomScrollbar.astro')).toMatch(
                /id="custom-scrollbar-root"\s*class="[^"]*hidden lg:flex/
            )
            for (const path of ['blog/context-rot', 'me', 'status']) {
                expect(page(path)).not.toContain('custom-scrollbar-root')
            }
            expect(page('docs/cli')).toContain('custom-scrollbar-root')
        })

        it('D6: the docs page list scrolls to the open page', () => {
            const layout = source('layouts/DocsLayout.astro')
            expect(layout).toContain(
                'list.scrollTop = open.offsetTop - (list.clientHeight - open.offsetHeight) / 2;'
            )
            const init = layout.slice(layout.indexOf('function initDocsScripts()'))
            expect(init.slice(0, init.indexOf('}'))).toContain('showOpenDocsPage();')
        })

        it('D8: the subscribe box is 16px and 40px on phones, and clears after Subscribe', () => {
            const html = page('blog/context-rot')
            const input = html.match(/<input id="blog-subscribe-email"[^>]*>/)![0]
            expect(input).toContain(' h-10 sm:h-auto ')
            expect(input).toContain(' text-base sm:text-[13px] ')
            expect(html).toContain('data-blog-subscribe')
            const script = source('components/BlogSubscribe.astro')
            const handler = script.slice(script.indexOf("form.addEventListener('submit'"))
            // after the browser reads the form, not before
            expect(handler).toMatch(/setTimeout\(\(\) => \{\s*email\.value = '';\s*\}, 0\);/)
        })

        it('D16: the foot links of the legal pages stay in the tab and use sentence case', () => {
            const names: Record<string, string[]> = {
                privacy: ['Terms of service'],
                refund: ['Terms of service'],
                terms: ['Privacy policy', 'Refund policy', 'Contact'],
            }
            for (const [name, links] of Object.entries(names)) {
                const html = page(name)
                const foot = html.slice(html.indexOf('Questions?'), html.indexOf('</article>'))
                for (const link of links) expect(foot).toContain(`<span>${link}</span>`)
                expect(foot).not.toMatch(
                    /href="\/(terms|privacy|refund|contact)\/"[^>]*target="_blank"/
                )
                expect(foot).not.toMatch(/Terms of Service|Privacy Policy|Refund Policy/)
            }
            expect(page('contact')).toContain(
                '<a href="/refund/">Refund and cancellation policy</a>'
            )
        })

        it('D18: the status page labels, the maintenance dot, the scroll and the tab title', () => {
            const status = source('pages/status.astro')
            expect(status).toContain(
                '<div class="mt-1.5 flex justify-between text-[11px] text-[#888888]">'
            )
            expect(status).not.toContain('#5C5C5C')
            // the dot of a service under maintenance has the colour of a maintenance day bar
            expect(status).toMatch(
                /\[data-state='maintenance'\] \.status-dot \{\s*background: #60a5fa;/
            )
            expect(status).toContain("maintenance: '#60a5fa',")
            // the content has auto margins: a low window scrolls to the whole logo
            const shell = status.match(/<div class="status-shell[^"]*">\s*<div class="[^"]*">/)![0]
            expect(shell).not.toContain('justify-center')
            expect(shell).toContain('my-auto')
            expect(status).toContain('document.title = `${text} | December`;')
            expect(status).not.toContain('· December')
        })

        it('D19: no 11px text on phones for dates, the subscribe line, the pricing chips and list labels', () => {
            for (const path of ['me', 'blog/context-rot']) {
                expect(page(path)).not.toContain('text-[11px] sm:text-xs')
            }
            expect(page('me')).toMatch(/<time datetime="[^"]+" class="[^"]*font-mono text-xs /)
            expect(page('blog/context-rot')).toMatch(
                /<time datetime="[^"]+" class="mt-1 font-mono text-xs /
            )
            expect(page('docs/cli')).toContain(
                '<p class="font-mono text-xs uppercase tracking-wider text-[#87b2f4] font-medium mb-1">'
            )
        })
    })
})
