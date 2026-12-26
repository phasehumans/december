import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import releaseHeadlines from '../data/release-headlines.json'

import { rawVersion } from './version'

// Release history parsed from the repo root CHANGELOG.md (used by the changelog page and the landing page badge)
export interface ChangelogItem {
    scope?: string
    text: string
    pr?: string
    raw: string
}

export interface ChangelogSection {
    title: string
    items: ChangelogItem[]
}

export interface ChangelogRelease {
    version: string
    date: string
    isUnreleased: boolean
    sections: ChangelogSection[]
}

/**
 * Rows that are not a change: the release commit ("_(release)_ V0.4.28") and a merge of main.
 * cliff.toml skips these commits too. This check keeps them off the page for a CHANGELOG.md
 * from before that rule.
 */
export const isCommitNoise = (scope: string | undefined, text: string): boolean =>
    (scope === 'release' && /^v?\d+\.\d+\.\d+/i.test(text)) ||
    /^merge (origin\/|branch |remote-tracking |pull request )/i.test(text)

/**
 * The words of the site for a changelog row. CHANGELOG.md is made again from the commit
 * subjects on each release, so the page changes the words when it is built:
 * "sandbox" is "computer", and a part of the row that says "open source" is left out.
 */
export const siteWords = (text: string): string =>
    text
        .split(', ')
        .filter((part) => !/open[- ]source/i.test(part))
        .join(', ')
        .replace(/\bsandbox(es)?\b/gi, (word: string, plural?: string) => {
            const next = plural ? 'computers' : 'computer'
            return word[0] === 'S' ? `C${next.slice(1)}` : next
        })

export function parseChangelog(markdown: string): ChangelogRelease[] {
    const lines = markdown.split('\n')
    const releases: ChangelogRelease[] = []
    let currentRelease: ChangelogRelease | null = null
    let currentSection: ChangelogSection | null = null

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]

        // Version header: ## [0.3.34] - 2026-09-28 or ## [unreleased]
        const versionMatch = line.match(/^##\s+\[(.*?)\](?:\s+-\s+(\d{4}-\d{2}-\d{2}))?/)
        if (versionMatch) {
            const rawVer = versionMatch[1]
            const date =
                versionMatch[2] || (rawVer.toLowerCase() === 'unreleased' ? 'Upcoming' : '')
            currentRelease = {
                version: rawVer,
                date: date,
                isUnreleased: rawVer.toLowerCase() === 'unreleased',
                sections: [],
            }
            releases.push(currentRelease)
            currentSection = null
            continue
        }

        if (!currentRelease) continue

        // Section header: ### Features, ### Bug Fixes, etc.
        if (line.startsWith('### ')) {
            const title = line.replace('### ', '').trim()
            currentSection = {
                title,
                items: [],
            }
            currentRelease.sections.push(currentSection)
            continue
        }

        // Bullet items: - _(scope)_ text (#123)
        if (currentSection && (line.trim().startsWith('- ') || line.trim().startsWith('* '))) {
            const rawItem = line.trim().replace(/^[-*]\s*/, '')
            const scopeMatch = rawItem.match(/^_([^_]+)_\s*/)
            const rawScope = scopeMatch
                ? scopeMatch[1].replace(/^\(/, '').replace(/\)$/, '').trim()
                : undefined
            let itemText = scopeMatch ? rawItem.slice(scopeMatch[0].length).trim() : rawItem
            if (isCommitNoise(rawScope, itemText)) continue
            const scope = rawScope === undefined ? undefined : siteWords(rawScope)

            const prMatch = itemText.match(/\(#(\d+)\)\s*$/)
            const pr = prMatch ? prMatch[1] : undefined
            if (prMatch && prMatch.index !== undefined) {
                itemText = itemText.slice(0, prMatch.index).trim()
            }

            itemText = siteWords(itemText)
            if (itemText.length === 0) continue
            itemText = itemText[0].toUpperCase() + itemText.slice(1)

            currentSection.items.push({
                scope,
                text: itemText,
                pr,
                raw: rawItem,
            })
        }
    }

    // Filter out any empty sections
    for (const rel of releases) {
        rel.sections = rel.sections.filter((s) => s.items.length > 0)
    }

    // A release with a version stays when it has no row left (its only commit was the release
    // commit): it is a release, and the landing page counts it. An empty "unreleased" goes.
    return releases.filter((r) => r.sections.length > 0 || !r.isUnreleased)
}

const changelogPath = fileURLToPath(new URL('../../../../CHANGELOG.md', import.meta.url))
let changelogContent = ''
try {
    changelogContent = fs.readFileSync(changelogPath, 'utf-8')
} catch {
    // Intentionally swallowed: fallback to empty changelog if file cannot be read
}

export const releases = parseChangelog(changelogContent)

// Self-healing fallback: If top entry is unreleased, but CHANGELOG lacks an entry for active package.json version
if (releases.length > 0 && releases[0].isUnreleased) {
    const hasCurrentVersion = releases.some((r) => !r.isUnreleased && r.version === rawVersion)
    if (!hasCurrentVersion) {
        releases[0].version = rawVersion
        releases[0].isUnreleased = false
        releases[0].date = new Date().toISOString().split('T')[0]
    }
}

export const latestRelease = releases[0]

// "Recently shipped" shows only hand-written headlines (data/release-headlines.json):
// CHANGELOG.md is regenerated by git-cliff, and its first line is often a commit subject.
// scripts/release.ts asks for the headline of each new release and writes it there.
const headlines: Record<string, string> = releaseHeadlines

// Number of releases in the changelog, for the Adoption card on the landing page
export const releaseCount = releases.filter((release) => !release.isUnreleased).length

export interface ReleaseHeadline {
    version: string
    /** YYYY-MM-DD, from CHANGELOG.md */
    date: string
    headline: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const SHORT_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/**
 * "2026-11-24" to "24 Nov 2026": the one date format of a release, on the landing page and on
 * the changelog page. The parts come from the text, so no time zone can shift the day.
 * A text that is not a date ("Upcoming") stays as it is.
 */
export const shortDate = (iso: string): string => {
    if (!ISO_DATE.test(iso)) return iso
    const [year, month, day] = iso.split('-').map(Number)
    return `${day} ${SHORT_MONTHS[month - 1]} ${year}`
}

/** The releases that have a hand-written headline, in the order of the given list */
export const headlinesFor = (
    list: ChangelogRelease[],
    lines: Record<string, string>
): ReleaseHeadline[] =>
    list.flatMap((release) => {
        const headline = lines[release.version]
        if (release.isUnreleased || !headline || !ISO_DATE.test(release.date)) return []
        return [{ version: release.version, date: release.date, headline }]
    })

// "Recently shipped" on the landing page: newest first, because CHANGELOG.md is newest first
export const recentHeadlines = headlinesFor(releases, headlines)

// The date of the oldest release, for "N releases since ..." on the landing page
export const firstReleaseDate =
    releases.findLast((release) => !release.isUnreleased && ISO_DATE.test(release.date))?.date ?? ''
