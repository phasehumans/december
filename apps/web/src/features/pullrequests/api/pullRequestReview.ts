import type {
    MergeMethod,
    PullRequestChecks,
    PullRequestCommits,
    PullRequestDetail,
    PullRequestFiles,
    PullRequestTimeline,
    ReviewEvent,
    ReviewLineComment,
} from '@/features/pullrequests/types'

import { apiRequest } from '@/shared/api/client'

/**
 * Which pull request of a session: the session's id alone is its newest pull request; with
 * a number (M1-A, a session with several) the server reads that one.
 */
export type PullRequestTarget = string | { sessionId: string; number: number | null }

const sessionOf = (target: PullRequestTarget) =>
    typeof target === 'string' ? target : target.sessionId

const numberOf = (target: PullRequestTarget) => (typeof target === 'string' ? null : target.number)

/** the pull request routes of one session; the server talks to GitHub, never the web */
const url = (target: PullRequestTarget, path = '', query: Record<string, string> = {}) => {
    const number = numberOf(target)
    const params = new URLSearchParams({
        ...(number ? { number: String(number) } : {}),
        ...query,
    }).toString()
    return `/session/${encodeURIComponent(sessionOf(target))}/pull-request${path}${params ? `?${params}` : ''}`
}

const post = <T>(path: string, body: unknown, method = 'POST') =>
    apiRequest<T>(path, { method, body: JSON.stringify(body) })

export const pullRequestReviewAPI = {
    getDetail: (target: PullRequestTarget) => apiRequest<PullRequestDetail>(url(target)),

    getTimeline: (target: PullRequestTarget) =>
        apiRequest<PullRequestTimeline>(url(target, '/timeline')),

    /** the files of the pull request, or of one of its commits */
    getFiles: (target: PullRequestTarget, sha?: string | null) =>
        apiRequest<PullRequestFiles>(url(target, '/files', sha ? { sha } : {})),

    getCommits: (target: PullRequestTarget) =>
        apiRequest<PullRequestCommits>(url(target, '/commits')),

    getChecks: (target: PullRequestTarget) => apiRequest<PullRequestChecks>(url(target, '/checks')),

    /** a comment on the pull request, or a reply to a line thread (its first comment's id) */
    comment: (target: PullRequestTarget, data: { body: string; replyTo?: number }) =>
        post<{ ok: true }>(url(target, '/comments'), data),

    review: (
        target: PullRequestTarget,
        data: {
            event: ReviewEvent
            body?: string
            commitId: string
            comments: ReviewLineComment[]
        }
    ) => post<{ ok: true }>(url(target, '/reviews'), data),

    /** sha: the head the user saw, so a push in between is refused instead of merged */
    merge: (target: PullRequestTarget, data: { method: MergeMethod; sha: string }) =>
        post<{ merged: true; sha: string }>(url(target, '/merge'), data),

    markReady: (target: PullRequestTarget) => post<{ ok: true }>(url(target, '/ready'), {}),

    setState: (target: PullRequestTarget, state: 'open' | 'closed') =>
        post<{ ok: true }>(url(target, '/state'), { state }, 'PATCH'),

    resolveThread: (target: PullRequestTarget, threadId: string, resolved: boolean) =>
        post<{ ok: true }>(url(target, `/threads/${encodeURIComponent(threadId)}/resolve`), {
            resolved,
        }),

    setViewed: (target: PullRequestTarget, path: string, viewed: boolean) =>
        post<{ ok: true }>(url(target, '/viewed'), { path, viewed }, 'PUT'),

    deleteBranch: (target: PullRequestTarget) =>
        apiRequest<{ ok: true }>(url(target, '/branch'), { method: 'DELETE' }),
}
