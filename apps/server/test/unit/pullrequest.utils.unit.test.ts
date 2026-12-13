import { afterEach, describe, expect, it } from 'bun:test'

import {
    GithubRequestError,
    branchApiPath,
    callWithTokenFallback,
    findCommitSha,
    githubGraphql,
    githubRequest,
    shapeTimeline,
    sortChecks,
    summarizeRollup,
    toActor,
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
} from '../../src/modules/pullrequest/pullrequest.utils'
import { AppError } from '../../src/shared/appError'

import type { PrCheck } from '../../src/modules/pullrequest/pullrequest.types'

// the pure parts of the pull request tab server code: GitHub answers in the contract shapes,
// the error answers, the token fallback and the webhook targets

const originalFetch = globalThis.fetch
afterEach(() => {
    globalThis.fetch = originalFetch
})

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
    })

const errorOf = (status: number, message = '', headers: Record<string, string> = {}) =>
    new GithubRequestError({ status, message, headers: new Headers(headers) })

describe('toPullRequestError', () => {
    const now = Date.UTC(2026, 11, 13, 9, 0, 0)

    it('a rate limit (403 with no calls left) is 429 with the time to try again', () => {
        const reset = String(Math.floor(Date.UTC(2026, 11, 13, 9, 42, 0) / 1000))
        const error = toPullRequestError(
            errorOf(403, 'API rate limit exceeded', {
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': reset,
            }),
            now
        ) as AppError
        expect(error).toBeInstanceOf(AppError)
        expect(error.statusCode).toBe(429)
        expect(error.message).toBe('GitHub rate limit reached. Try again at 09:42 UTC.')
    })

    it('429 and a secondary limit with retry-after are 429 too', () => {
        const error = toPullRequestError(
            errorOf(429, '', { 'retry-after': '120' }),
            now
        ) as AppError
        expect(error.statusCode).toBe(429)
        expect(error.message).toBe('GitHub rate limit reached. Try again at 09:02 UTC.')
        const secondary = toPullRequestError(
            errorOf(403, 'You have exceeded a secondary rate limit', { 'retry-after': '60' }),
            now
        ) as AppError
        expect(secondary.statusCode).toBe(429)
    })

    it('another 403 keeps GitHub words', () => {
        const error = toPullRequestError(errorOf(403, 'Resource not accessible by integration'))
        expect((error as AppError).statusCode).toBe(403)
        expect((error as AppError).message).toBe('Resource not accessible by integration')
    })

    it('a 401 left over is "connect GitHub" as 403, never 401', () => {
        const error = toPullRequestError(errorOf(401, 'Bad credentials')) as AppError
        expect(error.statusCode).toBe(403)
        expect(error.message).toBe('Connect GitHub to see this pull request.')
    })

    it('404 is the pull request not found', () => {
        const error = toPullRequestError(errorOf(404, 'Not Found')) as AppError
        expect(error.statusCode).toBe(404)
        expect(error.message).toBe('Pull request not found on GitHub.')
    })

    it('a head that moved (409) and a refused merge (405) are 409 with GitHub words', () => {
        const moved = toPullRequestError(
            errorOf(409, 'Head branch was modified. Review and try the merge again.')
        ) as AppError
        expect(moved.statusCode).toBe(409)
        expect(moved.message).toBe('Head branch was modified. Review and try the merge again.')
        const refused = toPullRequestError(
            errorOf(405, 'Pull Request is not mergeable')
        ) as AppError
        expect(refused.statusCode).toBe(409)
        expect(refused.message).toBe('Pull Request is not mergeable')
    })

    it('422 keeps GitHub words (approving an own pull request)', () => {
        const error = toPullRequestError(
            errorOf(422, 'Can not approve your own pull request')
        ) as AppError
        expect(error.statusCode).toBe(422)
        expect(error.message).toBe('Can not approve your own pull request')
    })

    it('no answer and 5xx are 502', () => {
        for (const status of [0, 500, 502, 503]) {
            const error = toPullRequestError(errorOf(status, 'boom')) as AppError
            expect(error.statusCode).toBe(502)
            expect(error.message).toBe('GitHub did not answer. Try again.')
        }
    })

    it('other errors pass through as they are', () => {
        const own = new AppError('Session not found', 404)
        expect(toPullRequestError(own)).toBe(own)
        const bug = new TypeError('x')
        expect(toPullRequestError(bug)).toBe(bug)
    })
})

describe('githubRequest and githubGraphql', () => {
    it('sends the GitHub headers and reads JSON', async () => {
        let seen: { url: string; init?: RequestInit } | null = null
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            seen = { url: input.toString(), init }
            return json({ login: 'octo' })
        }) as typeof fetch
        const { data } = await githubRequest<{ login: string }>({ token: 't1', path: '/user' })
        expect(data.login).toBe('octo')
        expect(seen!.url).toBe('https://api.github.com/user')
        const headers = seen!.init?.headers as Record<string, string>
        expect(headers.Authorization).toBe('Bearer t1')
        expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28')
        expect(headers['User-Agent']).toBe('December-App')
        expect(seen!.init?.signal).toBeDefined()
    })

    it('a 422 error reads the reason from the errors list', async () => {
        globalThis.fetch = (async () =>
            json(
                {
                    message: 'Unprocessable Entity',
                    errors: ['Can not approve your own pull request'],
                },
                422
            )) as unknown as typeof fetch
        const error = await githubRequest({ token: 't', path: '/x', method: 'POST', body: {} })
            .then(() => null)
            .catch((e) => e)
        expect(error).toBeInstanceOf(GithubRequestError)
        expect(error.status).toBe(422)
        expect(error.message).toBe('Can not approve your own pull request')
    })

    it('a dropped connection is status 0', async () => {
        globalThis.fetch = (async () => {
            throw new Error('socket hang up')
        }) as unknown as typeof fetch
        const error = await githubRequest({ token: 't', path: '/x' }).catch((e) => e)
        expect(error).toBeInstanceOf(GithubRequestError)
        expect(error.status).toBe(0)
    })

    it('GraphQL errors throw with the REST status of their type', async () => {
        globalThis.fetch = (async () =>
            json({
                data: null,
                errors: [{ type: 'NOT_FOUND', message: 'Could not resolve' }],
            })) as unknown as typeof fetch
        const error = await githubGraphql({ token: 't', query: 'q', variables: {} }).catch((e) => e)
        expect(error.status).toBe(404)
    })

    it('a partial GraphQL answer is kept when asked', async () => {
        globalThis.fetch = (async () =>
            json({
                data: { repository: { viewerPermission: null } },
                errors: [{ type: 'FORBIDDEN', message: 'no' }],
            })) as unknown as typeof fetch
        const data = await githubGraphql<any>({
            token: 't',
            query: 'q',
            variables: {},
            partial: true,
        })
        expect(data.repository.viewerPermission).toBeNull()
        const strict = await githubGraphql({ token: 't', query: 'q', variables: {} }).catch(
            (e) => e
        )
        expect(strict.status).toBe(403)
    })
})

describe('callWithTokenFallback', () => {
    const bothSources = () => [
        { kind: 'user' as const, get: async () => 'user-token' },
        { kind: 'app' as const, get: async () => 'app-token' },
    ]

    it('a read the user token cannot see (404) is answered read-only by the app', async () => {
        const { auth } = await callWithTokenFallback({
            sources: bothSources(),
            isRead: true,
            call: async (auth) => {
                if (auth.kind === 'user') throw errorOf(404, 'Not Found')
                return 'ok'
            },
        })
        expect(auth.kind).toBe('app')
        expect(auth.readOnly).toBe(true)
    })

    it('a read refused with 403 (not a rate limit) is answered read-only by the app', async () => {
        const { auth } = await callWithTokenFallback({
            sources: bothSources(),
            isRead: true,
            call: async (auth) => {
                if (auth.kind === 'user') throw errorOf(403, 'Resource not accessible')
                return 'ok'
            },
        })
        expect(auth.kind).toBe('app')
        expect(auth.readOnly).toBe(true)
    })

    it('a write refused with 403 or 404 never moves on to the app token', async () => {
        for (const status of [403, 404]) {
            const used: string[] = []
            await expect(
                callWithTokenFallback({
                    sources: bothSources(),
                    call: async (auth) => {
                        used.push(auth.kind)
                        throw errorOf(status, 'refused')
                    },
                })
            ).rejects.toThrow()
            expect(used).toEqual(['user'])
        }
    })

    it('a read the user cannot see, with no app token, keeps the user token answer', async () => {
        const error = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => 'user-token' },
                { kind: 'app', get: async () => null },
            ],
            isRead: true,
            call: async () => {
                throw errorOf(404, 'Not Found')
            },
        }).catch((e) => e)
        expect(error).toBeInstanceOf(GithubRequestError)
        expect(error.status).toBe(404)
    })

    it('a 401 fallback is not read-only', async () => {
        const { auth } = await callWithTokenFallback({
            sources: bothSources(),
            isRead: true,
            call: async (auth) => {
                if (auth.kind === 'user') throw errorOf(401, 'Bad credentials')
                return 'ok'
            },
        })
        expect(auth.kind).toBe('app')
        expect(auth.readOnly).toBeUndefined()
    })

    it('uses the user token when it works', async () => {
        const used: string[] = []
        const { result, auth } = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => 'user-token' },
                { kind: 'app', get: async () => 'app-token' },
            ],
            call: async (auth) => {
                used.push(auth.token)
                return 'ok'
            },
        })
        expect(result).toBe('ok')
        expect(auth.kind).toBe('user')
        expect(used).toEqual(['user-token'])
    })

    it('a 401 on the user token moves on to the app token', async () => {
        const used: string[] = []
        const { auth } = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => 'user-token' },
                { kind: 'app', get: async () => 'app-token' },
            ],
            call: async (auth) => {
                used.push(auth.token)
                if (auth.kind === 'user') throw errorOf(401, 'Bad credentials')
                return 'ok'
            },
        })
        expect(auth.kind).toBe('app')
        expect(used).toEqual(['user-token', 'app-token'])
    })

    it('no user token goes to the app at once', async () => {
        const { auth } = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => null },
                { kind: 'app', get: async () => 'app-token' },
            ],
            call: async () => 'ok',
        })
        expect(auth.kind).toBe('app')
    })

    it('other errors do not try the next token', async () => {
        const used: string[] = []
        const error = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => 'user-token' },
                { kind: 'app', get: async () => 'app-token' },
            ],
            call: async (auth) => {
                used.push(auth.token)
                throw errorOf(404, 'Not Found')
            },
        }).catch((e) => e)
        expect(error.status).toBe(404)
        expect(used).toEqual(['user-token'])
    })

    it('no token, or every token refused, is "connect GitHub" (403)', async () => {
        const none = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => null },
                { kind: 'app', get: async () => null },
            ],
            call: async () => 'ok',
        }).catch((e) => e)
        expect(none).toBeInstanceOf(AppError)
        expect(none.statusCode).toBe(403)
        expect(none.message).toBe('Connect GitHub to see this pull request.')

        const refused = await callWithTokenFallback({
            sources: [
                { kind: 'user', get: async () => 'u' },
                { kind: 'app', get: async () => 'a' },
            ],
            call: async () => {
                throw errorOf(401, 'Bad credentials')
            },
        }).catch((e) => e)
        expect(refused.statusCode).toBe(403)
    })
})

describe('detail mapping', () => {
    it('state: merged, closed, draft, open', () => {
        expect(toPrState({ merged: true, state: 'closed' })).toBe('merged')
        expect(toPrState({ merged_at: '2026-01-01T00:00:00Z', state: 'closed' })).toBe('merged')
        expect(toPrState({ state: 'closed' })).toBe('closed')
        expect(toPrState({ state: 'open', draft: true })).toBe('draft')
        expect(toPrState({ state: 'open', draft: false })).toBe('open')
    })

    it('merge methods: only the allowed ones, squash first', () => {
        expect(
            toMergeMethods({
                rebaseMergeAllowed: true,
                mergeCommitAllowed: true,
                squashMergeAllowed: true,
            })
        ).toEqual(['squash', 'merge', 'rebase'])
        expect(toMergeMethods({ mergeCommitAllowed: true, rebaseMergeAllowed: true })).toEqual([
            'merge',
            'rebase',
        ])
        expect(toMergeMethods({ squashMergeAllowed: true })).toEqual(['squash'])
    })

    it('review decision', () => {
        expect(toReviewDecision('APPROVED')).toBe('approved')
        expect(toReviewDecision('CHANGES_REQUESTED')).toBe('changes_requested')
        expect(toReviewDecision('REVIEW_REQUIRED')).toBe('review_required')
        expect(toReviewDecision(null)).toBeNull()
    })

    it('actors: bots and the December app', () => {
        expect(toActor({ login: 'octo', type: 'User' })).toEqual({
            login: 'octo',
            isBot: false,
            isDecember: false,
        })
        expect(toActor({ login: 'dependabot[bot]', type: 'Bot' })?.isBot).toBe(true)
        expect(toActor({ login: 'trydecember', __typename: 'Bot' })).toEqual({
            login: 'trydecember',
            isBot: true,
            isDecember: true,
        })
        expect(toActor(null)).toBeNull()
        expect(toActor({ login: '' })).toBeNull()
    })

    it('check counts from the GraphQL rollup', () => {
        expect(
            summarizeRollup([
                { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' },
                { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' },
                { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: null },
                { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SKIPPED' },
                { __typename: 'StatusContext', state: 'PENDING' },
                { __typename: 'StatusContext', state: 'ERROR' },
            ])
        ).toEqual({ total: 6, passed: 2, failed: 2, pending: 2 })
        expect(summarizeRollup(undefined)).toEqual({ total: 0, passed: 0, failed: 0, pending: 0 })
    })
})

describe('checks', () => {
    const run = (name: string, status: string, conclusion: string | null, extra = {}) =>
        toRunCheck({ id: name.length, name, status, conclusion, ...extra })

    it('failed first, then running, then the rest, by name inside each', () => {
        const checks = sortChecks([
            run('lint', 'completed', 'success'),
            run('build', 'in_progress', null),
            run('test', 'completed', 'failure'),
            run('deploy', 'queued', null),
            run('audit', 'completed', 'timed_out'),
            run('docs', 'completed', 'skipped'),
        ])
        expect(checks.map((check) => check.name)).toEqual([
            'audit',
            'test',
            'build',
            'deploy',
            'docs',
            'lint',
        ])
    })

    it('a check run: summary is title + summary, cut at 4000', () => {
        const check = toRunCheck({
            id: 7,
            name: 'test',
            status: 'completed',
            conclusion: 'failure',
            started_at: '2026-01-01T00:00:00Z',
            completed_at: '2026-01-01T00:01:00Z',
            details_url: 'https://github.com/a/b/runs/7',
            output: { title: '2 tests failed', summary: 'x'.repeat(5000) },
        })
        expect(check.id).toBe('7')
        expect(check.summary?.startsWith('2 tests failed\n\nxxx')).toBe(true)
        expect(check.summary?.length).toBe(4000)
        expect(check.detailsUrl).toBe('https://github.com/a/b/runs/7')
    })

    it('unknown statuses wait in the queue; startup_failure is a failure', () => {
        expect(run('a', 'waiting', null).status).toBe('queued')
        expect(run('a', 'completed', 'startup_failure').conclusion).toBe('failure')
    })

    it('a commit status in the check shape', () => {
        const failed: PrCheck = toStatusCheck({
            state: 'error',
            context: 'ci/circleci',
            description: 'Your tests failed',
            target_url: 'https://circleci.com/x',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:02:00Z',
        })
        expect(failed).toEqual({
            id: 'status:ci/circleci',
            name: 'ci/circleci',
            status: 'completed',
            conclusion: 'failure',
            startedAt: '2026-01-01T00:00:00Z',
            completedAt: '2026-01-01T00:02:00Z',
            detailsUrl: 'https://circleci.com/x',
            summary: 'Your tests failed',
            annotations: [],
        })
        const running = toStatusCheck({ state: 'pending', context: 'ci' })
        expect(running.status).toBe('in_progress')
        expect(running.conclusion).toBeNull()
        expect(running.completedAt).toBeNull()
    })
})

describe('files and commits', () => {
    it('a file with its viewed state, null when not known', () => {
        const viewed = toViewedMap([
            { path: 'a.ts', viewerViewedState: 'VIEWED' },
            { path: 'b.ts', viewerViewedState: 'DISMISSED' },
        ])
        const file = toPrFile(
            {
                filename: 'a.ts',
                status: 'modified',
                additions: 2,
                deletions: 1,
                patch: '@@ -1 +1 @@',
            },
            viewed
        )
        expect(file).toEqual({
            path: 'a.ts',
            previousPath: null,
            status: 'modified',
            additions: 2,
            deletions: 1,
            patch: '@@ -1 +1 @@',
            viewed: true,
        })
        expect(toPrFile({ filename: 'b.ts' }, viewed).viewed).toBe(false)
        expect(toPrFile({ filename: 'c.ts' }, viewed).viewed).toBeNull()
        expect(toPrFile({ filename: 'a.ts' }, null).viewed).toBeNull()
    })

    it('a renamed or binary file', () => {
        const renamed = toPrFile(
            { filename: 'new.ts', previous_filename: 'old.ts', status: 'renamed' },
            null
        )
        expect(renamed.previousPath).toBe('old.ts')
        expect(renamed.status).toBe('renamed')
        expect(renamed.patch).toBeNull()
    })

    it('a commit: first line of the message, newest first', () => {
        const commits = [
            {
                sha: 'a'.repeat(40),
                commit: {
                    message: 'first\n\nbody',
                    author: { name: 'Ada', date: '2026-01-01T00:00:00Z' },
                },
                author: { login: 'ada', type: 'User' },
            },
            {
                sha: 'b'.repeat(40),
                commit: { message: 'second', author: { name: 'December', date: '2026-01-02' } },
                author: null,
            },
        ].map(toPrCommit)
        expect(commits[0]).toEqual({
            sha: 'a'.repeat(40),
            message: 'first',
            author: { login: 'ada', isBot: false, isDecember: false },
            authorName: 'Ada',
            date: '2026-01-01T00:00:00Z',
        })
        expect(toNewestFirst(commits).map((commit) => commit.message)).toEqual(['second', 'first'])
    })

    it('a short sha names a commit of the pull request only', () => {
        const commits = [{ sha: 'a91c2f0'.padEnd(40, '1') }, { sha: 'b'.repeat(40) }]
        expect(findCommitSha(commits, 'A91C2F0')).toBe('a91c2f0'.padEnd(40, '1'))
        expect(findCommitSha(commits, 'c'.repeat(7))).toBeNull()
    })

    it('a branch path keeps its slashes and escapes the rest', () => {
        expect(branchApiPath('feat/cart')).toBe('feat/cart')
        expect(branchApiPath('feat/a b#c')).toBe('feat/a%20b%23c')
    })
})

describe('shapeTimeline', () => {
    const actor = (login: string, typename = 'User') => ({ login, __typename: typename })

    const pullRequest = {
        timelineItems: {
            nodes: [
                {
                    __typename: 'PullRequestCommit',
                    id: 'C1',
                    commit: {
                        oid: 'sha1',
                        committedDate: '2026-01-01T00:00:00Z',
                        author: { user: actor('trydecember', 'User') },
                    },
                },
                {
                    __typename: 'PullRequestCommit',
                    id: 'C2',
                    commit: { oid: 'sha2', committedDate: '2026-01-01T00:01:00Z' },
                },
                {
                    __typename: 'IssueComment',
                    id: 'IC1',
                    databaseId: 11,
                    body: 'looks good',
                    createdAt: '2026-01-01T00:02:00Z',
                    author: actor('ada'),
                },
                {
                    __typename: 'PullRequestReview',
                    id: 'R1',
                    state: 'CHANGES_REQUESTED',
                    body: 'see the notes',
                    createdAt: '2026-01-01T00:03:00Z',
                    submittedAt: '2026-01-01T00:04:00Z',
                    author: actor('ada'),
                },
                // a reply on a thread is a review with no text and no thread: left out
                {
                    __typename: 'PullRequestReview',
                    id: 'R2',
                    state: 'COMMENTED',
                    body: '',
                    createdAt: '2026-01-01T00:05:00Z',
                    author: actor('trydecember', 'Bot'),
                },
                // the viewer's own pending review is not on the timeline
                { __typename: 'PullRequestReview', id: 'R3', state: 'PENDING', body: 'draft' },
                {
                    __typename: 'PullRequestCommit',
                    id: 'C3',
                    commit: { oid: 'sha3', committedDate: '2026-01-01T00:06:00Z' },
                },
                {
                    __typename: 'MergedEvent',
                    id: 'M1',
                    createdAt: '2026-01-01T00:07:00Z',
                    actor: actor('ada'),
                },
                {
                    __typename: 'HeadRefDeletedEvent',
                    id: 'D1',
                    createdAt: '2026-01-01T00:08:00Z',
                    actor: actor('ada'),
                },
            ],
        },
        reviewThreads: {
            nodes: [
                {
                    id: 'T1',
                    isResolved: false,
                    isOutdated: false,
                    path: 'src/cart.ts',
                    line: 12,
                    startLine: 10,
                    diffSide: 'RIGHT',
                    comments: {
                        nodes: [
                            {
                                databaseId: 101,
                                body: 'rename this',
                                createdAt: '2026-01-01T00:04:00Z',
                                diffHunk: '@@ -1,3 +1,3 @@\n a\n-b\n+c',
                                author: actor('ada'),
                                pullRequestReview: { id: 'R1' },
                            },
                            {
                                databaseId: 102,
                                body: 'done',
                                createdAt: '2026-01-01T00:05:00Z',
                                diffHunk: 'x',
                                author: actor('trydecember', 'Bot'),
                                pullRequestReview: { id: 'R2' },
                            },
                        ],
                    },
                },
                {
                    id: 'T2',
                    isResolved: true,
                    isOutdated: true,
                    path: 'src/old.ts',
                    line: null,
                    startLine: null,
                    diffSide: 'LEFT',
                    comments: { nodes: [] },
                },
            ],
        },
    }

    it('groups commits, keeps comments, reviews and events, oldest first', () => {
        const { items } = shapeTimeline(pullRequest)
        expect(items.map((item) => item.kind)).toEqual([
            'commits',
            'comment',
            'review',
            'commits',
            'event',
            'event',
        ])
        const first = items[0] as Extract<(typeof items)[number], { kind: 'commits' }>
        expect(first.count).toBe(2)
        expect(first.lastSha).toBe('sha2')
        expect(first.author?.isDecember).toBe(true)
        const comment = items[1] as Extract<(typeof items)[number], { kind: 'comment' }>
        expect(comment.comment).toEqual({
            id: 11,
            author: { login: 'ada', isBot: false, isDecember: false },
            body: 'looks good',
            createdAt: '2026-01-01T00:02:00Z',
        })
        const events = items.filter((item) => item.kind === 'event') as Extract<
            (typeof items)[number],
            { kind: 'event' }
        >[]
        expect(events.map((event) => event.event)).toEqual(['merged', 'head_ref_deleted'])
    })

    it('a thread goes under the review of its first comment, and in the full list', () => {
        const { items, threads } = shapeTimeline(pullRequest)
        const review = items[2] as Extract<(typeof items)[number], { kind: 'review' }>
        expect(review.state).toBe('changes_requested')
        expect(review.createdAt).toBe('2026-01-01T00:04:00Z')
        expect(review.threads).toHaveLength(1)
        const thread = review.threads[0]!
        expect(thread).toEqual({
            id: 'T1',
            isResolved: false,
            isOutdated: false,
            path: 'src/cart.ts',
            line: 12,
            startLine: 10,
            side: 'RIGHT',
            diffHunk: '@@ -1,3 +1,3 @@\n a\n-b\n+c',
            comments: [
                {
                    id: 101,
                    databaseId: 101,
                    author: { login: 'ada', isBot: false, isDecember: false },
                    body: 'rename this',
                    createdAt: '2026-01-01T00:04:00Z',
                },
                {
                    id: 102,
                    databaseId: 102,
                    author: { login: 'trydecember', isBot: true, isDecember: true },
                    body: 'done',
                    createdAt: '2026-01-01T00:05:00Z',
                },
            ],
        })
        expect(threads.map((t) => t.id)).toEqual(['T1', 'T2'])
        expect(threads[1]).toMatchObject({ side: 'LEFT', line: null, diffHunk: '' })
        expect('reviewId' in threads[0]!).toBe(false)
    })

    it('an empty pull request has an empty timeline', () => {
        expect(shapeTimeline({})).toEqual({ items: [], threads: [] })
    })
})

describe('toPullRequestWebhookTarget', () => {
    const repository = { id: 99, name: 'web', owner: { login: 'acme' } }

    it('pull request events carry the number', () => {
        for (const event of [
            'pull_request',
            'pull_request_review',
            'pull_request_review_comment',
            'pull_request_review_thread',
        ]) {
            expect(
                toPullRequestWebhookTarget(event, { repository, pull_request: { number: 4 } })
            ).toEqual({ repoId: '99', repoOwner: 'acme', repoName: 'web', numbers: [4] })
        }
    })

    it('issue comments count only on pull requests', () => {
        expect(
            toPullRequestWebhookTarget('issue_comment', {
                repository,
                issue: { number: 5, pull_request: { url: 'x' } },
            })?.numbers
        ).toEqual([5])
        expect(
            toPullRequestWebhookTarget('issue_comment', { repository, issue: { number: 5 } })
        ).toBeNull()
    })

    it('check runs and suites carry their pull requests', () => {
        expect(
            toPullRequestWebhookTarget('check_run', {
                repository,
                check_run: { pull_requests: [{ number: 1 }, { number: 2 }, { number: 1 }] },
            })?.numbers
        ).toEqual([1, 2])
        expect(
            toPullRequestWebhookTarget('check_suite', {
                repository,
                check_suite: { pull_requests: [] },
            })
        ).toBeNull()
    })

    it('other events and payloads with no repository are null', () => {
        expect(toPullRequestWebhookTarget('push', { repository })).toBeNull()
        expect(
            toPullRequestWebhookTarget('pull_request', { pull_request: { number: 1 } })
        ).toBeNull()
    })
})
