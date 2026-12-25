import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { generationAPI } from '@/features/generation/api/generation'
import { toStoredPullRequest } from '@/features/preview/lib/pullRequestState'
import { sessionAPI, type SessionPullRequestsResponse } from '@/features/sessions/api/session'

export const sessionPullRequestsKey = (sessionId: string) => ['session-pull-requests', sessionId]

/** while the asked pull request is on its way, the list is read this often */
const ASKED_POLL_MS = 15_000

/** what tells two store entries apart: a new number, a new state or a pushed branch */
const signatureOf = (entry: any | null | undefined): string =>
    entry ? `${entry.prNumber ?? ''}|${entry.state ?? ''}|${entry.headRef ?? ''}` : ''

/**
 * The session's pull requests (GET /session/:id/pull-requests), read once for the tab row
 * and the PR tab. A run that opens or pushes changes the store entry: the list is read again
 * then, when the worker is done with a run, and when a webhook says a pull request changed
 * (usePullRequestLive).
 */
export const useSessionPullRequests = (sessionId: string | undefined) => {
    const queryClient = useQueryClient()
    const query = useQuery<SessionPullRequestsResponse>({
        queryKey: sessionPullRequestsKey(sessionId ?? ''),
        queryFn: () => sessionAPI.getSessionPullRequests(sessionId as string),
        enabled: Boolean(sessionId),
        retry: false,
        staleTime: 5_000,
        refetchOnWindowFocus: true,
        refetchInterval: (current) =>
            current.state.data?.pullRequestAsked ? ASKED_POLL_MS : false,
    })

    const stored = useAppStore((state) => state.pullRequest)
    const storedSignature = signatureOf(stored)
    const readSignature = signatureOf(query.data ? toStoredPullRequest(query.data) : null)
    // a ref: only a change of the store entry starts a read, never the read itself
    const readSignatureRef = React.useRef(readSignature)
    readSignatureRef.current = query.data ? readSignature : storedSignature
    React.useEffect(() => {
        if (!sessionId || storedSignature === readSignatureRef.current) return
        void queryClient.invalidateQueries({ queryKey: sessionPullRequestsKey(sessionId) })
    }, [sessionId, storedSignature, queryClient])

    // the pull request step of the run is over: a run the GitHub app started sends no event
    // for the pull request it opened (#680)
    React.useEffect(() => {
        if (!sessionId) return
        return generationAPI.onRunClosed((event) => {
            if (event.sessionId !== sessionId) return
            void queryClient.invalidateQueries(
                { queryKey: sessionPullRequestsKey(sessionId) },
                { cancelRefetch: false }
            )
        })
    }, [sessionId, queryClient])

    return query
}

/**
 * The list to show: the server's, newest first, with the store's newest entry (a live run's
 * result) in place of its own row, or on top when the server has not saved it yet. An
 * older server sends no list: then the newest is the only one.
 */
export const pullRequestListOf = (
    data: SessionPullRequestsResponse | undefined,
    stored: any | null | undefined
): any[] => {
    const live = stored?.prNumber ? stored : null
    const list: any[] = (
        data?.pullRequests ?? (data?.pullRequest ? [data.pullRequest] : [])
    ).filter((item) => Boolean(item?.prNumber))
    if (!live) return list
    const index = list.findIndex((item) => item.prNumber === live.prNumber)
    if (index === -1) return [live, ...list]
    return list.map((item, i) => (i === index ? { ...item, ...live } : item))
}
