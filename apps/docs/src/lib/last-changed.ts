// The day a source file last changed, for <lastmod> in the sitemap. Runs at build time.
import { execFileSync } from 'node:child_process'

const git = (...args: string[]) => {
    try {
        return execFileSync('git', args, {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
    } catch {
        // Intentionally swallowed: with no git, the sitemap has no dates
        return ''
    }
}

// A shallow clone gives every file the date of the newest commit. A wrong date is worse than none.
const hasHistory = git('rev-parse', '--is-shallow-repository') === 'false'

/** "2026-12-17", or null when git cannot tell. The path starts at apps/docs. */
export const lastChanged = (path: string): string | null =>
    (hasHistory && git('log', '-1', '--format=%cs', '--', path)) || null
