// the pull request tab of a session (GitHub only): the shapes the web reads. field names are
// the shared contract with the web, keep them as they are

export type PrActor = { login: string; isBot: boolean; isDecember: boolean }
export type PrState = 'open' | 'draft' | 'merged' | 'closed'
export type MergeMethod = 'squash' | 'merge' | 'rebase'
export type ReviewDecision = 'approved' | 'changes_requested' | 'review_required'
export type ReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed'
export type TimelineEventName =
    | 'merged'
    | 'closed'
    | 'reopened'
    | 'ready_for_review'
    | 'converted_to_draft'
    | 'force_pushed'
    | 'head_ref_deleted'

export type PrChecksSummary = { total: number; passed: number; failed: number; pending: number }

export type PrViewer = {
    actingAs: 'user' | 'app'
    login: string | null
    canWrite: boolean
    canMerge: boolean
    canApprove: boolean
    canMarkViewed: boolean
    canDeleteBranch: boolean
}

export type PullRequestDetail = {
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
    mergeable: boolean | null
    mergeableState: string
    mergeMethods: MergeMethod[]
    reviewDecision: ReviewDecision | null
    checks: PrChecksSummary
    mergedAt: string | null
    mergedBy: PrActor | null
    closedAt: string | null
    viewer: PrViewer
}

export type PrComment = { id: number; author: PrActor | null; body: string; createdAt: string }

export type PrThread = {
    id: string
    isResolved: boolean
    isOutdated: boolean
    path: string
    line: number | null
    startLine: number | null
    side: 'LEFT' | 'RIGHT'
    diffHunk: string
    comments: (PrComment & { databaseId: number })[]
}

export type TimelineItem =
    | { kind: 'comment'; id: string; createdAt: string; comment: PrComment }
    | {
          kind: 'review'
          id: string
          createdAt: string
          author: PrActor | null
          state: ReviewState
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
          event: TimelineEventName
      }

export type PullRequestTimeline = { items: TimelineItem[]; threads: PrThread[] }

export type PrFileStatus =
    | 'added'
    | 'removed'
    | 'modified'
    | 'renamed'
    | 'copied'
    | 'changed'
    | 'unchanged'

export type PrFile = {
    path: string
    previousPath: string | null
    status: PrFileStatus
    additions: number
    deletions: number
    patch: string | null
    viewed: boolean | null
}

// headSha: the head the files were read at (PR mode); null in single-commit mode
export type PullRequestFiles = {
    files: PrFile[]
    truncated: boolean
    sha: string | null
    headSha: string | null
}

export type PrCommit = {
    sha: string
    message: string
    author: PrActor | null
    authorName: string | null
    date: string
}

export type PullRequestCommits = { commits: PrCommit[] }

export type PrCheckStatus = 'queued' | 'in_progress' | 'completed'
export type PrCheckConclusion =
    | 'success'
    | 'failure'
    | 'neutral'
    | 'cancelled'
    | 'skipped'
    | 'timed_out'
    | 'action_required'
    | 'stale'

export type PrCheckAnnotation = {
    path: string
    line: number | null
    level: 'notice' | 'warning' | 'failure'
    message: string
}

export type PrCheck = {
    id: string
    name: string
    status: PrCheckStatus
    conclusion: PrCheckConclusion | null
    startedAt: string | null
    completedAt: string | null
    detailsUrl: string | null
    summary: string | null
    annotations: PrCheckAnnotation[]
}

export type PullRequestChecks = { headSha: string; checks: PrCheck[] }

// ---- GitHub access ----

export type GithubTokenKind = 'user' | 'app'
// readOnly: the app answered a read the user's own token could not see
// canPush: with the app token, whether the user's own GitHub login may push to the repository
export type GithubAuth = {
    kind: GithubTokenKind
    token: string
    readOnly?: boolean
    canPush?: boolean
}
export type RepoRole = 'write' | 'read' | 'none'
export type UserRepoRole = { ctx: PullRequestContext; token: string }
export type ToRepoRole = { permission: unknown }
export type GithubTokenSource = { kind: GithubTokenKind; get: () => Promise<string | null> }

export type GithubRequest = {
    token: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    path: string
    body?: unknown
}

export type GithubResponse<T> = { data: T; headers: Headers }

export type GithubGraphqlRequest = {
    token: string
    query: string
    variables: Record<string, unknown>
    // the read queries keep a partial answer (a field the token may not read is null)
    partial?: boolean
}

export type CallWithTokenFallback<T> = {
    sources: GithubTokenSource[]
    call: (auth: GithubAuth) => Promise<T>
    // a read may fall back to the app on 403/404 of the user's token
    isRead?: boolean
}

/** a session and pull request number a webhook is about */
export type PullRequestWebhookSession = { id: string; number: number }

/** the session row a pull request route needs */
export type PullRequestSessionRow = {
    id: string
    userId: string
    gitProvider: 'GITHUB' | 'GITLAB'
    githubRepoOwner: string | null
    githubRepoName: string | null
    githubRepoId: string | null
    prNumber: number | null
    prState: string | null
}

/** a session with a GitHub pull request, ready for the GitHub calls */
export type PullRequestContext = {
    sessionId: string
    userId: string
    owner: string
    name: string
    repoPath: string
    number: number
}

export type PullRequestWebhookTarget = {
    repoId?: string
    repoOwner: string
    repoName: string
    numbers: number[]
}

export type FindSessionsForPullRequests = PullRequestWebhookTarget

export type HasSessionPullRequest = { sessionId: string; number: number }

export type SavePullRequestState = {
    sessionId: string
    /** the pull request the tab changed: the session fields follow only for the newest */
    number: number
    state: PrState
    mergedAt?: Date | null
    closedAt?: Date | null
}

// ---- service inputs ----

/** number: one of the session's pull requests (?number=); none is the newest */
export type PullRequestSessionInput = { userId: string; sessionId: string; number?: number }

export type GetPullRequestDetail = PullRequestSessionInput
export type GetPullRequestTimeline = PullRequestSessionInput
export type GetPullRequestCommits = PullRequestSessionInput
export type GetPullRequestChecks = PullRequestSessionInput
export type GetPullRequestFiles = PullRequestSessionInput & { sha?: string }

export type PostPullRequestComment = PullRequestSessionInput & { body: string; replyTo?: number }

export type ReviewCommentInput = {
    path: string
    line: number
    startLine?: number
    side: 'LEFT' | 'RIGHT'
    body: string
}

export type SubmitPullRequestReview = PullRequestSessionInput & {
    event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'
    body?: string
    commitId: string
    comments: ReviewCommentInput[]
}

export type MergePullRequest = PullRequestSessionInput & { method: MergeMethod; sha: string }
export type MarkPullRequestReady = PullRequestSessionInput
export type SetPullRequestState = PullRequestSessionInput & { state: 'open' | 'closed' }
export type ResolvePullRequestThread = PullRequestSessionInput & {
    threadId: string
    resolved: boolean
}
export type SetPullRequestFileViewed = PullRequestSessionInput & { path: string; viewed: boolean }
export type DeletePullRequestBranch = PullRequestSessionInput

export type NotifyPullRequestWebhook = { event: string; payload: unknown }

// service-private helper inputs
export type LoadPullRequestContext = PullRequestSessionInput
export type GetAppToken = { repoPath: string }
export type ForgetAppToken = { repoPath: string }
export type WithGithubToken<T> = {
    ctx: PullRequestContext
    call: (auth: GithubAuth) => Promise<T>
    // user token only (marking files viewed): GitHub keeps that per user
    userOnly?: boolean
    isRead?: boolean
}
export type CachedView<T> = {
    ctx: PullRequestContext
    key: string
    load: () => Promise<T>
}
export type InvalidatePullRequestCache = { sessionId: string }
export type GetViewerLogin = { userId: string; token: string }
export type LoadPullRequestDetail = { ctx: PullRequestContext }
export type LoadPullRequestCommits = { ctx: PullRequestContext }
export type GetPullRequestNodeId = { ctx: PullRequestContext; auth: GithubAuth }
export type ReadViewedFiles = { ctx: PullRequestContext; token: string }
