/**
 * The pull request review routes of a session (`/session/:id/pull-request/...`): the shapes
 * the server sends. Field names follow the shared contract of the server module.
 */

export type PrActor = { login: string; isBot: boolean; isDecember: boolean }
export type PrState = 'open' | 'draft' | 'merged' | 'closed'
export type MergeMethod = 'squash' | 'merge' | 'rebase'

export interface PullRequestViewer {
    /** which token answered: the user's GitHub sign-in, or the December app */
    actingAs: 'user' | 'app'
    login: string | null
    canWrite: boolean
    canMerge: boolean
    /** false when the viewer opened the pull request (GitHub refuses) */
    canApprove: boolean
    canMarkViewed: boolean
    canDeleteBranch: boolean
}

export interface PullRequestDetail {
    number: number
    title: string
    body: string
    state: PrState
    author: PrActor | null
    htmlUrl: string
    headRef: string
    baseRef: string
    headSha: string
    headRepoFullName: string | null
    headBranchExists: boolean
    additions: number
    deletions: number
    changedFiles: number
    commits: number
    /** null while GitHub works it out */
    mergeable: boolean | null
    mergeableState: string
    mergeMethods: MergeMethod[]
    reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null
    checks: { total: number; passed: number; failed: number; pending: number }
    mergedAt: string | null
    mergedBy: PrActor | null
    closedAt: string | null
    viewer: PullRequestViewer
}

export interface PrComment {
    id: number
    author: PrActor | null
    body: string
    createdAt: string
}

export interface PrThread {
    /** GraphQL node id, for resolve */
    id: string
    isResolved: boolean
    isOutdated: boolean
    path: string
    line: number | null
    startLine: number | null
    side: 'LEFT' | 'RIGHT'
    diffHunk: string
    /** databaseId: the REST id, for replies */
    comments: (PrComment & { databaseId: number })[]
}

export type PrReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed'

export type PrTimelineEvent =
    | 'merged'
    | 'closed'
    | 'reopened'
    | 'ready_for_review'
    | 'converted_to_draft'
    | 'force_pushed'
    | 'head_ref_deleted'

export type TimelineItem =
    | { kind: 'comment'; id: string; createdAt: string; comment: PrComment }
    | {
          kind: 'review'
          id: string
          createdAt: string
          author: PrActor | null
          state: PrReviewState
          body: string
          threads: PrThread[]
      }
    | {
          kind: 'commits'
          id: string
          createdAt: string
          author: PrActor | null
          count: number
          lastSha: string
      }
    | {
          kind: 'event'
          id: string
          createdAt: string
          actor: PrActor | null
          event: PrTimelineEvent
      }

export interface PullRequestTimeline {
    /** oldest first */
    items: TimelineItem[]
    /** every thread once, for Files changed */
    threads: PrThread[]
}

export interface PrFile {
    path: string
    previousPath: string | null
    status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged'
    additions: number
    deletions: number
    /** null for a binary or too large file */
    patch: string | null
    /** null for one commit, or when not known */
    viewed: boolean | null
}

export interface PullRequestFiles {
    files: PrFile[]
    truncated: boolean
    sha: string | null
    /** the head these files were read at; line comments are anchored to it */
    headSha?: string | null
}

export interface PrCommit {
    sha: string
    /** the first line */
    message: string
    author: PrActor | null
    authorName: string | null
    date: string
}

export interface PullRequestCommits {
    /** newest first */
    commits: PrCommit[]
}

export type PrCheckConclusion =
    | 'success'
    | 'failure'
    | 'neutral'
    | 'cancelled'
    | 'skipped'
    | 'timed_out'
    | 'action_required'
    | 'stale'

export interface PrCheck {
    id: string
    name: string
    status: 'queued' | 'in_progress' | 'completed'
    conclusion: PrCheckConclusion | null
    startedAt: string | null
    completedAt: string | null
    detailsUrl: string | null
    summary: string | null
    annotations: {
        path: string
        line: number | null
        level: 'notice' | 'warning' | 'failure'
        message: string
    }[]
}

export interface PullRequestChecks {
    headSha: string
    /** failed first, then running, then the rest */
    checks: PrCheck[]
}

export type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'

export interface ReviewLineComment {
    path: string
    line: number
    startLine?: number
    side: 'LEFT' | 'RIGHT'
    body: string
}

/** the socket event a GitHub webhook for the session's pull request sends */
export interface PullRequestUpdatedEvent {
    sessionId: string
    number: number
    event: string
}
