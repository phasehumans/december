import { AppError } from '../../shared/appError'
import { isDecemberBotLogin } from '../githubapp/githubapp.utils'

import type {
    CallWithTokenFallback,
    GithubAuth,
    GithubGraphqlRequest,
    GithubRequest,
    GithubResponse,
    MergeMethod,
    PrActor,
    PrCheck,
    PrCheckAnnotation,
    PrCheckConclusion,
    PrCheckStatus,
    PrChecksSummary,
    PrComment,
    PrCommit,
    PrFile,
    PrFileStatus,
    PrState,
    PrThread,
    PullRequestTimeline,
    PullRequestWebhookTarget,
    RepoRole,
    ReviewDecision,
    ReviewState,
    TimelineEventName,
    TimelineItem,
    ToRepoRole,
} from './pullrequest.types'

const GITHUB_API = 'https://api.github.com'
const GITHUB_TIMEOUT_MS = 10_000
// every view is kept this long; a write and a webhook clear it
export const PULL_REQUEST_CACHE_SECONDS = 30
// files of a pull request: 100 a page, 3 pages, then `truncated`
export const MAX_FILE_PAGES = 3
// commits of a pull request: GitHub itself lists at most 250
export const MAX_COMMITS = 250
const MAX_CHECK_SUMMARY = 4000
// annotations are read for at most this many failed runs, this many each
export const MAX_ANNOTATED_RUNS = 5
export const MAX_ANNOTATIONS = 20

export const CONNECT_GITHUB_MESSAGE = 'Connect GitHub to see this pull request.'
export const CONNECT_GITHUB_VIEWED_MESSAGE = 'Connect GitHub to mark files viewed.'
export const NO_PULL_REQUEST_MESSAGE = 'This session has no GitHub pull request.'
export const NOT_FOUND_MESSAGE = 'Pull request not found on GitHub.'
// ?number= of a pull request this session did not open
export const PULL_REQUEST_NOT_FOUND_MESSAGE = 'Pull request not found'
export const NO_WRITE_MESSAGE = 'Your GitHub account cannot change this repository.'
const NO_ANSWER_MESSAGE = 'GitHub did not answer. Try again.'

export const COMMIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i
export const THREAD_ID_PATTERN = /^[A-Za-z0-9_=-]{1,200}$/

/** an error answer of the GitHub API (status 0: no answer at all) */
export class GithubRequestError extends Error {
    status: number
    headers: Headers | null

    constructor(data: { status: number; message: string; headers?: Headers | null }) {
        super(data.message)
        this.name = 'GithubRequestError'
        this.status = data.status
        this.headers = data.headers ?? null
    }
}

const githubHeaders = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'December-App',
})

/** a repository path part for a url */
/**
 * GitHub's collaborator permission (admin, maintain, write, triage, read, none) as what the
 * tab may do: push rights change the pull request, any other access only reads it
 */
export const toRepoRole = (data: ToRepoRole): RepoRole => {
    const { permission } = data
    if (permission === 'admin' || permission === 'maintain' || permission === 'write') {
        return 'write'
    }
    if (permission === 'triage' || permission === 'read') return 'read'
    return 'none'
}

export const repoApiPath = (owner: string, name: string) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`

/** a branch name for a url: each part escaped, the slashes kept (refs/heads/feat/x) */
export const branchApiPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/')

/** GitHub's own words in an error answer, the `errors` list first (422 has the reason there) */
const githubErrorMessage = (body: unknown): string => {
    if (!body || typeof body !== 'object') return ''
    const { message, errors } = body as { message?: unknown; errors?: unknown }
    const reasons = Array.isArray(errors)
        ? errors
              .map((item) =>
                  typeof item === 'string'
                      ? item
                      : item && typeof item === 'object' && typeof item.message === 'string'
                        ? item.message
                        : ''
              )
              .filter(Boolean)
        : []
    if (reasons.length > 0) return reasons.join('. ')
    return typeof message === 'string' ? message : ''
}

/** one GitHub REST call; any answer but 2xx throws a GithubRequestError */
export const githubRequest = async <T>(data: GithubRequest): Promise<GithubResponse<T>> => {
    const { token, method = 'GET', path, body } = data
    let res: Response
    let text: string
    try {
        res = await fetch(`${GITHUB_API}${path}`, {
            method,
            headers: {
                ...githubHeaders(token),
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        })
        text = await res.text()
    } catch (error) {
        // a timeout or a dropped connection: no answer
        throw new GithubRequestError({
            status: 0,
            message: error instanceof Error ? error.message : String(error),
        })
    }

    let parsed: unknown = null
    if (text) {
        try {
            parsed = JSON.parse(text)
        } catch {
            // Intentionally swallowed: a body that is not JSON is read as no body
            parsed = null
        }
    }

    if (!res.ok) {
        throw new GithubRequestError({
            status: res.status,
            message: githubErrorMessage(parsed),
            headers: res.headers,
        })
    }
    return { data: parsed as T, headers: res.headers }
}

// GraphQL answers 200 with `errors`; their type says what REST would have answered
const GRAPHQL_ERROR_STATUS: Record<string, number> = {
    NOT_FOUND: 404,
    FORBIDDEN: 403,
    RATE_LIMITED: 429,
    UNPROCESSABLE: 422,
}

/** one GitHub GraphQL call; errors throw, unless `partial` and some data came back */
export const githubGraphql = async <T>(data: GithubGraphqlRequest): Promise<T> => {
    const { token, query, variables, partial = false } = data
    const { data: answer } = await githubRequest<{
        data?: T | null
        errors?: { type?: string; message?: string }[]
    }>({ token, method: 'POST', path: '/graphql', body: { query, variables } })

    const errors = Array.isArray(answer?.errors) ? answer.errors : []
    if (errors.length > 0 && (!partial || !answer?.data)) {
        const first = errors[0]
        throw new GithubRequestError({
            status: GRAPHQL_ERROR_STATUS[first?.type ?? ''] ?? 422,
            message: errors
                .map((error) => error?.message)
                .filter(Boolean)
                .join('. '),
        })
    }
    if (!answer?.data) {
        throw new GithubRequestError({ status: 502, message: 'empty graphql answer' })
    }
    return answer.data
}

/**
 * Calls GitHub with the first token that works: the user's own, then the December app's.
 * A 401 moves on to the next token (C4-A). A read also moves on when the user's token cannot
 * see the repository (404, or a 403 that is not a rate limit); the app's answer is then
 * read-only, so nobody acts past their own role on GitHub. No token at all, or every token
 * refused, is "connect GitHub" (403: the web reads 401 as signed out).
 */
export const callWithTokenFallback = async <T>(
    data: CallWithTokenFallback<T>
): Promise<{ result: T; auth: GithubAuth }> => {
    const { sources, call, isRead = false } = data
    let readOnly = false
    // the user token's own answer, when no app token could take over the read
    let unseen: GithubRequestError | null = null
    for (const source of sources) {
        const token = await source.get()
        if (!token) continue
        const auth: GithubAuth = readOnly
            ? { kind: source.kind, token, readOnly }
            : { kind: source.kind, token }
        try {
            return { result: await call(auth), auth }
        } catch (error) {
            if (!(error instanceof GithubRequestError)) throw error
            if (error.status === 401) continue
            const cannotSee =
                error.status === 404 || (error.status === 403 && !isRateLimited(error))
            if (isRead && cannotSee && source.kind === 'user') {
                readOnly = true
                unseen = error
                continue
            }
            throw error
        }
    }
    if (unseen) throw unseen
    throw new AppError(CONNECT_GITHUB_MESSAGE, 403)
}

/** when GitHub lets the next call in after a rate limit */
const rateLimitRetryAt = (headers: Headers | null, now = Date.now()): Date => {
    const retryAfter = Number(headers?.get('retry-after'))
    if (Number.isFinite(retryAfter) && retryAfter > 0) return new Date(now + retryAfter * 1000)
    const reset = Number(headers?.get('x-ratelimit-reset'))
    if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1000)
    return new Date(now + 60_000)
}

/** HH:MM in UTC: the server does not know the user's time zone */
const formatRetryTime = (at: Date) =>
    `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')} UTC`

const isRateLimited = (error: GithubRequestError) => {
    if (error.status === 429) return true
    if (error.status !== 403) return false
    return (
        error.headers?.get('x-ratelimit-remaining') === '0' ||
        Boolean(error.headers?.get('retry-after')) ||
        /rate limit/i.test(error.message)
    )
}

/**
 * A GitHub error as the answer of a pull request route (the shared contract). Errors that
 * are not GitHub's pass through as they are.
 */
export const toPullRequestError = (error: unknown, now = Date.now()): unknown => {
    if (!(error instanceof GithubRequestError)) return error
    const { status, message } = error
    if (isRateLimited(error)) {
        const at = rateLimitRetryAt(error.headers, now)
        return new AppError(`GitHub rate limit reached. Try again at ${formatRetryTime(at)}.`, 429)
    }
    if (status === 401) return new AppError(CONNECT_GITHUB_MESSAGE, 403)
    if (status === 403) return new AppError(message || 'GitHub refused this.', 403)
    if (status === 404) return new AppError(NOT_FOUND_MESSAGE, 404)
    if (status === 405 || status === 409) {
        return new AppError(message || 'GitHub refused this. Reload and try again.', 409)
    }
    if (status >= 400 && status < 500) {
        return new AppError(message || 'GitHub refused this.', 422)
    }
    return new AppError(NO_ANSWER_MESSAGE, 502)
}

// ---- mapping GitHub answers to the contract ----

const isoOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value ? value : null

const numberOr = (value: unknown, fallback = 0): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback

/** a REST user ({ login, type }) or a GraphQL actor ({ login, __typename }) */
export const toActor = (user: unknown): PrActor | null => {
    if (!user || typeof user !== 'object') return null
    const { login, type, __typename } = user as {
        login?: unknown
        type?: unknown
        __typename?: unknown
    }
    if (typeof login !== 'string' || !login) return null
    return {
        login,
        isBot: type === 'Bot' || __typename === 'Bot' || login.endsWith('[bot]'),
        isDecember: isDecemberBotLogin(login),
    }
}

export const toPrState = (pr: {
    merged?: boolean | null
    merged_at?: string | null
    state?: string | null
    draft?: boolean | null
}): PrState => {
    if (pr.merged || pr.merged_at) return 'merged'
    if (pr.state === 'closed') return 'closed'
    return pr.draft ? 'draft' : 'open'
}

/** the merge methods the repository allows, squash first */
export const toMergeMethods = (repo: {
    squashMergeAllowed?: boolean | null
    mergeCommitAllowed?: boolean | null
    rebaseMergeAllowed?: boolean | null
}): MergeMethod[] => {
    const methods: MergeMethod[] = []
    if (repo.squashMergeAllowed) methods.push('squash')
    if (repo.mergeCommitAllowed) methods.push('merge')
    if (repo.rebaseMergeAllowed) methods.push('rebase')
    return methods
}

export const toReviewDecision = (value: unknown): ReviewDecision | null => {
    if (value === 'APPROVED') return 'approved'
    if (value === 'CHANGES_REQUESTED') return 'changes_requested'
    if (value === 'REVIEW_REQUIRED') return 'review_required'
    return null
}

/** write access on the repository from GraphQL viewerPermission */
export const canPushWith = (permission: unknown) =>
    permission === 'ADMIN' || permission === 'MAINTAIN' || permission === 'WRITE'

const CHECK_CONCLUSIONS: PrCheckConclusion[] = [
    'success',
    'failure',
    'neutral',
    'cancelled',
    'skipped',
    'timed_out',
    'action_required',
    'stale',
]

const toCheckStatus = (value: unknown): PrCheckStatus => {
    const status = typeof value === 'string' ? value.toLowerCase() : ''
    if (status === 'completed') return 'completed'
    if (status === 'in_progress') return 'in_progress'
    // queued, requested, waiting, pending
    return 'queued'
}

const toCheckConclusion = (value: unknown): PrCheckConclusion | null => {
    const conclusion = typeof value === 'string' ? value.toLowerCase() : ''
    if (conclusion === 'startup_failure') return 'failure'
    return CHECK_CONCLUSIONS.includes(conclusion as PrCheckConclusion)
        ? (conclusion as PrCheckConclusion)
        : null
}

const FAILED_CONCLUSIONS: PrCheckConclusion[] = [
    'failure',
    'timed_out',
    'cancelled',
    'action_required',
]

export const isFailedCheck = (check: Pick<PrCheck, 'status' | 'conclusion'>) =>
    check.status === 'completed' &&
    check.conclusion !== null &&
    FAILED_CONCLUSIONS.includes(check.conclusion)

const checkOutcome = (
    check: Pick<PrCheck, 'status' | 'conclusion'>
): 'passed' | 'failed' | 'pending' => {
    if (check.status !== 'completed') return 'pending'
    return isFailedCheck(check) ? 'failed' : 'passed'
}

/** a commit status (an older CI) in the check shape */
export const toStatusCheck = (status: {
    state?: string
    context?: string
    description?: string | null
    target_url?: string | null
    created_at?: string | null
    updated_at?: string | null
}): PrCheck => {
    const state = (status.state || '').toLowerCase()
    const done = state !== 'pending' && state !== 'expected'
    const name = status.context || 'status'
    return {
        id: `status:${name}`,
        name,
        status: done ? 'completed' : 'in_progress',
        conclusion: !done ? null : state === 'success' ? 'success' : 'failure',
        startedAt: isoOrNull(status.created_at),
        completedAt: done ? isoOrNull(status.updated_at) : null,
        detailsUrl: isoOrNull(status.target_url),
        summary: status.description ? status.description.slice(0, MAX_CHECK_SUMMARY) : null,
        annotations: [],
    }
}

/** the title and summary of a check run, one text, at most 4000 characters */
const toCheckSummary = (output: unknown): string | null => {
    if (!output || typeof output !== 'object') return null
    const { title, summary } = output as { title?: unknown; summary?: unknown }
    const text = [title, summary]
        .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
        .map((part) => part.trim())
        .join('\n\n')
    return text ? text.slice(0, MAX_CHECK_SUMMARY) : null
}

export const toAnnotation = (annotation: {
    path?: string
    start_line?: number | null
    annotation_level?: string
    message?: string
    title?: string | null
}): PrCheckAnnotation => {
    const level = annotation.annotation_level
    return {
        path: annotation.path || '',
        line: typeof annotation.start_line === 'number' ? annotation.start_line : null,
        level: level === 'failure' || level === 'warning' ? level : 'notice',
        message: (annotation.message || annotation.title || '').slice(0, 2000),
    }
}

export const toRunCheck = (
    run: {
        id?: number | string
        name?: string
        status?: string
        conclusion?: string | null
        started_at?: string | null
        completed_at?: string | null
        details_url?: string | null
        html_url?: string | null
        output?: unknown
    },
    annotations: PrCheckAnnotation[] = []
): PrCheck => ({
    id: String(run.id ?? run.name ?? ''),
    name: run.name || 'check',
    status: toCheckStatus(run.status),
    conclusion: toCheckConclusion(run.conclusion),
    startedAt: isoOrNull(run.started_at),
    completedAt: isoOrNull(run.completed_at),
    detailsUrl: isoOrNull(run.details_url) ?? isoOrNull(run.html_url),
    summary: toCheckSummary(run.output),
    annotations,
})

/** failed first, then the running ones, then the rest; by name inside each group */
export const sortChecks = (checks: PrCheck[]): PrCheck[] => {
    const rank = (check: PrCheck) => {
        const outcome = checkOutcome(check)
        return outcome === 'failed' ? 0 : outcome === 'pending' ? 1 : 2
    }
    return [...checks].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

const summarizeChecks = (checks: Pick<PrCheck, 'status' | 'conclusion'>[]) => {
    const summary: PrChecksSummary = { total: 0, passed: 0, failed: 0, pending: 0 }
    for (const check of checks) {
        summary.total++
        summary[checkOutcome(check)]++
    }
    return summary
}

/** the counts from GraphQL statusCheckRollup contexts (check runs and commit statuses) */
export const summarizeRollup = (contexts: unknown): PrChecksSummary => {
    const nodes = Array.isArray(contexts) ? contexts : []
    return summarizeChecks(
        nodes
            .filter((node) => node && typeof node === 'object')
            .map((node: any) =>
                node.__typename === 'StatusContext'
                    ? toStatusCheck({ state: node.state, context: 'status' })
                    : {
                          status: toCheckStatus(node.status),
                          conclusion: toCheckConclusion(node.conclusion),
                      }
            )
    )
}

const FILE_STATUSES: PrFileStatus[] = [
    'added',
    'removed',
    'modified',
    'renamed',
    'copied',
    'changed',
    'unchanged',
]

export const toPrFile = (
    file: {
        filename?: string
        previous_filename?: string | null
        status?: string
        additions?: number
        deletions?: number
        patch?: string | null
    },
    viewed: Map<string, boolean> | null
): PrFile => {
    const path = file.filename || ''
    const status = FILE_STATUSES.includes(file.status as PrFileStatus)
        ? (file.status as PrFileStatus)
        : 'modified'
    return {
        path,
        previousPath: file.previous_filename || null,
        status,
        additions: numberOr(file.additions),
        deletions: numberOr(file.deletions),
        // GitHub leaves it out for binary and too large files
        patch: typeof file.patch === 'string' ? file.patch : null,
        viewed: viewed ? (viewed.has(path) ? (viewed.get(path) as boolean) : null) : null,
    }
}

/** GraphQL viewerViewedState per path; DISMISSED (changed since) is not viewed */
export const toViewedMap = (nodes: unknown): Map<string, boolean> => {
    const map = new Map<string, boolean>()
    for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node && typeof node.path === 'string') {
            map.set(node.path, node.viewerViewedState === 'VIEWED')
        }
    }
    return map
}

const firstLine = (text: unknown) =>
    typeof text === 'string' ? (text.split('\n')[0] ?? '').trim() : ''

export const toPrCommit = (commit: {
    sha?: string
    commit?: {
        message?: string
        author?: { name?: string | null; date?: string | null } | null
        committer?: { date?: string | null } | null
    }
    author?: unknown
}): PrCommit => ({
    sha: commit.sha || '',
    message: firstLine(commit.commit?.message),
    author: toActor(commit.author),
    authorName: commit.commit?.author?.name || null,
    date: commit.commit?.author?.date || commit.commit?.committer?.date || '',
})

/** the commits of a pull request newest first (GitHub lists them oldest first) */
export const toNewestFirst = <T>(commits: T[]): T[] => [...commits].reverse().slice(0, MAX_COMMITS)

/** the full sha of a pull request commit a short or long sha names, or null */
export const findCommitSha = (commits: { sha: string }[], sha: string): string | null => {
    const wanted = sha.toLowerCase()
    const found = commits.find((commit) => commit.sha.toLowerCase().startsWith(wanted))
    return found ? found.sha : null
}

// ---- the timeline (one GraphQL query) ----

const REVIEW_STATES: Record<string, ReviewState> = {
    APPROVED: 'approved',
    CHANGES_REQUESTED: 'changes_requested',
    COMMENTED: 'commented',
    DISMISSED: 'dismissed',
}

const TIMELINE_EVENTS: Record<string, TimelineEventName> = {
    MergedEvent: 'merged',
    ClosedEvent: 'closed',
    ReopenedEvent: 'reopened',
    ReadyForReviewEvent: 'ready_for_review',
    ConvertToDraftEvent: 'converted_to_draft',
    HeadRefForcePushedEvent: 'force_pushed',
    HeadRefDeletedEvent: 'head_ref_deleted',
}

const toComment = (node: any): PrComment & { databaseId: number } => ({
    id: numberOr(node?.databaseId),
    databaseId: numberOr(node?.databaseId),
    author: toActor(node?.author),
    body: typeof node?.body === 'string' ? node.body : '',
    createdAt: isoOrNull(node?.createdAt) ?? '',
})

const toThread = (node: any): PrThread & { reviewId: string | null } => {
    const comments = (Array.isArray(node?.comments?.nodes) ? node.comments.nodes : []).map(
        toComment
    )
    const first = Array.isArray(node?.comments?.nodes) ? node.comments.nodes[0] : null
    return {
        id: String(node?.id ?? ''),
        isResolved: Boolean(node?.isResolved),
        isOutdated: Boolean(node?.isOutdated),
        path: typeof node?.path === 'string' ? node.path : '',
        line: typeof node?.line === 'number' ? node.line : null,
        startLine: typeof node?.startLine === 'number' ? node.startLine : null,
        side: node?.diffSide === 'LEFT' ? 'LEFT' : 'RIGHT',
        diffHunk: typeof first?.diffHunk === 'string' ? first.diffHunk : '',
        comments,
        reviewId:
            typeof first?.pullRequestReview?.id === 'string' ? first.pullRequestReview.id : null,
    }
}

/**
 * The GraphQL pull request (timelineItems + reviewThreads) as the timeline of the
 * Conversation view: oldest first, runs of commits grouped, review threads under the
 * review that started them. A reply on a thread is a review of its own on GitHub, with no
 * text and no thread of its own: those are left out (the reply shows in its thread).
 */
export const shapeTimeline = (pullRequest: any): PullRequestTimeline => {
    const shaped = (
        Array.isArray(pullRequest?.reviewThreads?.nodes) ? pullRequest.reviewThreads.nodes : []
    ).map(toThread)
    const threads: PrThread[] = shaped.map(({ reviewId: _reviewId, ...thread }: any) => thread)
    const threadsByReview = new Map<string, PrThread[]>()
    shaped.forEach((thread: PrThread & { reviewId: string | null }, index: number) => {
        if (!thread.reviewId) return
        const list = threadsByReview.get(thread.reviewId) ?? []
        list.push(threads[index] as PrThread)
        threadsByReview.set(thread.reviewId, list)
    })

    const items: TimelineItem[] = []
    const nodes = Array.isArray(pullRequest?.timelineItems?.nodes)
        ? pullRequest.timelineItems.nodes
        : []
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        const type = node.__typename
        if (type === 'IssueComment') {
            items.push({
                kind: 'comment',
                id: String(node.id),
                createdAt: isoOrNull(node.createdAt) ?? '',
                comment: {
                    id: numberOr(node.databaseId),
                    author: toActor(node.author),
                    body: typeof node.body === 'string' ? node.body : '',
                    createdAt: isoOrNull(node.createdAt) ?? '',
                },
            })
            continue
        }
        if (type === 'PullRequestReview') {
            const state = REVIEW_STATES[node.state]
            // a pending review is the viewer's own draft: not part of the timeline
            if (!state) continue
            const body = typeof node.body === 'string' ? node.body : ''
            const reviewThreads = threadsByReview.get(String(node.id)) ?? []
            if (state === 'commented' && !body.trim() && reviewThreads.length === 0) continue
            items.push({
                kind: 'review',
                id: String(node.id),
                createdAt: isoOrNull(node.submittedAt) ?? isoOrNull(node.createdAt) ?? '',
                author: toActor(node.author),
                state,
                body,
                threads: reviewThreads,
            })
            continue
        }
        if (type === 'PullRequestCommit') {
            const commit = node.commit ?? {}
            const sha = typeof commit.oid === 'string' ? commit.oid : ''
            const last = items[items.length - 1]
            if (last?.kind === 'commits') {
                last.count++
                last.lastSha = sha
                continue
            }
            items.push({
                kind: 'commits',
                id: String(node.id),
                createdAt: isoOrNull(commit.committedDate) ?? isoOrNull(commit.authoredDate) ?? '',
                author: toActor(commit.author?.user),
                count: 1,
                lastSha: sha,
            })
            continue
        }
        const event = TIMELINE_EVENTS[type]
        if (event) {
            items.push({
                kind: 'event',
                id: String(node.id),
                createdAt: isoOrNull(node.createdAt) ?? '',
                actor: toActor(node.actor),
                event,
            })
        }
    }
    return { items, threads }
}

// ---- the webhook ----

const PR_EVENTS = [
    'pull_request',
    'pull_request_review',
    'pull_request_review_comment',
    'pull_request_review_thread',
]

/** the repository and the pull request numbers a webhook is about, or null */
export const toPullRequestWebhookTarget = (
    event: unknown,
    payload: any
): PullRequestWebhookTarget | null => {
    const repoOwner = payload?.repository?.owner?.login
    const repoName = payload?.repository?.name
    if (typeof repoOwner !== 'string' || typeof repoName !== 'string') return null

    let numbers: unknown[]
    if (typeof event === 'string' && PR_EVENTS.includes(event)) {
        numbers = [payload?.pull_request?.number]
    } else if (event === 'issue_comment') {
        // a comment on an issue that is not a pull request is not for this tab
        if (!payload?.issue?.pull_request) return null
        numbers = [payload?.issue?.number]
    } else if (event === 'check_run') {
        numbers = (payload?.check_run?.pull_requests ?? []).map((pr: any) => pr?.number)
    } else if (event === 'check_suite') {
        numbers = (payload?.check_suite?.pull_requests ?? []).map((pr: any) => pr?.number)
    } else {
        return null
    }

    const unique = [...new Set(numbers.filter((n): n is number => typeof n === 'number' && n > 0))]
    if (unique.length === 0) return null
    const repoId = payload?.repository?.id
    return {
        ...(typeof repoId === 'number' || (typeof repoId === 'string' && repoId)
            ? { repoId: String(repoId) }
            : {}),
        repoOwner,
        repoName,
        numbers: unique,
    }
}

type SocketRoom = { emit: (event: string, payload: unknown) => unknown }
type SocketServer = { to: (room: string) => SocketRoom }

/**
 * The socket server, loaded when first needed (socket.ts opens Redis connections). Kept
 * on an object so a test can stand in a fake one.
 */
export const pullRequestSocket = {
    io: async (): Promise<SocketServer | null> => {
        try {
            const { getIO } = await import('../../socket')
            return getIO()
        } catch (error) {
            // not started (a script, a test): no live update, the web refetches on focus
            console.warn('[PullRequest] no socket server for the live update', error)
            return null
        }
    },
}

// ---- GraphQL documents ----

const ACTOR = 'login __typename'

export const DETAIL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    squashMergeAllowed
    mergeCommitAllowed
    rebaseMergeAllowed
    viewerPermission
    defaultBranchRef { name }
    pullRequest(number: $number) {
      reviewDecision
      headRef { name }
      commits(last: 1) {
        nodes {
          commit {
            statusCheckRollup {
              contexts(first: 100) {
                nodes {
                  __typename
                  ... on CheckRun { status conclusion }
                  ... on StatusContext { state }
                }
              }
            }
          }
        }
      }
    }
  }
}`

// v1 reads the first 100 timeline items and the first 100 review threads (50 comments
// each) and does not page past them
export const TIMELINE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      timelineItems(first: 100, itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW, PULL_REQUEST_COMMIT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT, HEAD_REF_FORCE_PUSHED_EVENT, HEAD_REF_DELETED_EVENT]) {
        nodes {
          __typename
          ... on IssueComment { id databaseId body createdAt author { ${ACTOR} } }
          ... on PullRequestReview { id state body createdAt submittedAt author { ${ACTOR} } }
          ... on PullRequestCommit { id commit { oid committedDate authoredDate author { user { ${ACTOR} } } } }
          ... on MergedEvent { id createdAt actor { ${ACTOR} } }
          ... on ClosedEvent { id createdAt actor { ${ACTOR} } }
          ... on ReopenedEvent { id createdAt actor { ${ACTOR} } }
          ... on ReadyForReviewEvent { id createdAt actor { ${ACTOR} } }
          ... on ConvertToDraftEvent { id createdAt actor { ${ACTOR} } }
          ... on HeadRefForcePushedEvent { id createdAt actor { ${ACTOR} } }
          ... on HeadRefDeletedEvent { id createdAt actor { ${ACTOR} } }
        }
      }
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path line startLine diffSide
          comments(first: 50) {
            nodes { databaseId body createdAt diffHunk author { ${ACTOR} } pullRequestReview { id } }
          }
        }
      }
    }
  }
}`

export const FILES_VIEWED_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      files(first: 100, after: $after) {
        nodes { path viewerViewedState }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`

export const THREAD_OWNER_QUERY = `query($id: ID!) {
  node(id: $id) {
    ... on PullRequestReviewThread {
      pullRequest { number repository { nameWithOwner } }
    }
  }
}`

export const RESOLVE_THREAD_MUTATION = `mutation($id: ID!) {
  resolveReviewThread(input: { threadId: $id }) { thread { id isResolved } }
}`

export const UNRESOLVE_THREAD_MUTATION = `mutation($id: ID!) {
  unresolveReviewThread(input: { threadId: $id }) { thread { id isResolved } }
}`

export const READY_FOR_REVIEW_MUTATION = `mutation($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id isDraft } }
}`

export const MARK_VIEWED_MUTATION = `mutation($id: ID!, $path: String!) {
  markFileAsViewed(input: { pullRequestId: $id, path: $path }) { pullRequest { id } }
}`

export const UNMARK_VIEWED_MUTATION = `mutation($id: ID!, $path: String!) {
  unmarkFileAsViewed(input: { pullRequestId: $id, path: $path }) { pullRequest { id } }
}`
