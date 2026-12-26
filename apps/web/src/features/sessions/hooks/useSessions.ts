import { keepPreviousData, useQuery, useInfiniteQuery } from '@tanstack/react-query'
import React from 'react'

import { sessionAPI, type SessionFilters } from '../api/session'
import { isSessionOn, isSessionWorking } from '../lib/runState'
import { listRefreshMs } from '../lib/sessionStatus'

import { useAppStore } from '@/app/store'

// the server sends every run start and end over the socket (useSessionStatusLive). the
// lists still read again: every 5 s while a row works (refreshWhileWorking, the Sessions
// page), and every 30 s while the socket is down

export const useSessions = (
    filters?: SessionFilters,
    options?: {
        enabled?: boolean
        /** read the list again every 5 s while one of its rows runs or starts */
        refreshWhileWorking?: boolean
    }
) => {
    const isAuthenticated = useAppStore((state) => state.isAuthenticated)

    return useQuery({
        queryKey: ['sessions', filters],
        queryFn: () => sessionAPI.getSessions(filters),
        enabled: isAuthenticated && (options?.enabled ?? true),
        placeholderData: (previousData) => previousData,
        refetchInterval: (query) =>
            listRefreshMs(
                Boolean(
                    options?.refreshWhileWorking &&
                    query.state.data?.sessions?.some((session) => isSessionWorking(session))
                )
            ),
    })
}

/**
 * Every web session that is on and not archived (R6): the agent works, or only the computer
 * is on. The Recent "Running" count and "Stop running sessions" take all of them
 * (`sessions`); the Sessions nav dot, the phone menu dot and Home take the ones whose agent
 * works (`working`).
 */
export const RUNNING_SESSIONS_FILTERS = {
    type: 'WEB',
    isArchived: false,
    vmStatus: 'running',
    limit: 50,
} as const satisfies SessionFilters

export const useRunningSessions = (options?: {
    enabled?: boolean
    /** read the list again every 5 s while a session runs (Home) */
    refreshWhileWorking?: boolean
}) => {
    const query = useSessions(RUNNING_SESSIONS_FILTERS, options)
    const sessions = React.useMemo(
        () =>
            (query.data?.sessions ?? []).filter(
                (session) =>
                    !session.isArchived && session.type !== 'SEARCH' && isSessionOn(session)
            ),
        [query.data?.sessions]
    )
    const working = React.useMemo(() => sessions.filter(isSessionWorking), [sessions])
    return { ...query, sessions, working }
}

export const useInfiniteSessions = (filters?: SessionFilters) => {
    const isAuthenticated = useAppStore((state) => state.isAuthenticated)

    return useInfiniteQuery({
        queryKey: ['sessions', 'infinite', filters],
        queryFn: ({ pageParam = 1 }) =>
            sessionAPI.getSessions({ ...filters, page: pageParam, limit: filters?.limit || 30 }),
        getNextPageParam: (lastPage) => {
            const pagination = lastPage.pagination
            if (!pagination) return undefined
            const { page, totalPages } = pagination
            return page < totalPages ? page + 1 : undefined
        },
        initialPageParam: 1,
        enabled: isAuthenticated,
        // a new sort, filter or search keeps the current rows on screen until its rows
        // arrive, instead of dropping to the loading skeleton
        placeholderData: keepPreviousData,
        // a stopped or finished run leaves "Running" within a few seconds. a read again
        // reads every loaded page, one after another (D13): once more than the first page is
        // loaded, the socket's run events (applySessionStatus) keep the rows right and only
        // the no-socket fallback reads again
        refetchInterval: (query) => {
            const pages = query.state.data?.pages ?? []
            const working = pages.some((page) =>
                page.sessions.some((session) => isSessionWorking(session))
            )
            return listRefreshMs(working && pages.length <= 1)
        },
    })
}

/**
 * the counts beside the toolbar switches (Running, Open), from the server, so they cover
 * every session and not only the loaded rows. under ['sessions'], so every list write
 * reads them again
 */
export const useSessionCounts = () => {
    const isAuthenticated = useAppStore((state) => state.isAuthenticated)

    return useQuery({
        queryKey: ['sessions', 'counts'],
        queryFn: () => sessionAPI.getSessionCounts(),
        enabled: isAuthenticated,
        refetchInterval: (query) => listRefreshMs((query.state.data?.running ?? 0) > 0),
    })
}

/**
 * every repository and tag of the user, for the Repository and Tag lists of a sort and
 * filter menu. hasPr keeps only those of sessions that opened a pull request
 */
export const useSessionFacets = (options?: { hasPr?: boolean }) => {
    const isAuthenticated = useAppStore((state) => state.isAuthenticated)
    const hasPr = options?.hasPr ?? false

    return useQuery({
        queryKey: ['sessions', 'facets', hasPr ? 'pull-requests' : 'all'],
        queryFn: () => sessionAPI.getSessionFacets({ hasPr }),
        enabled: isAuthenticated,
    })
}
