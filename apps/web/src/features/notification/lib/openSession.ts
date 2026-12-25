import { useAppStore } from '@/app/store'
import { OPEN_SESSION_EVENT } from '@/shared/lib/appEvents'

// /sessions/<id>, and the older /session/<id> that some inbox links still have
const SESSION_PATH = /^\/sessions?\/([^/?#]+)\/?$/
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** the session of a web path (an id or a title slug), or null */
export const sessionIdFromPath = (pathname: string): string | null =>
    pathname.match(SESSION_PATH)?.[1] ?? null

/**
 * The id of the session on screen. The address holds the title ("/sessions/fix-login") while
 * inbox links hold the id, so a title is read as the open session.
 */
export const openSessionId = (pathname: string, activeId: string | null): string | null => {
    const inPath = sessionIdFromPath(pathname)
    if (!inPath) return null
    return SESSION_ID.test(inPath) ? inPath : (activeId ?? inPath)
}

/** true when the page shows what this inbox link opens */
export const isLinkOnScreen = (link: string): boolean => {
    const { pathname, search } = window.location
    const wanted = sessionIdFromPath(link)
    if (!wanted) return pathname + search === link
    return openSessionId(pathname, useAppStore.getState().activeProjectId) === wanted
}

/**
 * Opens an inbox link in this page. While a session is open, a new address alone does not
 * open another one, so that goes through the event that /fork and /rewind use.
 */
export const openAppLink = (link: string, navigate: (path: string) => void) => {
    const activeId = useAppStore.getState().activeProjectId
    const sessionId = sessionIdFromPath(link)
    if (activeId && sessionId && SESSION_ID.test(sessionId) && sessionId !== activeId) {
        window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: { sessionId } }))
        return
    }
    navigate(link)
}
