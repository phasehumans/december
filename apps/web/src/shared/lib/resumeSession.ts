import { isInstalledApp } from './installApp'
import { readIsPhone } from './useIsPhone'

// the phone closes an installed app that sits in the background, and the next start is a
// fresh one on home. the session that was open when the app went to the background opens
// again when that is less than 30 minutes ago (V2-A). after that the app starts on home.

const KEY = 'december-open-session'
const RESUME_MS = 30 * 60 * 1000

/** call when the app goes to the background, with the id of the open session or null */
export const rememberOpenSession = (sessionId: string | null) => {
    if (!isInstalledApp() || !readIsPhone()) return
    try {
        if (sessionId) {
            window.localStorage.setItem(KEY, JSON.stringify({ sessionId, at: Date.now() }))
        } else {
            window.localStorage.removeItem(KEY)
        }
    } catch {
        // Intentionally swallowed: without storage the app starts on home, as before
    }
}

/** the session to open at the start of the app, or null */
export const readOpenSession = (): string | null => {
    if (!isInstalledApp()) return null
    try {
        const saved = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as {
            sessionId?: unknown
            at?: unknown
        } | null
        if (typeof saved?.sessionId !== 'string' || typeof saved.at !== 'number') return null
        const age = Date.now() - saved.at
        return age >= 0 && age < RESUME_MS ? saved.sessionId : null
    } catch {
        // Intentionally swallowed: no storage or a broken value means nothing to resume
        return null
    }
}
