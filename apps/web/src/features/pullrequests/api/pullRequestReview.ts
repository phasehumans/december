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

/** the pull request routes of one session; the server talks to GitHub, never the web */
const base = (sessionId: string) => `/session/${encodeURIComponent(sessionId)}/pull-request`

const post = <T>(path: string, body: unknown, method = 'POST') =>
    apiRequest<T>(path, { method, body: JSON.stringify(body) })

export const pullRequestReviewAPI = {
    getDetail: (sessionId: string) => apiRequest<PullRequestDetail>(base(sessionId)),

    getTimeline: (sessionId: string) =>
        apiRequest<PullRequestTimeline>(`${base(sessionId)}/timeline`),

    /** the files of the pull request, or of one of its commits */
    getFiles: (sessionId: string, sha?: string | null) =>
        apiRequest<PullRequestFiles>(
            `${base(sessionId)}/files${sha ? `?sha=${encodeURIComponent(sha)}` : ''}`
        ),

    getCommits: (sessionId: string) => apiRequest<PullRequestCommits>(`${base(sessionId)}/commits`),

    getChecks: (sessionId: string) => apiRequest<PullRequestChecks>(`${base(sessionId)}/checks`),

    /** a comment on the pull request, or a reply to a line thread (its first comment's id) */
    comment: (sessionId: string, data: { body: string; replyTo?: number }) =>
        post<{ ok: true }>(`${base(sessionId)}/comments`, data),

    review: (
        sessionId: string,
        data: {
            event: ReviewEvent
            body?: string
            commitId: string
            comments: ReviewLineComment[]
        }
    ) => post<{ ok: true }>(`${base(sessionId)}/reviews`, data),

    /** sha: the head the user saw, so a push in between is refused instead of merged */
    merge: (sessionId: string, data: { method: MergeMethod; sha: string }) =>
        post<{ merged: true; sha: string }>(`${base(sessionId)}/merge`, data),

    markReady: (sessionId: string) => post<{ ok: true }>(`${base(sessionId)}/ready`, {}),

    setState: (sessionId: string, state: 'open' | 'closed') =>
        post<{ ok: true }>(`${base(sessionId)}/state`, { state }, 'PATCH'),

    resolveThread: (sessionId: string, threadId: string, resolved: boolean) =>
        post<{ ok: true }>(`${base(sessionId)}/threads/${encodeURIComponent(threadId)}/resolve`, {
            resolved,
        }),

    setViewed: (sessionId: string, path: string, viewed: boolean) =>
        post<{ ok: true }>(`${base(sessionId)}/viewed`, { path, viewed }, 'PUT'),

    deleteBranch: (sessionId: string) =>
        apiRequest<{ ok: true }>(`${base(sessionId)}/branch`, { method: 'DELETE' }),
}
