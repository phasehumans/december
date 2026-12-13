/**
 * AS3-A: the user opened the Computer tab on purpose (a click or tap on the tab, Test the app,
 * Open on the computer). Only then a paused computer wakes by itself (AS1-B). A page load that
 * lands on the tab, the mini window and a hidden browser tab never ask. The Computer tab may
 * not read it at once, so the request waits here for a short time.
 */
const REQUEST_EVENT = 'december:computer-start'
const MAX_AGE_MS = 20_000

let pending: { sessionId: string; at: number } | null = null

export const requestComputerStart = (sessionId: string | null | undefined) => {
    if (!sessionId) return
    pending = { sessionId, at: Date.now() }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

/** the request of one of these session ids, taken once; a hidden page never takes it */
export const takeComputerStartRequest = (sessionIds: Array<string | null | undefined>) => {
    const request = pending
    if (!request || !sessionIds.includes(request.sessionId)) return false
    pending = null
    if (Date.now() - request.at > MAX_AGE_MS) return false
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false
    return true
}

export const onComputerStartRequest = (handler: () => void) => {
    if (typeof window === 'undefined') return () => {}
    window.addEventListener(REQUEST_EVENT, handler)
    return () => window.removeEventListener(REQUEST_EVENT, handler)
}

/** for tests: forgets the waiting request */
export const resetComputerStartRequest = () => {
    pending = null
}
