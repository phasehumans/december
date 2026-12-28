import { answerFirstBack } from './answerFirstBack'
import { readOpenSession } from './resumeSession'
import { readIsPhone } from './useIsPhone'

// phones: a link opened on its own (new tab, the installed app, a push, a link from github)
// has nothing of december behind it, so back leaves the app. when the app starts on a page
// you normally open from a list, write that list first and the page on top of it, so back
// goes to the list. only on the first load of a fresh entry: a reload keeps the router's
// history state, and then nothing changes.

/** the page behind a child page, or null for a top-level page */
export const parentPathFor = (pathname: string): string | null => {
    if (
        pathname.startsWith('/sessions/') ||
        pathname.startsWith('/session/') ||
        pathname.startsWith('/project/')
    )
        return '/sessions'
    if (pathname.startsWith('/settings/') || pathname.startsWith('/profile/')) return '/'
    return null
}

const routerKey = () => Math.random().toString(36).slice(2, 10)

/** run once before the router mounts */
export const seedParentEntry = () => {
    if (typeof window === 'undefined') return
    // the router writes { usr, key, idx } into every entry it makes. none means a fresh entry
    if (window.history.state != null) return
    const { pathname, search, hash } = window.location
    // the "New session" shortcut of the installed app: home, also when a session was open
    if (pathname === '/' && search === '?new') {
        window.history.replaceState(null, '', '/')
        return
    }
    if (!readIsPhone()) return
    // the installed app starts on home: the session that was open goes on top of it (V2-A)
    const resumed = pathname === '/' && !search && !hash ? readOpenSession() : null
    const parent = resumed ? '/' : parentPathFor(pathname)
    if (!parent) return
    const child = resumed ? `/sessions/${resumed}` : `${pathname}${search}${hash}`
    // the same state shape as the router's own entries, so its idx count stays right
    window.history.replaceState({ usr: null, key: routerKey(), idx: 0 }, '', parent)
    window.history.pushState({ usr: null, key: routerKey(), idx: 1 }, '', child)
    answerFirstBack()
}
