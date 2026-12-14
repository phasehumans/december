import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import type { PendingComment } from '@/features/preview/lib/pullRequestReview'
import type { PullRequestUpdatedEvent } from '@/features/pullrequests/types'

import { getSharedSocket } from '@/features/generation/api/generation'
import {
    pendingCommentsKey,
    readPendingComments,
    writePendingComments,
} from '@/features/preview/lib/pullRequestReview'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'

export type PullRequestView = 'detail' | 'timeline' | 'commits' | 'checks' | 'files'

/** react-query keys: ['pull-request', sessionId, view, sha?] */
export const pullRequestKey = (sessionId: string, view?: PullRequestView, sha?: string | null) =>
    view
        ? sha
            ? ['pull-request', sessionId, view, sha]
            : ['pull-request', sessionId, view]
        : ['pull-request', sessionId]

// GitHub answers are cached 30 s on the server; a webhook or a write clears both
const QUERY_OPTIONS = { retry: false, refetchOnWindowFocus: true, staleTime: 5_000 } as const

export const usePullRequestDetail = (sessionId: string) =>
    useQuery({
        queryKey: pullRequestKey(sessionId, 'detail'),
        queryFn: () => pullRequestReviewAPI.getDetail(sessionId),
        ...QUERY_OPTIONS,
    })

export const usePullRequestTimeline = (sessionId: string, enabled: boolean) =>
    useQuery({
        queryKey: pullRequestKey(sessionId, 'timeline'),
        queryFn: () => pullRequestReviewAPI.getTimeline(sessionId),
        enabled,
        ...QUERY_OPTIONS,
    })

export const usePullRequestCommits = (sessionId: string, enabled: boolean) =>
    useQuery({
        queryKey: pullRequestKey(sessionId, 'commits'),
        queryFn: () => pullRequestReviewAPI.getCommits(sessionId),
        enabled,
        ...QUERY_OPTIONS,
    })

export const usePullRequestChecks = (sessionId: string, enabled: boolean) =>
    useQuery({
        queryKey: pullRequestKey(sessionId, 'checks'),
        queryFn: () => pullRequestReviewAPI.getChecks(sessionId),
        enabled,
        ...QUERY_OPTIONS,
    })

export const usePullRequestFiles = (sessionId: string, sha: string | null, enabled: boolean) =>
    useQuery({
        queryKey: pullRequestKey(sessionId, 'files', sha),
        queryFn: () => pullRequestReviewAPI.getFiles(sessionId, sha),
        enabled,
        ...QUERY_OPTIONS,
    })

// a CI run sends a burst of check events: one read after the burst, not one per event
const LIVE_DEBOUNCE_MS = 2500

/**
 * A GitHub webhook for this pull request (C11-A): read every view of it again. The socket
 * joins the session's room itself (and again after a reconnect): an idle session with no
 * run never joined it, and the server sends the event only to that room.
 */
export const usePullRequestLive = (sessionId: string) => {
    const queryClient = useQueryClient()
    React.useEffect(() => {
        const socket = getSharedSocket()
        let timer: ReturnType<typeof setTimeout> | null = null
        const join = () => socket.emit('join_session', sessionId)
        const onUpdated = (event: PullRequestUpdatedEvent | null) => {
            if (event?.sessionId !== sessionId) return
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
                timer = null
                void queryClient.invalidateQueries({ queryKey: pullRequestKey(sessionId) })
            }, LIVE_DEBOUNCE_MS)
        }
        if (socket.connected) join()
        socket.on('connect', join)
        socket.on('pull_request_updated', onUpdated)
        return () => {
            if (timer) clearTimeout(timer)
            socket.off('connect', join)
            socket.off('pull_request_updated', onUpdated)
        }
    }, [sessionId, queryClient])
}

/**
 * A write to the pull request (comment, review, merge...). Every view is read again after
 * it, done or refused, since GitHub may have changed under it.
 */
export const usePullRequestWrite = <TInput, TResult>(
    sessionId: string,
    write: (input: TInput) => Promise<TResult>
) => {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: write,
        onSettled: () => queryClient.invalidateQueries({ queryKey: pullRequestKey(sessionId) }),
    })
}

/** the error text of a refused write, as the server words it */
export const writeErrorOf = (error: unknown): string | null =>
    error
        ? error instanceof Error && error.message
            ? error.message
            : 'Something went wrong. Try again.'
        : null

/** line comments waiting for "Submit review", kept per session and pull request */
export const usePendingComments = (sessionId: string, number: number) => {
    const key = pendingCommentsKey(sessionId, number)
    const [comments, setComments] = React.useState<PendingComment[]>(() => readPendingComments(key))
    // another pull request (or session) reads its own list
    const keyRef = React.useRef(key)
    React.useEffect(() => {
        if (keyRef.current === key) return
        keyRef.current = key
        setComments(readPendingComments(key))
    }, [key])

    const update = React.useCallback(
        (next: (prev: PendingComment[]) => PendingComment[]) => {
            setComments((prev) => {
                const value = next(prev)
                writePendingComments(key, value)
                return value
            })
        },
        [key]
    )

    const add = React.useCallback(
        (comment: Omit<PendingComment, 'id'>) =>
            update((prev) => [
                ...prev,
                { ...comment, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
            ]),
        [update]
    )
    const edit = React.useCallback(
        (id: string, body: string) =>
            update((prev) => prev.map((item) => (item.id === id ? { ...item, body } : item))),
        [update]
    )
    const remove = React.useCallback(
        (id: string) => update((prev) => prev.filter((item) => item.id !== id)),
        [update]
    )
    const clear = React.useCallback(() => update(() => []), [update])

    return { comments, add, edit, remove, clear }
}

export type PendingComments = ReturnType<typeof usePendingComments>
