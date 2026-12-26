import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * R2: the server sends `session_status` to every tab of the user when the run state of a
 * session changes (a prompt taken, the start, the end, a stop, a question). Every cached
 * list, the open session and the counts take it at once. While the socket is down, the
 * lists read again every 30 s instead.
 */

/** the user-level socket event */
export interface SessionStatusEvent {
    sessionId: string
    vmStatus: string
    needsAnswer: boolean
    /** the computer of the session. an older server does not send it: the row keeps its own */
    sandboxStatus?: string | null
}

/** a list reads again this often while one of its rows works (refreshWhileWorking) */
export const WORKING_REFRESH_MS = 5000
/** and this often while the socket that brings the events is down */
export const FALLBACK_REFRESH_MS = 30_000

let liveConnected = false

/** the socket of useSessionStatusLive connected or dropped */
export const setSessionStatusLive = (connected: boolean) => {
    liveConnected = connected
}

/** how often a session list reads again: 5 s while a row works, 30 s with no socket */
export const listRefreshMs = (working: boolean): number | false => {
    if (working) return WORKING_REFRESH_MS
    return liveConnected ? false : FALLBACK_REFRESH_MS
}

/** reads the socket payload; null when it is not a session status */
export const toSessionStatusEvent = (raw: unknown): SessionStatusEvent | null => {
    const value = raw as Partial<SessionStatusEvent> | null
    if (!value || typeof value.sessionId !== 'string' || typeof value.vmStatus !== 'string') {
        return null
    }
    return {
        sessionId: value.sessionId,
        vmStatus: value.vmStatus,
        needsAnswer: value.needsAnswer === true,
        ...(value.sandboxStatus === undefined ? {} : { sandboxStatus: value.sandboxStatus }),
    }
}

type RunFields = {
    vmStatus?: string | null
    needsAnswer?: boolean | null
    sandboxStatus?: string | null
}

const patchRow = <T extends RunFields>(row: T, event: SessionStatusEvent): T => {
    const sandboxStatus =
        event.sandboxStatus === undefined ? row.sandboxStatus : event.sandboxStatus
    return row.vmStatus === event.vmStatus &&
        Boolean(row.needsAnswer) === event.needsAnswer &&
        (row.sandboxStatus ?? null) === (sandboxStatus ?? null)
        ? row
        : { ...row, vmStatus: event.vmStatus, needsAnswer: event.needsAnswer, sandboxStatus }
}

/** a list of rows: sessions by `id`, pull requests by `sessionId` */
const patchRows = <T>(rows: T[], event: SessionStatusEvent): T[] => {
    let changed = false
    const next = rows.map((row) => {
        const item = row as T & RunFields & { id?: string; sessionId?: string }
        if (!item || (item.id ?? item.sessionId) !== event.sessionId) return row
        const patched = patchRow(item, event)
        if (patched !== item) changed = true
        return patched
    })
    return changed ? next : rows
}

/** one page of a list: `{ sessions }` (GET /session) or `{ pullRequests }` */
const patchPage = (page: any, event: SessionStatusEvent): any => {
    if (!page || typeof page !== 'object') return page
    if (Array.isArray(page.sessions)) {
        const sessions = patchRows(page.sessions, event)
        return sessions === page.sessions ? page : { ...page, sessions }
    }
    if (Array.isArray(page.pullRequests)) {
        const pullRequests = patchRows(page.pullRequests, event)
        return pullRequests === page.pullRequests ? page : { ...page, pullRequests }
    }
    return page
}

/** a cached list under ['sessions']: one page, the pages of an infinite list, or rows */
export const patchSessionList = (data: any, event: SessionStatusEvent): any => {
    if (!data || typeof data !== 'object') return data
    if (Array.isArray(data)) return patchRows(data, event)
    if (Array.isArray(data.pages)) {
        let changed = false
        const pages = data.pages.map((page: any) => {
            const next = patchPage(page, event)
            if (next !== page) changed = true
            return next
        })
        return changed ? { ...data, pages } : data
    }
    return patchPage(data, event)
}

const hasRunFilter = (part: unknown): boolean => {
    if (!part || typeof part !== 'object') return false
    const filters = part as { vmStatus?: unknown; needsAnswer?: unknown; running?: unknown }
    return Boolean(filters.vmStatus || filters.needsAnswer || filters.running)
}

/**
 * Lists that a change of run state can add a row to or take one from (the Running and
 * Needs answer lists), and the counts. A patch cannot add a row: they read again.
 */
export const readsRunState = (queryKey: QueryKey): boolean =>
    queryKey[0] === 'sessions' && (queryKey[1] === 'counts' || queryKey.some(hasRunFilter))

/** puts the new run state on every cached row of the session, at once */
export const applySessionStatus = (queryClient: QueryClient, event: SessionStatusEvent) => {
    queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: unknown) =>
        patchSessionList(old, event)
    )
    // the open session (GET /session/:id)
    queryClient.setQueriesData({ queryKey: ['session', event.sessionId] }, (old: unknown) =>
        old && typeof old === 'object' && !Array.isArray(old)
            ? patchRow(old as RunFields, event)
            : old
    )
    void queryClient.invalidateQueries({
        queryKey: ['sessions'],
        predicate: (query) => readsRunState(query.queryKey),
    })
}
