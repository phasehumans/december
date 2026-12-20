import { sessionAPI, type BackendSessionDetail } from '../api/session'

import { isSessionWorking } from './runState'

import type { QueryClient } from '@tanstack/react-query'

/**
 * the full session (chat included) that opening a session reads. a row fetches it on hover,
 * focus or press (P1), so the click finds it here and the session opens without a wait.
 *
 * it is one-shot: opening takes it out of the cache, since from then on the chat lives in the
 * store and changes. a copy older than PREFETCH_FRESH_MS, or one of a session that was working
 * (its chat grows every second), is read again.
 */
export const sessionDetailKey = (sessionId: string) => ['session-detail', sessionId] as const

const PREFETCH_FRESH_MS = 10_000

const isDetailWorking = (detail: BackendSessionDetail | undefined) => {
    const session = (detail?.session ?? detail?.project) as
        | { vmStatus?: string | null; isRunActive?: boolean }
        | undefined
    return Boolean(session && (session.isRunActive || isSessionWorking(session)))
}

export const prefetchSessionDetail = (
    queryClient: QueryClient,
    sessionId: string,
    row?: { vmStatus?: string | null } | null
) => {
    // a working session's chat would be old by the time it opens: it is read on the click
    if (row && isSessionWorking(row)) return
    void queryClient.prefetchQuery({
        queryKey: sessionDetailKey(sessionId),
        queryFn: () => sessionAPI.getSessionDetail(sessionId),
        staleTime: PREFETCH_FRESH_MS,
        gcTime: PREFETCH_FRESH_MS * 3,
    })
}

/** the session to open: the prefetched copy when it is fresh (or still on its way), else read */
export const takeSessionDetail = async (
    queryClient: QueryClient,
    sessionId: string,
    versionId?: string | null
): Promise<BackendSessionDetail> => {
    if (versionId) return sessionAPI.getSessionDetail(sessionId, versionId)
    const key = sessionDetailKey(sessionId)
    const cached = queryClient.getQueryData<BackendSessionDetail>(key)
    if (cached && isDetailWorking(cached)) queryClient.removeQueries({ queryKey: key })
    try {
        return await queryClient.fetchQuery({
            queryKey: key,
            queryFn: () => sessionAPI.getSessionDetail(sessionId),
            staleTime: PREFETCH_FRESH_MS,
        })
    } finally {
        queryClient.removeQueries({ queryKey: key })
    }
}
