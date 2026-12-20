import { generateKeyPairSync } from 'node:crypto'

import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'

import { env } from '../../src/env'
import { pullRequestRepository } from '../../src/modules/pullrequest/pullrequest.repository'
import { pullRequestService } from '../../src/modules/pullrequest/pullrequest.service'
import { pullRequestSocket } from '../../src/modules/pullrequest/pullrequest.utils'
import { sessionService } from '../../src/modules/session/session.service'
import { AppError } from '../../src/shared/appError'

// the pull request tab service against a fake GitHub: which token answers, what the
// answers become, and the live update after a webhook. no call leaves the process

const SESSION = '3f2c9a4e-1b7d-4c8e-9f00-0a1b2c3d4e5f'
const USER = 'user-1'
const HEAD = 'c'.repeat(40)

type Call = { url: string; method: string; token: string; body: any }
type Handler = (call: Call) => Response | undefined

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    })

const originalFetch = globalThis.fetch
const originalAppKey = env.GITHUB_APP_PRIVATE_KEY
let calls: Call[] = []
let repoCounter = 0
let appKey = ''

/** GitHub answers from the handler; the December app install answers for every repository */
const stubGithub = (handler: Handler) => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = input.toString()
        const method = init?.method ?? 'GET'
        const headers = (init?.headers ?? {}) as Record<string, string>
        const token = (headers.Authorization ?? '').replace(/^Bearer /, '')
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
        const call = { url, method, token, body }
        if (url.endsWith('/installation')) return json({ id: 77 })
        if (url.endsWith('/app/installations/77/access_tokens')) {
            return json({ token: 'app-token', expires_at: '2099-01-01T00:00:00Z' })
        }
        calls.push(call)
        return handler(call) ?? json({ message: 'Not Found' }, 404)
    }) as typeof fetch
}

/** a fresh repository name each test: the app token is kept per repository in the process */
const givenSession = (data: Partial<Record<string, unknown>> = {}) => {
    repoCounter++
    const row = {
        id: SESSION,
        userId: USER,
        gitProvider: 'GITHUB' as const,
        githubRepoOwner: 'acme',
        githubRepoName: `web${repoCounter}`,
        githubRepoId: '99',
        prNumber: 482,
        prState: 'open',
        ...data,
    }
    spyOn(pullRequestRepository, 'findPullRequestSession').mockImplementation(
        (async () => row) as any
    )
    return row
}

const givenUserLogin = (login: string | null) =>
    spyOn(pullRequestRepository, 'findUserGithubLogin').mockImplementation(
        (async () => login) as any
    )

// the user's own role on the repository, as GitHub answers it to the app token
const roleHandler =
    (login: string, permission: string): Handler =>
    (call) =>
        call.url.endsWith(`/collaborators/${login}/permission`) ? json({ permission }) : undefined

const givenUserToken = (token: string | null) =>
    spyOn(pullRequestRepository, 'findUserGithubToken').mockImplementation(
        (async () => token) as any
    )

const restPull = (repo: string, extra: Record<string, unknown> = {}) => ({
    number: 482,
    node_id: 'PR_node',
    title: 'Refactor the cart',
    body: 'Moves the cart',
    state: 'open',
    draft: false,
    merged: false,
    merged_at: null,
    closed_at: null,
    merged_by: null,
    user: { login: 'trydecember[bot]', type: 'Bot' },
    html_url: `https://github.com/acme/${repo}/pull/482`,
    head: { ref: 'feat/cart', sha: HEAD, repo: { full_name: `acme/${repo}` } },
    base: { ref: 'main', repo: { full_name: `acme/${repo}`, default_branch: 'main' } },
    additions: 10,
    deletions: 2,
    changed_files: 3,
    commits: 2,
    mergeable: true,
    mergeable_state: 'clean',
    ...extra,
})

const graphDetail = (extra: Record<string, unknown> = {}) => ({
    data: {
        repository: {
            squashMergeAllowed: true,
            mergeCommitAllowed: true,
            rebaseMergeAllowed: false,
            viewerPermission: 'WRITE',
            defaultBranchRef: { name: 'main' },
            pullRequest: {
                reviewDecision: 'REVIEW_REQUIRED',
                headRef: { name: 'feat/cart' },
                commits: {
                    nodes: [
                        {
                            commit: {
                                statusCheckRollup: {
                                    contexts: {
                                        nodes: [
                                            {
                                                __typename: 'CheckRun',
                                                status: 'COMPLETED',
                                                conclusion: 'FAILURE',
                                            },
                                            {
                                                __typename: 'CheckRun',
                                                status: 'COMPLETED',
                                                conclusion: 'SUCCESS',
                                            },
                                        ],
                                    },
                                },
                            },
                        },
                    ],
                },
            },
            ...extra,
        },
    },
})

/** a GitHub that answers the detail reads for this repository */
const detailHandler =
    (repo: string, pull: Record<string, unknown> = {}, login = 'ada'): Handler =>
    (call) => {
        if (call.url.endsWith(`/repos/acme/${repo}/pulls/482`)) return json(restPull(repo, pull))
        if (call.url.endsWith('/graphql')) return json(graphDetail())
        if (call.url.endsWith('/user')) return json({ login })
        return undefined
    }

beforeAll(() => {
    const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    appKey = privateKey
})

afterEach(() => {
    globalThis.fetch = originalFetch
    env.GITHUB_APP_PRIVATE_KEY = originalAppKey
    calls = []
})

afterAll(() => {
    globalThis.fetch = originalFetch
    env.GITHUB_APP_PRIVATE_KEY = originalAppKey
})

describe('the session check', () => {
    it('a session that is not the user is 404, and GitHub is not called', async () => {
        spyOn(pullRequestRepository, 'findPullRequestSession').mockImplementation(
            (async () => null) as any
        )
        stubGithub(() => json({}))
        const error = await pullRequestService
            .getPullRequestDetail({ userId: USER, sessionId: SESSION })
            .catch((e) => e)
        expect(error).toBeInstanceOf(AppError)
        expect(error.statusCode).toBe(404)
        expect(calls).toHaveLength(0)
    })

    it('a GitLab session, or one with no pull request, is 409', async () => {
        stubGithub(() => json({}))
        for (const data of [
            { gitProvider: 'GITLAB' },
            { prNumber: null },
            { githubRepoName: null },
        ]) {
            givenSession(data)
            const error = await pullRequestService
                .getPullRequestDetail({ userId: USER, sessionId: SESSION })
                .catch((e) => e)
            expect(error.statusCode).toBe(409)
            expect(error.message).toBe('This session has no GitHub pull request.')
        }
        expect(calls).toHaveLength(0)
    })
})

describe('getPullRequestDetail', () => {
    it('with the user token: the contract shape and what the viewer can do', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub(detailHandler(session.githubRepoName))
        const detail = await pullRequestService.getPullRequestDetail({
            userId: USER,
            sessionId: SESSION,
        })
        expect(detail).toMatchObject({
            number: 482,
            title: 'Refactor the cart',
            state: 'open',
            author: { login: 'trydecember[bot]', isBot: true, isDecember: true },
            headRef: 'feat/cart',
            baseRef: 'main',
            headSha: HEAD,
            headBranchExists: true,
            mergeable: true,
            mergeableState: 'clean',
            mergeMethods: ['squash', 'merge'],
            reviewDecision: 'review_required',
            checks: { total: 2, passed: 1, failed: 1, pending: 0 },
            viewer: {
                actingAs: 'user',
                login: 'ada',
                canWrite: true,
                canMerge: true,
                canApprove: true,
                canMarkViewed: true,
                canDeleteBranch: false,
            },
        })
        expect(calls.every((call) => call.token === 'user-token')).toBe(true)
    })

    it('the author cannot approve; a merged pull request in the same repo can drop its branch', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub(
            detailHandler(
                session.githubRepoName,
                {
                    user: { login: 'Ada', type: 'User' },
                    state: 'closed',
                    merged: true,
                    merged_at: '2026-12-13T00:00:00Z',
                    merged_by: { login: 'ada', type: 'User' },
                },
                'ada'
            )
        )
        const detail = await pullRequestService.getPullRequestDetail({
            userId: USER,
            sessionId: SESSION,
        })
        expect(detail.state).toBe('merged')
        expect(detail.mergedBy?.login).toBe('ada')
        expect(detail.viewer.canApprove).toBe(false)
        expect(detail.viewer.canDeleteBranch).toBe(true)
    })

    it('a user token GitHub refuses (401) falls back to the December app', async () => {
        const session = givenSession()
        givenUserToken('old-token')
        givenUserLogin('ada')
        env.GITHUB_APP_PRIVATE_KEY = appKey
        const answer = detailHandler(session.githubRepoName)
        const role = roleHandler('ada', 'write')
        stubGithub((call) =>
            call.token === 'old-token'
                ? json({ message: 'Bad credentials' }, 401)
                : (role(call) ?? answer(call))
        )
        const detail = await pullRequestService.getPullRequestDetail({
            userId: USER,
            sessionId: SESSION,
        })
        expect(detail.viewer).toEqual({
            actingAs: 'app',
            login: null,
            canWrite: true,
            canMerge: true,
            // the app opened it: GitHub refuses an approval by the author
            canApprove: false,
            canMarkViewed: false,
            canDeleteBranch: false,
        })
        expect(calls.some((call) => call.token === 'app-token')).toBe(true)
        expect(calls.some((call) => call.url.endsWith('/user'))).toBe(false)
    })

    it('with the app token, a user with read access only gets a read-only tab', async () => {
        const session = givenSession()
        givenUserToken(null)
        givenUserLogin('ada')
        env.GITHUB_APP_PRIVATE_KEY = appKey
        const answer = detailHandler(session.githubRepoName)
        const role = roleHandler('ada', 'read')
        stubGithub((call) => role(call) ?? answer(call))
        const detail = await pullRequestService.getPullRequestDetail({
            userId: USER,
            sessionId: SESSION,
        })
        expect(detail.viewer.actingAs).toBe('app')
        expect(detail.viewer.canWrite).toBe(false)
        expect(detail.viewer.canMerge).toBe(false)
    })

    it('with the app token, a user with no GitHub login or no access reads nothing', async () => {
        for (const [login, permission] of [
            [null, 'write'],
            ['ada', 'none'],
        ] as const) {
            const session = givenSession()
            givenUserToken(null)
            givenUserLogin(login)
            env.GITHUB_APP_PRIVATE_KEY = appKey
            const answer = detailHandler(session.githubRepoName)
            const role = roleHandler('ada', permission)
            stubGithub((call) => role(call) ?? answer(call))
            const error = await pullRequestService
                .getPullRequestDetail({ userId: USER, sessionId: SESSION })
                .catch((e) => e)
            expect(error.statusCode).toBe(403)
            expect(error.message).toBe('Connect GitHub to see this pull request.')
        }
    })

    it('a read-only user cannot write', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub((call) => {
            if (call.url.endsWith('/graphql')) {
                return json(graphDetail({ viewerPermission: 'READ' }))
            }
            return detailHandler(session.githubRepoName)(call)
        })
        const detail = await pullRequestService.getPullRequestDetail({
            userId: USER,
            sessionId: SESSION,
        })
        expect(detail.viewer.canWrite).toBe(false)
        expect(detail.viewer.canMerge).toBe(false)
        expect(detail.viewer.canApprove).toBe(false)
    })

    it('no token at all is "connect GitHub" (403)', async () => {
        givenSession()
        givenUserToken(null)
        stubGithub(() => json({}))
        const error = await pullRequestService
            .getPullRequestDetail({ userId: USER, sessionId: SESSION })
            .catch((e) => e)
        expect(error.statusCode).toBe(403)
        expect(error.message).toBe('Connect GitHub to see this pull request.')
    })

    it('a rate limit is 429 with the time', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub(() =>
            json({ message: 'API rate limit exceeded' }, 403, {
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': String(Math.floor(Date.UTC(2026, 11, 13, 10, 5) / 1000)),
            })
        )
        const error = await pullRequestService
            .getPullRequestDetail({ userId: USER, sessionId: SESSION })
            .catch((e) => e)
        expect(error.statusCode).toBe(429)
        expect(error.message).toBe('GitHub rate limit reached. Try again at 10:05 UTC.')
    })

    it('a pull request GitHub does not have is 404', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub(() => json({ message: 'Not Found' }, 404))
        const error = await pullRequestService
            .getPullRequestDetail({ userId: USER, sessionId: SESSION })
            .catch((e) => e)
        expect(error.statusCode).toBe(404)
        expect(error.message).toBe('Pull request not found on GitHub.')
    })
})

describe('timeline', () => {
    it('a repository the user token cannot see (GraphQL null) is read with the app, read-only', async () => {
        givenSession()
        givenUserToken('user-token')
        givenUserLogin('ada')
        env.GITHUB_APP_PRIVATE_KEY = appKey
        const role = roleHandler('ada', 'read')
        stubGithub((call) => {
            const answer = role(call)
            if (answer) return answer
            if (!call.url.endsWith('/graphql')) return undefined
            return call.token === 'user-token'
                ? json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] })
                : json({
                      data: {
                          repository: {
                              pullRequest: {
                                  timelineItems: { nodes: [] },
                                  reviewThreads: { nodes: [] },
                              },
                          },
                      },
                  })
        })
        const timeline = await pullRequestService.getPullRequestTimeline({
            userId: USER,
            sessionId: SESSION,
        })
        expect(timeline).toEqual({ items: [], threads: [] })
        expect(calls.some((call) => call.token === 'app-token')).toBe(true)
    })
})

describe('writes', () => {
    it('a write with the app token needs push access of the user on GitHub', async () => {
        givenSession()
        givenUserToken(null)
        givenUserLogin('ada')
        env.GITHUB_APP_PRIVATE_KEY = appKey
        const role = roleHandler('ada', 'read')
        stubGithub((call) => role(call) ?? json({ merged: true, sha: 'd'.repeat(40) }))
        const error = await pullRequestService
            .mergePullRequest({
                userId: USER,
                sessionId: SESSION,
                method: 'squash',
                sha: 'e'.repeat(40),
            })
            .catch((e) => e)
        expect(error.statusCode).toBe(403)
        expect(error.message).toBe('Your GitHub account cannot change this repository.')
        expect(calls.some((call) => call.url.endsWith('/merge'))).toBe(false)
    })

    it('ready on a pull request that is no draft keeps the saved state', async () => {
        givenSession()
        givenUserToken('user-token')
        const saved = spyOn(pullRequestRepository, 'savePullRequestState').mockImplementation(
            (async () => undefined) as any
        )
        stubGithub((call) =>
            call.url.endsWith('/pulls/482') ? json({ node_id: 'PR_node', draft: false }) : undefined
        )
        await pullRequestService.markPullRequestReady({ userId: USER, sessionId: SESSION })
        expect(saved).not.toHaveBeenCalled()
        expect(calls.some((call) => call.url.endsWith('/graphql'))).toBe(false)
    })

    it('merge sends the method and the sha the user saw, and saves merged', async () => {
        givenSession()
        givenUserToken('user-token')
        const saved = spyOn(pullRequestRepository, 'savePullRequestState').mockImplementation(
            (async () => undefined) as any
        )
        spyOn(sessionService, 'invalidateRecentSessions').mockImplementation(
            (async () => undefined) as any
        )
        stubGithub((call) =>
            call.method === 'PUT' && call.url.endsWith('/pulls/482/merge')
                ? json({ merged: true, sha: 'd'.repeat(40), message: 'merged' })
                : undefined
        )
        const result = await pullRequestService.mergePullRequest({
            userId: USER,
            sessionId: SESSION,
            method: 'squash',
            sha: HEAD,
        })
        expect(result).toEqual({ merged: true, sha: 'd'.repeat(40) })
        expect(calls[0]!.body).toEqual({ merge_method: 'squash', sha: HEAD })
        expect(saved).toHaveBeenCalledTimes(1)
        expect(saved.mock.calls[0]![0]).toMatchObject({ sessionId: SESSION, state: 'merged' })
        saved.mockRestore()
    })

    it('a head that moved is 409 with GitHub words, and nothing is saved', async () => {
        givenSession()
        givenUserToken('user-token')
        const saved = spyOn(pullRequestRepository, 'savePullRequestState').mockImplementation(
            (async () => undefined) as any
        )
        stubGithub(() =>
            json({ message: 'Head branch was modified. Review and try the merge again.' }, 409)
        )
        const error = await pullRequestService
            .mergePullRequest({ userId: USER, sessionId: SESSION, method: 'merge', sha: HEAD })
            .catch((e) => e)
        expect(error.statusCode).toBe(409)
        expect(error.message).toBe('Head branch was modified. Review and try the merge again.')
        expect(saved).not.toHaveBeenCalled()
        saved.mockRestore()
    })

    it('approving an own pull request is 422 with GitHub words', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub(() =>
            json(
                {
                    message: 'Unprocessable Entity',
                    errors: ['Can not approve your own pull request'],
                },
                422
            )
        )
        const error = await pullRequestService
            .submitPullRequestReview({
                userId: USER,
                sessionId: SESSION,
                event: 'APPROVE',
                commitId: HEAD,
                comments: [],
            })
            .catch((e) => e)
        expect(error.statusCode).toBe(422)
        expect(error.message).toBe('Can not approve your own pull request')
    })

    it('a review with line comments in GitHub words', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub((call) => (call.method === 'POST' ? json({ id: 1 }) : undefined))
        await pullRequestService.submitPullRequestReview({
            userId: USER,
            sessionId: SESSION,
            event: 'COMMENT',
            commitId: HEAD,
            comments: [
                { path: 'a.ts', line: 5, startLine: 3, side: 'RIGHT', body: 'range' },
                { path: 'b.ts', line: 2, side: 'LEFT', body: 'one' },
            ],
        })
        expect(calls[0]!.url).toEndWith('/pulls/482/reviews')
        expect(calls[0]!.body).toEqual({
            commit_id: HEAD,
            event: 'COMMENT',
            comments: [
                {
                    path: 'a.ts',
                    line: 5,
                    side: 'RIGHT',
                    body: 'range',
                    start_line: 3,
                    start_side: 'RIGHT',
                },
                { path: 'b.ts', line: 2, side: 'LEFT', body: 'one' },
            ],
        })
    })

    it('a reply goes to the review comment, a comment to the conversation', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub((call) => (call.method === 'POST' ? json({ id: 1 }) : undefined))
        await pullRequestService.postPullRequestComment({
            userId: USER,
            sessionId: SESSION,
            body: 'done',
            replyTo: 101,
        })
        await pullRequestService.postPullRequestComment({
            userId: USER,
            sessionId: SESSION,
            body: 'hello',
        })
        expect(calls.map((call) => call.url)).toEqual([
            `https://api.github.com/repos/acme/${session.githubRepoName}/pulls/482/comments/101/replies`,
            `https://api.github.com/repos/acme/${session.githubRepoName}/issues/482/comments`,
        ])
    })

    it('marking a file viewed needs the user token: 409 with none', async () => {
        givenSession()
        givenUserToken(null)
        env.GITHUB_APP_PRIVATE_KEY = appKey
        stubGithub(() => json({}))
        const error = await pullRequestService
            .setPullRequestFileViewed({
                userId: USER,
                sessionId: SESSION,
                path: 'a.ts',
                viewed: true,
            })
            .catch((e) => e)
        expect(error.statusCode).toBe(409)
        expect(error.message).toBe('Connect GitHub to mark files viewed.')
        expect(calls).toHaveLength(0)
    })

    it('a thread of another pull request is 404 and is not resolved', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub((call) =>
            call.url.endsWith('/graphql')
                ? json({
                      data: {
                          node: {
                              pullRequest: {
                                  number: 7,
                                  repository: { nameWithOwner: 'other/repo' },
                              },
                          },
                      },
                  })
                : undefined
        )
        const error = await pullRequestService
            .resolvePullRequestThread({
                userId: USER,
                sessionId: SESSION,
                threadId: 'PRRT_x',
                resolved: true,
            })
            .catch((e) => e)
        expect(error.statusCode).toBe(404)
        // only the ownership read, no mutation
        expect(calls).toHaveLength(1)
        expect(calls[0]!.body.query).toContain('node(id: $id)')
    })

    it('a thread of this pull request is resolved', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub((call) =>
            call.url.endsWith('/graphql')
                ? json({
                      data: call.body.query.includes('resolveReviewThread')
                          ? { resolveReviewThread: { thread: { id: 'PRRT_x', isResolved: true } } }
                          : {
                                node: {
                                    pullRequest: {
                                        number: 482,
                                        repository: {
                                            nameWithOwner: `ACME/${session.githubRepoName}`,
                                        },
                                    },
                                },
                            },
                  })
                : undefined
        )
        const result = await pullRequestService.resolvePullRequestThread({
            userId: USER,
            sessionId: SESSION,
            threadId: 'PRRT_x',
            resolved: true,
        })
        expect(result).toEqual({ ok: true })
        expect(calls).toHaveLength(2)
        expect(calls[1]!.body.variables).toEqual({ id: 'PRRT_x' })
    })

    it('a branch that may not be deleted is 409; one that may is deleted by its escaped name', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub(detailHandler(session.githubRepoName))
        const refused = await pullRequestService
            .deletePullRequestBranch({ userId: USER, sessionId: SESSION })
            .catch((e) => e)
        expect(refused.statusCode).toBe(409)
        expect(calls.some((call) => call.method === 'DELETE')).toBe(false)

        const answer = detailHandler(session.githubRepoName, {
            state: 'closed',
            merged: true,
            merged_at: '2026-12-13T00:00:00Z',
        })
        stubGithub((call) =>
            call.method === 'DELETE' ? new Response(null, { status: 204 }) : answer(call)
        )
        await pullRequestService.deletePullRequestBranch({ userId: USER, sessionId: SESSION })
        const deleted = calls.find((call) => call.method === 'DELETE')
        expect(deleted?.url).toBe(
            `https://api.github.com/repos/acme/${session.githubRepoName}/git/refs/heads/feat/cart`
        )
    })
})

describe('files, commits and checks', () => {
    const commitsAnswer = [
        { sha: 'a91c2f0'.padEnd(40, '1'), commit: { message: 'one', author: { date: 'd1' } } },
        { sha: 'b'.repeat(40), commit: { message: 'two', author: { date: 'd2' } } },
    ]

    it('commits newest first', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub((call) =>
            call.url.includes('/pulls/482/commits') ? json(commitsAnswer) : undefined
        )
        const { commits } = await pullRequestService.getPullRequestCommits({
            userId: USER,
            sessionId: SESSION,
        })
        expect(commits.map((commit) => commit.message)).toEqual(['two', 'one'])
    })

    it('files of one commit: only a commit of the pull request', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        stubGithub((call) => {
            if (call.url.includes('/pulls/482/commits')) return json(commitsAnswer)
            if (call.url.endsWith(`/commits/${'a91c2f0'.padEnd(40, '1')}`)) {
                return json({ files: [{ filename: 'a.ts', status: 'added', patch: '+x' }] })
            }
            return undefined
        })
        const outside = await pullRequestService
            .getPullRequestFiles({ userId: USER, sessionId: SESSION, sha: 'f'.repeat(7) })
            .catch((e) => e)
        expect(outside.statusCode).toBe(400)

        const files = await pullRequestService.getPullRequestFiles({
            userId: USER,
            sessionId: SESSION,
            sha: 'a91c2f0',
        })
        expect(files).toEqual({
            headSha: null,
            files: [
                {
                    path: 'a.ts',
                    previousPath: null,
                    status: 'added',
                    additions: 0,
                    deletions: 0,
                    patch: '+x',
                    viewed: null,
                },
            ],
            truncated: false,
            sha: 'a91c2f0'.padEnd(40, '1'),
        })
        expect(session.githubRepoName).toBeTruthy()
    })

    it('files of the pull request with the viewed state of the user', async () => {
        givenSession()
        givenUserToken('user-token')
        stubGithub((call) => {
            if (call.url.endsWith('/pulls/482')) return json({ head: { sha: 'f'.repeat(40) } })
            if (call.url.includes('/pulls/482/files')) {
                return json([
                    { filename: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: '' },
                    { filename: 'b.png', status: 'added' },
                ])
            }
            if (call.url.endsWith('/graphql')) {
                return json({
                    data: {
                        repository: {
                            pullRequest: {
                                files: {
                                    nodes: [{ path: 'a.ts', viewerViewedState: 'VIEWED' }],
                                    pageInfo: { hasNextPage: false, endCursor: null },
                                },
                            },
                        },
                    },
                })
            }
            return undefined
        })
        const files = await pullRequestService.getPullRequestFiles({
            userId: USER,
            sessionId: SESSION,
        })
        expect(files.truncated).toBe(false)
        expect(files.sha).toBeNull()
        expect(files.headSha).toBe('f'.repeat(40))
        expect(files.files.map((file) => [file.path, file.viewed, file.patch])).toEqual([
            ['a.ts', true, ''],
            ['b.png', null, null],
        ])
    })

    it('checks: runs and statuses, failed first, annotations of failed runs', async () => {
        const session = givenSession()
        givenUserToken('user-token')
        const detail = detailHandler(session.githubRepoName)
        stubGithub((call) => {
            if (call.url.includes('/check-runs?')) {
                return json({
                    check_runs: [
                        { id: 1, name: 'lint', status: 'completed', conclusion: 'success' },
                        {
                            id: 2,
                            name: 'test',
                            status: 'completed',
                            conclusion: 'failure',
                            output: {
                                title: '1 failed',
                                summary: 'cart.test.ts',
                                annotations_count: 1,
                            },
                        },
                        { id: 3, name: 'build', status: 'in_progress', conclusion: null },
                    ],
                })
            }
            if (call.url.includes('/status?')) {
                return json({ statuses: [{ state: 'success', context: 'vercel' }] })
            }
            if (call.url.includes('/check-runs/2/annotations')) {
                return json([
                    {
                        path: 'cart.test.ts',
                        start_line: 4,
                        annotation_level: 'failure',
                        message: 'expected 2',
                    },
                ])
            }
            return detail(call)
        })
        const result = await pullRequestService.getPullRequestChecks({
            userId: USER,
            sessionId: SESSION,
        })
        expect(result.headSha).toBe(HEAD)
        expect(result.checks.map((check) => check.name)).toEqual([
            'test',
            'build',
            'lint',
            'vercel',
        ])
        expect(result.checks[0]!.annotations).toEqual([
            { path: 'cart.test.ts', line: 4, level: 'failure', message: 'expected 2' },
        ])
        expect(result.checks[3]!.id).toBe('status:vercel')
        // annotations are read for failed runs only
        expect(calls.filter((call) => call.url.includes('/annotations'))).toHaveLength(1)
    })
})

describe('?number=: one of the session pull requests', () => {
    it('reads the asked pull request when it is a row of the session', async () => {
        givenSession()
        givenUserToken('user-token')
        const owned = spyOn(pullRequestRepository, 'hasSessionPullRequest').mockImplementation(
            (async () => true) as any
        )
        stubGithub((call) =>
            call.url.endsWith('/pulls/400/commits?per_page=100&page=1')
                ? json([
                      {
                          sha: 'a'.repeat(40),
                          commit: { message: 'older work', author: { date: '2026-01-01' } },
                      },
                  ])
                : undefined
        )
        const result = await pullRequestService.getPullRequestCommits({
            userId: USER,
            sessionId: SESSION,
            number: 400,
        })
        expect(result.commits).toHaveLength(1)
        expect(owned.mock.calls[0]![0]).toEqual({ sessionId: SESSION, number: 400 })
        expect(calls.every((call) => call.url.includes('/pulls/400/'))).toBe(true)
        owned.mockRestore()
    })

    it('the newest number needs no row; a number the session did not open is 404', async () => {
        givenSession()
        givenUserToken('user-token')
        const owned = spyOn(pullRequestRepository, 'hasSessionPullRequest').mockImplementation(
            (async () => false) as any
        )
        stubGithub(() => json([]))
        await pullRequestService.getPullRequestCommits({
            userId: USER,
            sessionId: SESSION,
            number: 482,
        })
        expect(owned).not.toHaveBeenCalled()

        const error = await pullRequestService
            .getPullRequestCommits({ userId: USER, sessionId: SESSION, number: 999 })
            .catch((e) => e)
        expect(error).toBeInstanceOf(AppError)
        expect(error.statusCode).toBe(404)
        expect(error.message).toBe('Pull request not found')
        // nothing was asked of GitHub for the foreign number
        expect(calls.some((call) => call.url.includes('/pulls/999'))).toBe(false)
        owned.mockRestore()
    })

    it('closing an older pull request saves the state with its number', async () => {
        givenSession()
        givenUserToken('user-token')
        spyOn(pullRequestRepository, 'hasSessionPullRequest').mockImplementation(
            (async () => true) as any
        )
        const saved = spyOn(pullRequestRepository, 'savePullRequestState').mockImplementation(
            (async () => undefined) as any
        )
        spyOn(sessionService, 'invalidateRecentSessions').mockImplementation(
            (async () => undefined) as any
        )
        stubGithub((call) =>
            call.method === 'PATCH' && call.url.endsWith('/pulls/400')
                ? json({ number: 400, state: 'closed', closed_at: '2026-12-20T10:00:00Z' })
                : undefined
        )
        await pullRequestService.setPullRequestState({
            userId: USER,
            sessionId: SESSION,
            number: 400,
            state: 'closed',
        })
        expect(saved.mock.calls[0]![0]).toMatchObject({
            sessionId: SESSION,
            number: 400,
            state: 'closed',
        })
        saved.mockRestore()
    })
})

describe('notifyPullRequestWebhook', () => {
    it('finds the sessions of the pull request and tells their rooms', async () => {
        const found = spyOn(
            pullRequestRepository,
            'findSessionsForPullRequests'
        ).mockImplementation((async () => [
            { id: 's1', number: 482 },
            { id: 's2', number: 482 },
        ]) as any)
        const emitted: { room: string; event: string; payload: unknown }[] = []
        spyOn(pullRequestSocket, 'io').mockImplementation(async () => ({
            to: (room: string) => ({
                emit: (event: string, payload: unknown) => emitted.push({ room, event, payload }),
            }),
        }))
        const result = await pullRequestService.notifyPullRequestWebhook({
            event: 'pull_request_review',
            payload: {
                repository: { id: 99, name: 'web', owner: { login: 'acme' } },
                pull_request: { number: 482 },
            },
        })
        expect(result).toEqual({ notified: 2 })
        expect(found.mock.calls[0]![0]).toEqual({
            repoId: '99',
            repoOwner: 'acme',
            repoName: 'web',
            numbers: [482],
        })
        expect(emitted).toEqual([
            {
                room: 'session:s1',
                event: 'pull_request_updated',
                payload: { sessionId: 's1', number: 482, event: 'pull_request_review' },
            },
            {
                room: 'session:s2',
                event: 'pull_request_updated',
                payload: { sessionId: 's2', number: 482, event: 'pull_request_review' },
            },
        ])
    })

    it('an event that is not about a pull request looks nothing up', async () => {
        const found = spyOn(
            pullRequestRepository,
            'findSessionsForPullRequests'
        ).mockImplementation((async () => []) as any)
        found.mockClear()
        const result = await pullRequestService.notifyPullRequestWebhook({
            event: 'issue_comment',
            payload: {
                repository: { id: 99, name: 'web', owner: { login: 'acme' } },
                issue: { number: 3 },
            },
        })
        expect(result).toEqual({ notified: 0 })
        expect(found).not.toHaveBeenCalled()
    })
})
