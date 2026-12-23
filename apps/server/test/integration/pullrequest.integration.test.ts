import crypto from 'node:crypto'

import { prisma } from '@december/database'
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { pullRequestSocket } from '../../src/modules/pullrequest/pullrequest.utils'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { Prisma } from '@december/database'

// the pull request tab routes (GET /session/:id/pull-request and the rest): only the owner's
// GitHub sessions with a pull request answer, and a webhook tells the open tab. GitHub is
// faked; no call leaves the process
const { privateKey: appKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
})

describe('/session/:id/pull-request (review tab)', () => {
    const stamp = Date.now()
    const repoOwner = `pr-review-${stamp}`
    const originalFetch = globalThis.fetch
    const originalAppKey = env.GITHUB_APP_PRIVATE_KEY
    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }
    let githubCalls: Array<{ url: string; method: string; token: string }> = []

    const get = (token: string, path: string) =>
        request(app)
            .get(`/api/v1/session${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    const makeSession = async (data: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'Refactor the cart',
                gitProvider: 'GITHUB',
                githubRepoOwner: repoOwner,
                githubRepoName: 'shop',
                branch: 'main',
                prBranch: 'feat/cart',
                prNumber: 482,
                prState: 'open',
                prUrl: `https://github.com/${repoOwner}/shop/pull/482`,
                ...data,
            },
        })

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `pr-review-owner-${stamp}@example.com` })
        other = await createSignedInUser({ email: `pr-review-other-${stamp}@example.com` })
        await prisma.user.update({
            where: { id: owner.userId },
            // the old plain token (#656) is never sent to GitHub
            data: { githubUsername: 'chetan', githubToken: 'ghp_old_token' },
        })
        // no December app until a test puts its key in
        env.GITHUB_APP_PRIVATE_KEY = undefined
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = input.toString()
            if (!url.startsWith('https://api.github.com')) return originalFetch(input, init)
            const method = init?.method ?? 'GET'
            const headers = (init?.headers ?? {}) as Record<string, string>
            const token = (headers.Authorization ?? '').replace(/^Bearer /, '')
            // the December app is on the repository, and the user may push there
            if (url.endsWith('/installation')) return Response.json({ id: 77 })
            if (url.endsWith('/app/installations/77/access_tokens')) {
                return Response.json({ token: 'ghs_app', expires_at: '2099-01-01T00:00:00Z' })
            }
            if (url.endsWith('/collaborators/chetan/permission')) {
                return Response.json({ permission: 'write' })
            }
            githubCalls.push({ url, method, token })
            if (url.endsWith(`/repos/${repoOwner}/shop/pulls/482`)) {
                return Response.json({
                    number: 482,
                    title: 'Refactor the cart',
                    body: '',
                    state: 'open',
                    draft: false,
                    user: { login: 'ada', type: 'User' },
                    html_url: `https://github.com/${repoOwner}/shop/pull/482`,
                    head: {
                        ref: 'feat/cart',
                        sha: 'c'.repeat(40),
                        repo: { full_name: `${repoOwner}/shop` },
                    },
                    base: { ref: 'main', repo: { full_name: `${repoOwner}/shop` } },
                    mergeable: null,
                    mergeable_state: 'unknown',
                })
            }
            if (url.endsWith('/graphql')) {
                return Response.json({
                    data: {
                        repository: {
                            squashMergeAllowed: true,
                            mergeCommitAllowed: false,
                            rebaseMergeAllowed: true,
                            defaultBranchRef: { name: 'main' },
                            pullRequest: { reviewDecision: null, headRef: { name: 'feat/cart' } },
                        },
                    },
                })
            }
            return Response.json({ message: 'Not Found' }, { status: 404 })
        }) as typeof fetch
    })

    afterEach(async () => {
        githubCalls = []
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        env.GITHUB_APP_PRIVATE_KEY = undefined
    })

    afterAll(async () => {
        globalThis.fetch = originalFetch
        env.GITHUB_APP_PRIVATE_KEY = originalAppKey
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: other.userId })
    })

    it('is 404 for a session of another user, and calls no GitHub', async () => {
        const session = await makeSession()
        const res = await get(other.token, `/${session.id}/pull-request`)
        expect(res.status).toBe(404)
        expect(res.body.message).toBe('Session not found')
        for (const view of ['timeline', 'files', 'commits', 'checks']) {
            const viewRes = await get(other.token, `/${session.id}/pull-request/${view}`)
            expect(viewRes.status).toBe(404)
        }
        expect(githubCalls).toHaveLength(0)
    })

    it('is 409 for a GitLab session and for a session with no pull request', async () => {
        const gitlab = await makeSession({ gitProvider: 'GITLAB' })
        const res = await get(owner.token, `/${gitlab.id}/pull-request`)
        expect(res.status).toBe(409)
        expect(res.body.message).toBe('This session has no GitHub pull request.')

        const none = await makeSession({ prNumber: null })
        const noneRes = await get(owner.token, `/${none.id}/pull-request`)
        expect(noneRes.status).toBe(409)
        expect(githubCalls).toHaveLength(0)
    })

    it('is 400 for an id that is not a session id', async () => {
        const res = await get(owner.token, '/not-a-uuid/pull-request')
        expect(res.status).toBe(400)
    })

    it('with no app on the repository it asks to connect GitHub (403, not 401)', async () => {
        const session = await makeSession()
        const res = await get(owner.token, `/${session.id}/pull-request`)
        expect(res.status).toBe(403)
        expect(res.body.message).toBe('Connect GitHub to see this pull request.')
    })

    it('answers the detail with the app token', async () => {
        env.GITHUB_APP_PRIVATE_KEY = appKey
        const session = await makeSession()
        const res = await get(owner.token, `/${session.id}/pull-request`)
        expect(res.status).toBe(200)
        expect(res.body.data).toMatchObject({
            number: 482,
            state: 'open',
            headRef: 'feat/cart',
            mergeable: null,
            mergeMethods: ['squash', 'rebase'],
            checks: { total: 0, passed: 0, failed: 0, pending: 0 },
            viewer: { actingAs: 'app', login: null, canWrite: true, canApprove: true },
        })
        // the token never goes to the web
        expect(JSON.stringify(res.body)).not.toContain('ghs_app')
        expect(githubCalls.every((call) => call.token === 'ghs_app')).toBe(true)
    })

    it('checks the body of a write before any GitHub call', async () => {
        const session = await makeSession()
        const res = await request(app)
            .post(`/api/v1/session/${session.id}/pull-request/comments`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
            .send({ body: '' })
        expect(res.status).toBe(400)
        const other404 = await request(app)
            .post(`/api/v1/session/${session.id}/pull-request/merge`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${other.token}`)
            .send({ method: 'squash', sha: 'c'.repeat(40) })
        expect(other404.status).toBe(404)
        expect(githubCalls).toHaveLength(0)
    })

    it('POST /:id/pull-request still opens (or returns) the pull request', async () => {
        const session = await makeSession()
        const res = await request(app)
            .post(`/api/v1/session/${session.id}/pull-request`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(res.status).toBe(200)
        expect(res.body.data.created).toBe(false)
        expect(res.body.data.pullRequest.prNumber).toBe(482)
    })

    it('a review webhook tells the room of the session', async () => {
        const session = await makeSession()
        const emitted: { room: string; event: string; payload: any }[] = []
        const io = spyOn(pullRequestSocket, 'io').mockImplementation(async () => ({
            to: (room: string) => ({
                emit: (event: string, payload: unknown) => emitted.push({ room, event, payload }),
            }),
        }))
        const payload = JSON.stringify({
            action: 'resolved',
            repository: {
                id: 123456,
                name: 'SHOP',
                full_name: `${repoOwner}/SHOP`,
                owner: { login: repoOwner.toUpperCase() },
            },
            pull_request: { number: 482 },
            thread: { node_id: 'PRRT_x' },
        })
        const signature = `sha256=${crypto
            .createHmac('sha256', env.GITHUB_APP_WEBHOOK_SECRET || 'secret')
            .update(payload)
            .digest('hex')}`
        const res = await request(app)
            .post('/api/v1/githubapp/webhook')
            .set('Content-Type', 'application/json')
            .set('x-github-event', 'pull_request_review_thread')
            .set('x-hub-signature-256', signature)
            .send(payload)
        expect(res.status).toBe(200)
        expect(emitted).toEqual([
            {
                room: `session:${session.id}`,
                event: 'pull_request_updated',
                payload: {
                    sessionId: session.id,
                    number: 482,
                    event: 'pull_request_review_thread',
                },
            },
        ])
        io.mockRestore()
    })
})
