import { createHash } from 'node:crypto'

import { createRepoInstallationToken, isValidBranchName } from '@december/shared'

import { redisClient } from '../../config/redis'
import { env } from '../../env'
import { AppError } from '../../shared/appError'
import { sessionService } from '../session/session.service'

import { pullRequestRepository } from './pullrequest.repository'
import {
    CONNECT_GITHUB_MESSAGE,
    CONNECT_GITHUB_VIEWED_MESSAGE,
    DETAIL_QUERY,
    FILES_VIEWED_QUERY,
    GithubRequestError,
    MARK_VIEWED_MUTATION,
    MAX_ANNOTATED_RUNS,
    MAX_ANNOTATIONS,
    MAX_COMMITS,
    MAX_FILE_PAGES,
    NO_PULL_REQUEST_MESSAGE,
    NOT_FOUND_MESSAGE,
    PULL_REQUEST_NOT_FOUND_MESSAGE,
    NO_WRITE_MESSAGE,
    PULL_REQUEST_CACHE_SECONDS,
    READY_FOR_REVIEW_MUTATION,
    RESOLVE_THREAD_MUTATION,
    THREAD_OWNER_QUERY,
    TIMELINE_QUERY,
    UNMARK_VIEWED_MUTATION,
    UNRESOLVE_THREAD_MUTATION,
    branchApiPath,
    callWithTokenFallback,
    canPushWith,
    findCommitSha,
    githubGraphql,
    githubRequest,
    isFailedCheck,
    pullRequestSocket,
    repoApiPath,
    shapeTimeline,
    toRepoRole,
    sortChecks,
    summarizeRollup,
    toActor,
    toAnnotation,
    toMergeMethods,
    toNewestFirst,
    toPrCommit,
    toPrFile,
    toPrState,
    toPullRequestError,
    toPullRequestWebhookTarget,
    toReviewDecision,
    toRunCheck,
    toStatusCheck,
    toViewedMap,
} from './pullrequest.utils'

import type {
    CachedView,
    DeletePullRequestBranch,
    ForgetAppToken,
    GetAppToken,
    GetPullRequestChecks,
    GetPullRequestCommits,
    GetPullRequestDetail,
    GetPullRequestFiles,
    GetPullRequestNodeId,
    GetPullRequestTimeline,
    GetViewerLogin,
    GithubAuth,
    GithubTokenSource,
    InvalidatePullRequestCache,
    LoadPullRequestCommits,
    LoadPullRequestContext,
    LoadPullRequestDetail,
    MarkPullRequestReady,
    MergeMethod,
    MergePullRequest,
    NotifyPullRequestWebhook,
    PostPullRequestComment,
    PrCheck,
    PrCommit,
    PrFile,
    PullRequestChecks,
    PullRequestCommits,
    PullRequestContext,
    PullRequestDetail,
    PullRequestFiles,
    PullRequestTimeline,
    ReadViewedFiles,
    RepoRole,
    ResolvePullRequestThread,
    SetPullRequestFileViewed,
    SetPullRequestState,
    SubmitPullRequestReview,
    UserRepoRole,
    WithGithubToken,
} from './pullrequest.types'

// an installation token lives an hour; kept half of that in this process only
const APP_TOKEN_MS = 30 * 60 * 1000
const appTokens = new Map<string, { token: string; expiresAt: number }>()

// the viewer's GitHub login changes only with a new token
const LOGIN_CACHE_SECONDS = 60 * 60

/** the Redis client for the view cache; none in tests or while Redis is down */
const cacheClient = () => {
    if (env.NODE_ENV === 'test') return null
    return redisClient && redisClient.status === 'ready' ? redisClient : null
}

const cacheKeyOf = (sessionId: string, key: string) => `pr_review:${sessionId}:${key}`
const cacheIndexOf = (sessionId: string) => `pr_review:${sessionId}:keys`
const cacheGenerationOf = (sessionId: string) => `pr_review:${sessionId}:gen`

/**
 * the session of this user with a GitHub pull request, or 404 / 409. with a number, that
 * pull request must be one of the session's (404 else); with none, the newest
 */
const loadContext = async (data: LoadPullRequestContext): Promise<PullRequestContext> => {
    const { userId, sessionId, number: asked } = data
    const session = await pullRequestRepository.findPullRequestSession(sessionId, userId)
    if (!session) {
        throw new AppError('Session not found', 404)
    }
    if (
        asked !== undefined &&
        asked !== session.prNumber &&
        !(await pullRequestRepository.hasSessionPullRequest({ sessionId, number: asked }))
    ) {
        throw new AppError(PULL_REQUEST_NOT_FOUND_MESSAGE, 404)
    }
    const owner = session.githubRepoOwner
    const name = session.githubRepoName
    const number = asked ?? session.prNumber
    if (session.gitProvider !== 'GITHUB' || !owner || !name || !number) {
        throw new AppError(NO_PULL_REQUEST_MESSAGE, 409)
    }
    return { sessionId, userId, owner, name, repoPath: `${owner}/${name}`, number }
}

const getAppToken = async (data: GetAppToken): Promise<string | null> => {
    const { repoPath } = data
    if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) return null
    const kept = appTokens.get(repoPath.toLowerCase())
    if (kept && kept.expiresAt > Date.now()) return kept.token
    const token = await createRepoInstallationToken({
        appId: env.GITHUB_APP_ID,
        privateKey: env.GITHUB_APP_PRIVATE_KEY,
        repoPath,
    })
    if (token) {
        appTokens.set(repoPath.toLowerCase(), { token, expiresAt: Date.now() + APP_TOKEN_MS })
    }
    return token
}

const forgetAppToken = (data: ForgetAppToken) => {
    const { repoPath } = data
    appTokens.delete(repoPath.toLowerCase())
}

// the user's role on a repository, read with the app token; kept a short while per process
const ROLE_MS = 5 * 60 * 1000
const userRoles = new Map<string, { role: RepoRole; expiresAt: number }>()

/**
 * What the user's own GitHub login may do on the repository, asked with the app token. The
 * app can do more than the user: an app-token call never goes past the user's own role, so
 * dropping the GitHub sign-in never gives more rights. No saved login is no access.
 */
const userRepoRole = async (data: UserRepoRole): Promise<RepoRole> => {
    const { ctx, token } = data
    const key = `${ctx.userId}:${ctx.repoPath.toLowerCase()}`
    const cached = userRoles.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.role

    const login = await pullRequestRepository.findUserGithubLogin(ctx.userId)
    if (!login) return 'none'
    let role: RepoRole = 'none'
    try {
        const { data: answer } = await githubRequest<{ permission?: string }>({
            token,
            path: `${repoApiPath(ctx.owner, ctx.name)}/collaborators/${encodeURIComponent(login)}/permission`,
        })
        role = toRepoRole({ permission: answer?.permission })
    } catch (error) {
        // 404: the login is not a collaborator, so no access; anything else is GitHub's answer
        if (!(error instanceof GithubRequestError && error.status === 404)) throw error
    }
    userRoles.set(key, { role, expiresAt: Date.now() + ROLE_MS })
    return role
}

/**
 * One GitHub step with the user's token, or the December app's when the user has none or
 * GitHub refuses it with 401 (C4-A). An app-token step first checks the user's own role on
 * the repository: reads need access, writes need push. GitHub errors come out as the
 * contract's answers.
 */
const withGithubToken = async <T>(
    data: WithGithubToken<T>
): Promise<{ result: T; auth: GithubAuth }> => {
    const { ctx, call, userOnly = false, isRead = false } = data
    const sources: GithubTokenSource[] = [
        { kind: 'user', get: () => pullRequestRepository.findUserGithubToken(ctx.userId) },
    ]
    if (!userOnly) {
        sources.push({ kind: 'app', get: () => getAppToken({ repoPath: ctx.repoPath }) })
    }
    try {
        return await callWithTokenFallback({
            sources,
            isRead,
            call: async (auth) => {
                if (auth.kind === 'app') {
                    const role = await userRepoRole({ ctx, token: auth.token })
                    if (role === 'none') throw new AppError(CONNECT_GITHUB_MESSAGE, 403)
                    if (!isRead && role !== 'write') throw new AppError(NO_WRITE_MESSAGE, 403)
                    auth.canPush = role === 'write'
                }
                try {
                    return await call(auth)
                } catch (error) {
                    // a token of an app that was taken off the repository: ask for a new one
                    if (
                        auth.kind === 'app' &&
                        error instanceof GithubRequestError &&
                        error.status === 401
                    ) {
                        forgetAppToken({ repoPath: ctx.repoPath })
                    }
                    throw error
                }
            },
        })
    } catch (error) {
        if (
            userOnly &&
            error instanceof AppError &&
            error.statusCode === 403 &&
            error.message === CONNECT_GITHUB_MESSAGE
        ) {
            throw new AppError(CONNECT_GITHUB_VIEWED_MESSAGE, 409)
        }
        throw toPullRequestError(error)
    }
}

/** a view from the cache, or loaded and kept for 30 s; no cache without Redis */
const cachedView = async <T>(data: CachedView<T>): Promise<T> => {
    const { ctx, key, load } = data
    const { sessionId } = ctx
    const redis = cacheClient()
    if (!redis) return load()

    // each pull request of the session has its own views; a write clears them all
    const fullKey = cacheKeyOf(sessionId, `${ctx.number}:${key}`)
    let generation: string | null = null
    try {
        const [raw, gen] = await redis.mget(fullKey, cacheGenerationOf(sessionId))
        if (raw) return JSON.parse(raw) as T
        generation = gen ?? null
    } catch (error) {
        console.warn('[PullRequest] could not read the cache', error)
    }

    const fresh = await load()
    try {
        // a write or a webhook during the load: what was loaded may be old, keep nothing
        const now = await redis.get(cacheGenerationOf(sessionId))
        if ((now ?? null) === generation) {
            const index = cacheIndexOf(sessionId)
            await redis
                .multi()
                .set(fullKey, JSON.stringify(fresh), 'EX', PULL_REQUEST_CACHE_SECONDS)
                .sadd(index, fullKey)
                .expire(index, PULL_REQUEST_CACHE_SECONDS * 4)
                .exec()
        }
    } catch (error) {
        console.warn('[PullRequest] could not write the cache', error)
    }
    return fresh
}

/** clears every view of a session (a write from the tab, a webhook) */
const invalidateCache = async (data: InvalidatePullRequestCache) => {
    const { sessionId } = data
    const redis = cacheClient()
    if (!redis) return
    try {
        const index = cacheIndexOf(sessionId)
        const keys = await redis.smembers(index)
        const generation = cacheGenerationOf(sessionId)
        await redis
            .multi()
            .del(index, ...keys)
            .incr(generation)
            .expire(generation, 60 * 60)
            .exec()
    } catch (error) {
        console.warn('[PullRequest] could not clear the cache', error)
    }
}

/** the GitHub login of a user token (GET /user), or null when GitHub does not say */
const getViewerLogin = async (data: GetViewerLogin): Promise<string | null> => {
    const { userId, token } = data
    const redis = cacheClient()
    // a hash of the token, never the token: a new GitHub account gets a new key
    const key = `pr_review_login:${userId}:${createHash('sha256').update(token).digest('hex').slice(0, 16)}`
    if (redis) {
        try {
            const kept = await redis.get(key)
            if (kept) return kept
        } catch (error) {
            console.warn('[PullRequest] could not read the login cache', error)
        }
    }
    try {
        const { data: user } = await githubRequest<{ login?: string }>({ token, path: '/user' })
        const login = typeof user?.login === 'string' ? user.login : null
        if (login && redis) {
            await redis.set(key, login, 'EX', LOGIN_CACHE_SECONDS).catch((error: unknown) => {
                console.warn('[PullRequest] could not write the login cache', error)
            })
        }
        return login
    } catch (error) {
        // the detail still answers; approve stays on and GitHub refuses it if it must
        console.warn('[PullRequest] could not read the viewer login', error)
        return null
    }
}

const loadDetail = async (data: LoadPullRequestDetail): Promise<PullRequestDetail> => {
    const { ctx } = data
    const { owner, name, number } = ctx
    const { result, auth } = await withGithubToken({
        isRead: true,
        ctx,
        call: (auth) =>
            Promise.all([
                githubRequest<any>({
                    token: auth.token,
                    path: `${repoApiPath(owner, name)}/pulls/${number}`,
                }),
                githubGraphql<any>({
                    token: auth.token,
                    query: DETAIL_QUERY,
                    variables: { owner, name, number },
                    partial: true,
                }),
            ]),
    })
    const [{ data: pr }, graph] = result
    if (!pr || typeof pr.number !== 'number') {
        throw new AppError(NOT_FOUND_MESSAGE, 404)
    }
    const repo = graph?.repository ?? null
    const graphPr = repo?.pullRequest ?? null

    const state = toPrState(pr)
    const author = toActor(pr.user)
    const headRef: string = pr.head?.ref ?? ''
    const headRepoFullName: string | null = pr.head?.repo?.full_name ?? null
    const baseRepoFullName: string = pr.base?.repo?.full_name ?? ctx.repoPath
    const defaultBranch: string | null =
        repo?.defaultBranchRef?.name ?? pr.base?.repo?.default_branch ?? null
    // GraphQL headRef is null once the branch (or the fork) is gone
    const headBranchExists = graphPr ? Boolean(graphPr.headRef) : Boolean(pr.head?.repo)

    const login =
        auth.kind === 'user'
            ? await getViewerLogin({ userId: ctx.userId, token: auth.token })
            : null
    // the app is installed with write access; a user needs push on the repository
    const canWrite =
        auth.kind === 'app'
            ? !auth.readOnly && auth.canPush === true
            : canPushWith(repo?.viewerPermission)
    const isOwnPullRequest =
        auth.kind === 'app'
            ? Boolean(author?.isDecember)
            : Boolean(login && author && login.toLowerCase() === author.login.toLowerCase())
    const canDeleteBranch =
        canWrite &&
        (state === 'merged' || state === 'closed') &&
        headBranchExists &&
        Boolean(headRef) &&
        headRepoFullName !== null &&
        headRepoFullName.toLowerCase() === baseRepoFullName.toLowerCase() &&
        headRef !== defaultBranch

    const allMethods: MergeMethod[] = ['squash', 'merge', 'rebase']
    return {
        number: pr.number,
        title: pr.title ?? '',
        body: pr.body ?? '',
        state,
        author,
        htmlUrl: pr.html_url ?? `https://github.com/${ctx.repoPath}/pull/${number}`,
        headRef,
        baseRef: pr.base?.ref ?? '',
        headSha: pr.head?.sha ?? '',
        headRepoFullName,
        headBranchExists,
        additions: pr.additions ?? 0,
        deletions: pr.deletions ?? 0,
        changedFiles: pr.changed_files ?? 0,
        commits: pr.commits ?? 0,
        mergeable: typeof pr.mergeable === 'boolean' ? pr.mergeable : null,
        mergeableState: pr.mergeable_state ?? 'unknown',
        mergeMethods: repo ? toMergeMethods(repo) : allMethods,
        reviewDecision: toReviewDecision(graphPr?.reviewDecision),
        checks: summarizeRollup(
            graphPr?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes
        ),
        mergedAt: pr.merged_at ?? null,
        mergedBy: toActor(pr.merged_by),
        closedAt: pr.closed_at ?? null,
        viewer: {
            actingAs: auth.kind,
            login,
            canWrite,
            canMerge: canWrite,
            canApprove: canWrite && !isOwnPullRequest,
            canMarkViewed: auth.kind === 'user',
            canDeleteBranch,
        },
    }
}

const loadCommits = async (data: LoadPullRequestCommits): Promise<PrCommit[]> => {
    const { ctx } = data
    const { owner, name, number } = ctx
    const { result } = await withGithubToken({
        isRead: true,
        ctx,
        call: async (auth) => {
            const all: any[] = []
            // 100 a page; GitHub lists at most 250 commits of a pull request
            for (let page = 1; page <= Math.ceil(MAX_COMMITS / 100); page++) {
                const { data: commits } = await githubRequest<any[]>({
                    token: auth.token,
                    path: `${repoApiPath(owner, name)}/pulls/${number}/commits?per_page=100&page=${page}`,
                })
                const list = Array.isArray(commits) ? commits : []
                all.push(...list)
                if (list.length < 100) break
            }
            return all
        },
    })
    return toNewestFirst(result.map(toPrCommit))
}

/** the GraphQL id of the pull request (mutations take it) */
const getNodeId = async (data: GetPullRequestNodeId): Promise<{ id: string; draft: boolean }> => {
    const { ctx, auth } = data
    const { data: pr } = await githubRequest<{ node_id?: string; draft?: boolean }>({
        token: auth.token,
        path: `${repoApiPath(ctx.owner, ctx.name)}/pulls/${ctx.number}`,
    })
    if (!pr?.node_id) {
        throw new AppError(NOT_FOUND_MESSAGE, 404)
    }
    return { id: pr.node_id, draft: Boolean(pr.draft) }
}

// ---- reads ----

const getPullRequestDetail = async (data: GetPullRequestDetail): Promise<PullRequestDetail> => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    return cachedView({ ctx, key: 'detail', load: () => loadDetail({ ctx }) })
}

const getPullRequestTimeline = async (
    data: GetPullRequestTimeline
): Promise<PullRequestTimeline> => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    return cachedView({
        ctx,
        key: 'timeline',
        load: async () => {
            const { result } = await withGithubToken({
                isRead: true,
                ctx,
                call: async (auth) => {
                    const answer = await githubGraphql<any>({
                        token: auth.token,
                        query: TIMELINE_QUERY,
                        variables: { owner: ctx.owner, name: ctx.name, number: ctx.number },
                        partial: true,
                    })
                    // GraphQL answers 200 with a null repository when this token cannot see
                    // it: read as a 404, so the read moves on to the app token
                    if (!answer?.repository?.pullRequest) {
                        throw new GithubRequestError({ status: 404, message: 'Not Found' })
                    }
                    return answer
                },
            })
            const pullRequest = result?.repository?.pullRequest
            if (!pullRequest) {
                throw new AppError(NOT_FOUND_MESSAGE, 404)
            }
            return shapeTimeline(pullRequest)
        },
    })
}

const getPullRequestCommits = async (data: GetPullRequestCommits): Promise<PullRequestCommits> => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const commits = await cachedView({
        ctx,
        key: 'commits',
        load: () => loadCommits({ ctx }),
    })
    return { commits }
}

const getPullRequestFiles = async (data: GetPullRequestFiles): Promise<PullRequestFiles> => {
    const { userId, sessionId, number: asked, sha } = data
    const ctx = await loadContext({ userId, sessionId, number: asked })
    const { owner, name, number } = ctx

    if (sha) {
        // only a commit of this pull request: the route is not a window on the whole repository
        const commits = await cachedView({
            ctx,
            key: 'commits',
            load: () => loadCommits({ ctx }),
        })
        const fullSha = findCommitSha(commits, sha)
        if (!fullSha) {
            throw new AppError('This commit is not in the pull request.', 400)
        }
        return cachedView({
            ctx,
            key: `files:${fullSha.toLowerCase()}`,
            load: async () => {
                const { result } = await withGithubToken({
                    isRead: true,
                    ctx,
                    call: (auth) =>
                        githubRequest<any>({
                            token: auth.token,
                            path: `${repoApiPath(owner, name)}/commits/${fullSha}`,
                        }),
                })
                const files: PrFile[] = (
                    Array.isArray(result.data?.files) ? result.data.files : []
                ).map((file: any) => toPrFile(file, null))
                const truncated = /rel="next"/.test(result.headers.get('link') ?? '')
                return { files, truncated, sha: fullSha, headSha: null }
            },
        })
    }

    return cachedView({
        ctx,
        key: 'files',
        load: async () => {
            const { result } = await withGithubToken({
                isRead: true,
                ctx,
                call: async (auth) => {
                    // the head these files belong to, read first: line comments are anchored
                    // to it, not to a head read at another moment
                    const { data: pr } = await githubRequest<{ head?: { sha?: string } }>({
                        token: auth.token,
                        path: `${repoApiPath(owner, name)}/pulls/${number}`,
                    })
                    const headSha = pr?.head?.sha ?? null
                    const viewed =
                        auth.kind === 'user'
                            ? readViewedFiles({ ctx, token: auth.token })
                            : Promise.resolve(null)
                    const raw: any[] = []
                    let truncated = false
                    for (let page = 1; page <= MAX_FILE_PAGES; page++) {
                        const { data: files, headers } = await githubRequest<any[]>({
                            token: auth.token,
                            path: `${repoApiPath(owner, name)}/pulls/${number}/files?per_page=100&page=${page}`,
                        })
                        const list = Array.isArray(files) ? files : []
                        raw.push(...list)
                        if (list.length < 100) break
                        if (page === MAX_FILE_PAGES) {
                            truncated = /rel="next"/.test(headers.get('link') ?? '')
                        }
                    }
                    return { raw, truncated, viewed: await viewed, headSha }
                },
            })
            return {
                files: result.raw.map((file) => toPrFile(file, result.viewed)),
                truncated: result.truncated,
                sha: null,
                headSha: result.headSha,
            }
        },
    })
}

/** the viewed state of the files (only the user's token has one); null when unknown */
const readViewedFiles = async (data: ReadViewedFiles): Promise<Map<string, boolean> | null> => {
    const { ctx, token } = data
    try {
        const nodes: unknown[] = []
        let after: string | null = null
        for (let page = 1; page <= MAX_FILE_PAGES; page++) {
            const answer: any = await githubGraphql<any>({
                token,
                query: FILES_VIEWED_QUERY,
                variables: { owner: ctx.owner, name: ctx.name, number: ctx.number, after },
            })
            const files = answer?.repository?.pullRequest?.files
            nodes.push(...(Array.isArray(files?.nodes) ? files.nodes : []))
            if (!files?.pageInfo?.hasNextPage) break
            after = files.pageInfo.endCursor ?? null
        }
        return toViewedMap(nodes)
    } catch (error) {
        // the files still show; the Viewed boxes start empty
        console.warn('[PullRequest] could not read the viewed files', error)
        return null
    }
}

const getPullRequestChecks = async (data: GetPullRequestChecks): Promise<PullRequestChecks> => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const { owner, name } = ctx
    const detail = await cachedView({ ctx, key: 'detail', load: () => loadDetail({ ctx }) })
    const headSha = detail.headSha
    if (!headSha) {
        return { headSha, checks: [] }
    }

    return cachedView({
        ctx,
        key: `checks:${headSha.toLowerCase()}`,
        load: async () => {
            const { result } = await withGithubToken({
                isRead: true,
                ctx,
                call: async (auth) => {
                    const base = `${repoApiPath(owner, name)}/commits/${headSha}`
                    // the first 100 check runs and statuses; v1 does not page past them
                    const [runs, status] = await Promise.all([
                        githubRequest<any>({
                            token: auth.token,
                            path: `${base}/check-runs?per_page=100`,
                        }),
                        githubRequest<any>({
                            token: auth.token,
                            path: `${base}/status?per_page=100`,
                        }),
                    ])
                    const checkRuns: any[] = Array.isArray(runs.data?.check_runs)
                        ? runs.data.check_runs
                        : []
                    const statuses: any[] = Array.isArray(status.data?.statuses)
                        ? status.data.statuses
                        : []

                    const checks: PrCheck[] = checkRuns.map((run) => toRunCheck(run))
                    const annotated = checks
                        .map((check, index) => ({ check, run: checkRuns[index] }))
                        .filter(
                            ({ check, run }) =>
                                isFailedCheck(check) && Number(run?.output?.annotations_count) > 0
                        )
                        .slice(0, MAX_ANNOTATED_RUNS)
                    await Promise.all(
                        annotated.map(async ({ check, run }) => {
                            try {
                                const { data: annotations } = await githubRequest<any[]>({
                                    token: auth.token,
                                    path: `${repoApiPath(owner, name)}/check-runs/${encodeURIComponent(String(run.id))}/annotations?per_page=${MAX_ANNOTATIONS}`,
                                })
                                check.annotations = (Array.isArray(annotations) ? annotations : [])
                                    .slice(0, MAX_ANNOTATIONS)
                                    .map(toAnnotation)
                            } catch (error) {
                                // the run still shows with its summary
                                console.warn('[PullRequest] could not read annotations', error)
                            }
                        })
                    )
                    return sortChecks([...checks, ...statuses.map(toStatusCheck)])
                },
            })
            return { headSha, checks: result }
        },
    })
}

// ---- writes ----

const postPullRequestComment = async (data: PostPullRequestComment) => {
    const { userId, sessionId, number, body, replyTo } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const repo = repoApiPath(ctx.owner, ctx.name)
    await withGithubToken({
        ctx,
        call: (auth) =>
            githubRequest({
                token: auth.token,
                method: 'POST',
                path: replyTo
                    ? `${repo}/pulls/${ctx.number}/comments/${replyTo}/replies`
                    : `${repo}/issues/${ctx.number}/comments`,
                body: { body },
            }),
    })
    await invalidateCache({ sessionId })
    return { ok: true as const }
}

const submitPullRequestReview = async (data: SubmitPullRequestReview) => {
    const { userId, sessionId, number, event, body, commitId, comments } = data
    const ctx = await loadContext({ userId, sessionId, number })
    await withGithubToken({
        ctx,
        call: (auth) =>
            githubRequest({
                token: auth.token,
                method: 'POST',
                path: `${repoApiPath(ctx.owner, ctx.name)}/pulls/${ctx.number}/reviews`,
                body: {
                    commit_id: commitId,
                    event,
                    ...(body ? { body } : {}),
                    ...(comments.length > 0
                        ? {
                              comments: comments.map((comment) => ({
                                  path: comment.path,
                                  line: comment.line,
                                  side: comment.side,
                                  body: comment.body,
                                  ...(comment.startLine !== undefined
                                      ? { start_line: comment.startLine, start_side: comment.side }
                                      : {}),
                              })),
                          }
                        : {}),
                },
            }),
    })
    await invalidateCache({ sessionId })
    return { ok: true as const }
}

const mergePullRequest = async (data: MergePullRequest) => {
    const { userId, sessionId, number, method, sha } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const { result } = await withGithubToken({
        ctx,
        call: (auth) =>
            githubRequest<{ merged?: boolean; sha?: string; message?: string }>({
                token: auth.token,
                method: 'PUT',
                path: `${repoApiPath(ctx.owner, ctx.name)}/pulls/${ctx.number}/merge`,
                // GitHub refuses (409) when the head is not the one the user saw
                body: { merge_method: method, sha },
            }),
    })
    await invalidateCache({ sessionId })
    if (!result.data?.merged) {
        throw new AppError(result.data?.message || 'GitHub did not merge the pull request.', 409)
    }

    // the row says merged at once. the webhook that follows sees it merged already, so a
    // merge from this tab does not archive the session (Q2: the tab offers it)
    const now = new Date()
    await pullRequestRepository.savePullRequestState({
        sessionId,
        number: ctx.number,
        state: 'merged',
        mergedAt: now,
        closedAt: now,
    })
    await sessionService.invalidateRecentSessions({ userId })
    return { merged: true as const, sha: result.data.sha ?? sha }
}

const markPullRequestReady = async (data: MarkPullRequestReady) => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const { result: wasDraft } = await withGithubToken({
        ctx,
        call: async (auth) => {
            const node = await getNodeId({ ctx, auth })
            if (!node.draft) return false
            await githubGraphql({
                token: auth.token,
                query: READY_FOR_REVIEW_MUTATION,
                variables: { id: node.id },
            })
            return true
        },
    })
    await invalidateCache({ sessionId })
    // a pull request that was no draft (a stale tab, a double click) keeps its saved state:
    // a merged or closed one must not read as open again
    if (wasDraft) {
        await pullRequestRepository.savePullRequestState({
            sessionId,
            number: ctx.number,
            state: 'open',
        })
        await sessionService.invalidateRecentSessions({ userId })
    }
    return { ok: true as const }
}

const setPullRequestState = async (data: SetPullRequestState) => {
    const { userId, sessionId, number, state } = data
    const ctx = await loadContext({ userId, sessionId, number })
    const { result } = await withGithubToken({
        ctx,
        call: (auth) =>
            githubRequest<any>({
                token: auth.token,
                method: 'PATCH',
                path: `${repoApiPath(ctx.owner, ctx.name)}/pulls/${ctx.number}`,
                body: { state },
            }),
    })
    await invalidateCache({ sessionId })
    const pr = result.data ?? {}
    const saved = toPrState({ ...pr, state: pr.state ?? state })
    await pullRequestRepository.savePullRequestState({
        sessionId,
        number: ctx.number,
        state: saved,
        closedAt: saved === 'closed' ? new Date(pr.closed_at ?? Date.now()) : null,
    })
    await sessionService.invalidateRecentSessions({ userId })
    return { ok: true as const }
}

const resolvePullRequestThread = async (data: ResolvePullRequestThread) => {
    const { userId, sessionId, number, threadId, resolved } = data
    const ctx = await loadContext({ userId, sessionId, number })
    await withGithubToken({
        ctx,
        call: async (auth) => {
            // a thread id from the web is checked to be of this pull request first
            const owner = await githubGraphql<any>({
                token: auth.token,
                query: THREAD_OWNER_QUERY,
                variables: { id: threadId },
                partial: true,
            }).catch((error: unknown) => {
                if (error instanceof GithubRequestError && error.status === 404) return null
                throw error
            })
            const pullRequest = owner?.node?.pullRequest
            const sameRepo =
                typeof pullRequest?.repository?.nameWithOwner === 'string' &&
                pullRequest.repository.nameWithOwner.toLowerCase() === ctx.repoPath.toLowerCase()
            if (!pullRequest || pullRequest.number !== ctx.number || !sameRepo) {
                throw new AppError('Review thread not found.', 404)
            }
            return githubGraphql({
                token: auth.token,
                query: resolved ? RESOLVE_THREAD_MUTATION : UNRESOLVE_THREAD_MUTATION,
                variables: { id: threadId },
            })
        },
    })
    await invalidateCache({ sessionId })
    return { ok: true as const }
}

const setPullRequestFileViewed = async (data: SetPullRequestFileViewed) => {
    const { userId, sessionId, number, path, viewed } = data
    const ctx = await loadContext({ userId, sessionId, number })
    await withGithubToken({
        ctx,
        // GitHub keeps viewed files per user: the app cannot mark them
        userOnly: true,
        call: async (auth) => {
            const node = await getNodeId({ ctx, auth })
            return githubGraphql({
                token: auth.token,
                query: viewed ? MARK_VIEWED_MUTATION : UNMARK_VIEWED_MUTATION,
                variables: { id: node.id, path },
            })
        },
    })
    await invalidateCache({ sessionId })
    return { ok: true as const }
}

const deletePullRequestBranch = async (data: DeletePullRequestBranch) => {
    const { userId, sessionId, number } = data
    const ctx = await loadContext({ userId, sessionId, number })
    // read now, not from the cache: the branch must still be safe to delete
    const detail = await loadDetail({ ctx })
    if (!detail.viewer.canDeleteBranch || !isValidBranchName(detail.headRef)) {
        throw new AppError('This branch cannot be deleted.', 409)
    }
    await withGithubToken({
        ctx,
        call: (auth) =>
            githubRequest({
                token: auth.token,
                method: 'DELETE',
                path: `${repoApiPath(ctx.owner, ctx.name)}/git/refs/heads/${branchApiPath(detail.headRef)}`,
            }),
    })
    await invalidateCache({ sessionId })
    return { ok: true as const }
}

// ---- live updates (C11-A) ----

/**
 * A GitHub webhook about pull requests: the sessions of those pull requests drop their
 * cached views and the open tabs are told to read them again.
 */
const notifyPullRequestWebhook = async (data: NotifyPullRequestWebhook) => {
    const { event, payload } = data
    const target = toPullRequestWebhookTarget(event, payload)
    if (!target) return { notified: 0 }
    const sessions = await pullRequestRepository.findSessionsForPullRequests(target)
    if (sessions.length === 0) return { notified: 0 }

    const io = await pullRequestSocket.io()
    const cleared = new Set<string>()
    for (const session of sessions) {
        if (!cleared.has(session.id)) {
            cleared.add(session.id)
            await invalidateCache({ sessionId: session.id })
        }
        io?.to(`session:${session.id}`).emit('pull_request_updated', {
            sessionId: session.id,
            number: session.number,
            event,
        })
    }
    return { notified: sessions.length }
}

export const pullRequestService = {
    getPullRequestDetail,
    getPullRequestTimeline,
    getPullRequestCommits,
    getPullRequestFiles,
    getPullRequestChecks,
    postPullRequestComment,
    submitPullRequestReview,
    mergePullRequest,
    markPullRequestReady,
    setPullRequestState,
    resolvePullRequestThread,
    setPullRequestFileViewed,
    deletePullRequestBranch,
    notifyPullRequestWebhook,
}
