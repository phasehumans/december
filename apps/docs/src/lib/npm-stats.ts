// Download numbers of the CLI for the Adoption card on the landing page.
//
// The site reads them from the npm registry when it builds, so the card is never old.
// If the registry does not answer (no network in the build, a rate limit), the build uses
// data/npm-stats.json: the last numbers that a person checked. Update that file from time to time.

import fallback from '../data/npm-stats.json'

export interface NpmStats {
    /** All downloads since the first release */
    total: number
    /** Downloads in the last 30 days */
    lastMonth: number
}

const PACKAGE = '@trydecember/cli'
// A day before the first release (0.1.0 on 2026-06-14), so the total has every download
const FIRST_DAY = '2026-06-01'
const TIMEOUT_MS = 5000
const DAY_MS = 86_400_000
// The registry gives at most 18 months for one request, so the total is read year by year
const MAX_RANGE_DAYS = 365

const toDay = (date: Date) => date.toISOString().slice(0, 10)

const fetchDownloads = async (range: string): Promise<number> => {
    const response = await fetch(`https://api.npmjs.org/downloads/point/${range}/${PACKAGE}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`npm registry answered ${response.status}`)

    const body = (await response.json()) as { downloads?: unknown }
    if (typeof body.downloads !== 'number') throw new Error('npm registry sent no download count')
    return body.downloads
}

const fetchTotal = async (): Promise<number> => {
    const today = new Date()
    let total = 0
    let from = new Date(`${FIRST_DAY}T00:00:00Z`)

    while (from <= today) {
        const to = new Date(
            Math.min(from.getTime() + (MAX_RANGE_DAYS - 1) * DAY_MS, today.getTime())
        )
        total += await fetchDownloads(`${toDay(from)}:${toDay(to)}`)
        from = new Date(to.getTime() + DAY_MS)
    }

    return total
}

const loadNpmStats = async (): Promise<NpmStats> => {
    try {
        const [total, lastMonth] = await Promise.all([fetchTotal(), fetchDownloads('last-month')])
        return {
            // The total never goes down: a smaller answer means the registry is behind
            total: Math.max(total, fallback.total),
            lastMonth: lastMonth > 0 ? lastMonth : fallback.lastMonth,
        }
    } catch {
        // Intentionally swallowed: the build must not fail when the registry does not answer.
        // The page then shows the last checked numbers from data/npm-stats.json.
        return { total: fallback.total, lastMonth: fallback.lastMonth }
    }
}

export { formatCount, roundDownForText } from './count-format'

export const npmStats = await loadNpmStats()
