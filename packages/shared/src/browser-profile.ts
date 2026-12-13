import { isRepoFullName } from './repo-name'

/**
 * "Keep logins" (DV2-B): the Chromium profile of a session's computer is kept per user and
 * repository, and put back into the next new sandbox of a session of that repository. The
 * server saves it (tar in the sandbox, then the file store) and the worker restores it when
 * it makes a sandbox. Logins are secrets: the bytes are a private object, never logged.
 */

/** the profile the agent's Chromium uses (the browser daemon's persistent context) */
export const BROWSER_PROFILE_DIR = '/tmp/december-chrome-profile'

/**
 * the cookies Chromium holds in memory, written into the profile when it is saved: its
 * Cookies file is written only every 30 s and never has the session cookies. The browser
 * daemon adds them back when it starts, then removes the file
 */
export const BROWSER_PROFILE_COOKIES_FILE = 'december-cookies.json'

/** the most a saved profile may be (the tar.gz), in MB and in bytes */
export const BROWSER_PROFILE_MAX_MB = 50
export const BROWSER_PROFILE_MAX_BYTES = BROWSER_PROFILE_MAX_MB * 1024 * 1024

/** the repoKey of a session with no repository: one shared profile of the user */
export const NO_REPO_PROFILE_KEY = 'none'

/** the parts of a session the repoKey is made of */
export type BrowserProfileSessionRepo = {
    gitProvider?: string | null
    githubRepoOwner?: string | null
    githubRepoName?: string | null
    repoUrl?: string | null
    githubRepoUrl?: string | null
}

/** `owner/name` from a clone or web url of a git host, or null */
const repoFromUrl = (url: string | null | undefined): string | null => {
    if (!url) return null
    try {
        const path = new URL(url).pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
        return isRepoFullName(path) ? path : null
    } catch {
        // Intentionally swallowed: not a url, so no repository
        return null
    }
}

/**
 * The repository of a session as it names a saved profile: `<host>/<owner>/<name>`,
 * lowercased (github/acme/web), or `none` for a session with no repository.
 */
export const browserProfileRepoKey = (session: BrowserProfileSessionRepo): string => {
    const { gitProvider, githubRepoOwner, githubRepoName, repoUrl, githubRepoUrl } = session
    const saved = githubRepoOwner && githubRepoName ? `${githubRepoOwner}/${githubRepoName}` : null
    const fullName =
        (saved && isRepoFullName(saved) ? saved : null) ??
        repoFromUrl(repoUrl) ??
        repoFromUrl(githubRepoUrl)
    if (!fullName) return NO_REPO_PROFILE_KEY
    const host = (gitProvider || 'GITHUB').toLowerCase().replace(/[^a-z0-9]/g, '') || 'github'
    return `${host}/${fullName.toLowerCase()}`
}

/** `owner/name` of a repoKey as the web shows it, or null for `none` */
export const browserProfileRepoLabel = (repoKey: string): string | null => {
    if (repoKey === NO_REPO_PROFILE_KEY) return null
    const cut = repoKey.indexOf('/')
    return cut === -1 ? repoKey : repoKey.slice(cut + 1)
}

/** every saved profile of a user is under this prefix (account delete removes it) */
export const browserProfilePrefix = (userId: string) => `users/${userId}/browser-profiles/`

/** the file store key of one saved profile */
export const browserProfileFileKey = (userId: string, repoKey: string) =>
    `${browserProfilePrefix(userId)}${repoKey}.tar.gz`
