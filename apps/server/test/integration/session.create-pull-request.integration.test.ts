import { prisma } from '@december/database'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { Prisma } from '@december/database'

// "Create pull request" (POST /session/:id/pull-request): opens the pull request of a branch
// a run already pushed, through the git host, with no run and no sandbox
describe('POST /session/:id/pull-request', () => {
    const stamp = Date.now()
    const repoOwner = `create-pr-${stamp}`
    const originalFetch = globalThis.fetch
    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }
    // what the test sent to the git host
    let hostCalls: Array<{ url: string; method: string; body: any }> = []
    // the answer of the host to "open a pull request"
    let hostAnswer: () => Response = () => new Response('{}', { status: 500 })

    const post = (token: string, sessionId: string) =>
        request(app)
            .post(`/api/v1/session/${sessionId}/pull-request`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)

    /** a session of the owner on a repository whose branch a run pushed */
    const makeSession = async (
        data: Partial<Prisma.SessionUncheckedCreateInput> = {},
        config: Record<string, unknown> = {
            planFirst: false,
            effort: 'fast',
            openPullRequest: false,
            pushedBranch: 'feat/cart',
        }
    ) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'Refactor the cart',
                githubRepoOwner: repoOwner,
                githubRepoName: 'shop',
                branch: 'main',
                prBranch: 'feat/cart',
                settings: { create: { config: config as Prisma.InputJsonObject } },
                ...data,
            },
        })

    const configOf = async (sessionId: string) =>
        (await prisma.sessionSettings.findUnique({ where: { sessionId } }))?.config as Record<
            string,
            unknown
        >

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `create-pr-owner-${stamp}@example.com` })
        other = await createSignedInUser({ email: `create-pr-other-${stamp}@example.com` })
        await prisma.user.update({
            where: { id: owner.userId },
            data: { githubToken: 'ghp_owner_token' },
        })
        // only the git host is faked; every other request goes out as it is
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = input.toString()
            if (!url.startsWith('https://api.github.com') && !url.includes('gitlab.com')) {
                return originalFetch(input, init)
            }
            const method = init?.method ?? 'GET'
            hostCalls.push({
                url,
                method,
                body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
            })
            // the December app is not on the repository: the user's token opens it
            if (url.endsWith('/installation')) return new Response('{}', { status: 404 })
            if (url.includes('/pulls') && method === 'POST') return hostAnswer()
            return new Response('[]', { status: 200 })
        }) as typeof fetch
    })

    afterEach(async () => {
        hostCalls = []
        hostAnswer = () => new Response('{}', { status: 500 })
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await prisma.pullRequestSettings.deleteMany({ where: { userId: owner.userId } })
    })

    afterAll(async () => {
        globalThis.fetch = originalFetch
        await prisma.session.deleteMany({ where: { userId: owner.userId } })
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: other.userId })
    })

    it('is 404 for a session of another user, and opens nothing', async () => {
        const session = await makeSession()
        const res = await post(other.token, session.id)
        expect(res.status).toBe(404)
        expect(hostCalls).toHaveLength(0)
        const bad = await post(other.token, 'not-a-uuid')
        expect(bad.status).toBe(400)
    })

    it('refuses a session whose branch no run pushed', async () => {
        const session = await makeSession({}, { planFirst: false, openPullRequest: false })
        const res = await post(owner.token, session.id)
        expect(res.status).toBe(409)
        expect(res.body.message).toBe('This session has no pushed branch.')
        expect(hostCalls).toHaveLength(0)
    })

    it('refuses a session with no repository', async () => {
        const session = await makeSession({ githubRepoOwner: null, githubRepoName: null })
        const res = await post(owner.token, session.id)
        expect(res.status).toBe(409)
        expect(hostCalls).toHaveLength(0)
    })

    it('refuses when the git host is not connected', async () => {
        await prisma.user.update({ where: { id: owner.userId }, data: { githubToken: null } })
        try {
            const session = await makeSession()
            const res = await post(owner.token, session.id)
            expect(res.status).toBe(400)
            expect(res.body.message).toBe('Connect GitHub to open the pull request.')
            expect(hostCalls.some((call) => call.method === 'POST')).toBe(false)

            const gitlab = await makeSession({ gitProvider: 'GITLAB' })
            const gitlabRes = await post(owner.token, gitlab.id)
            expect(gitlabRes.status).toBe(400)
            expect(gitlabRes.body.message).toBe('Connect GitLab to open the pull request.')
        } finally {
            await prisma.user.update({
                where: { id: owner.userId },
                data: { githubToken: 'ghp_owner_token' },
            })
        }
    })

    it('says so when the host refuses, and saves nothing', async () => {
        hostAnswer = () => new Response('{"message":"Forbidden"}', { status: 403 })
        const session = await makeSession()
        const res = await post(owner.token, session.id)
        expect(res.status).toBe(502)
        expect(res.body.message).toBe('GitHub did not open the pull request. Try again.')
        const row = await prisma.session.findUnique({ where: { id: session.id } })
        expect(row?.prNumber).toBeNull()
        expect((await configOf(session.id)).openPullRequest).toBe(false)
    })

    it('opens the pull request with the settings, saves it and turns pull requests on', async () => {
        await prisma.pullRequestSettings.create({
            data: { userId: owner.userId, prDraft: true, prAuthor: 'user' },
        })
        hostAnswer = () =>
            new Response(
                JSON.stringify({
                    number: 31,
                    title: 'feat: Refactor the cart',
                    html_url: `https://github.com/${repoOwner}/shop/pull/31`,
                    state: 'open',
                    draft: true,
                    additions: 12,
                    deletions: 4,
                    created_at: '2026-12-01T10:00:00Z',
                    updated_at: '2026-12-01T10:00:00Z',
                    base: { repo: { id: 987 } },
                }),
                { status: 201 }
            )
        const session = await makeSession()

        const res = await post(owner.token, session.id)

        expect(res.status).toBe(201)
        expect(res.body.data).toEqual({
            created: true,
            pullRequest: {
                prNumber: 31,
                gitProvider: 'GITHUB',
                url: `https://github.com/${repoOwner}/shop/pull/31`,
                title: 'feat: Refactor the cart',
                state: 'draft',
                headRef: 'feat/cart',
                diffSummary: { additions: 12, deletions: 4 },
                createdAt: '2026-12-01T10:00:00.000Z',
                updatedAt: '2026-12-01T10:00:00.000Z',
            },
        })
        // the pushed branch into the base branch, as a draft, with the user's token
        const opened = hostCalls.find((call) => call.method === 'POST')
        expect(opened?.url).toBe(`https://api.github.com/repos/${repoOwner}/shop/pulls`)
        expect(opened?.body).toMatchObject({ head: 'feat/cart', base: 'main', draft: true })
        expect(hostCalls.some((call) => call.url.endsWith('/installation'))).toBe(false)

        const row = await prisma.session.findUnique({ where: { id: session.id } })
        expect(row).toMatchObject({
            prNumber: 31,
            prState: 'draft',
            prBranch: 'feat/cart',
            prAdditions: 12,
            prDeletions: 4,
            githubRepoId: '987',
        })
        // later runs update the pull request; the other saved keys stay
        expect(await configOf(session.id)).toEqual({
            planFirst: false,
            effort: 'fast',
            openPullRequest: true,
            pushedBranch: 'feat/cart',
        })
        // the session view reads it back
        const read = await request(app)
            .get(`/api/v1/session/${session.id}/pull-requests`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(read.body.data.pullRequest.prNumber).toBe(31)
        expect(read.body.data.pushedBranch).toBeNull()
    })

    it('returns the pull request the session already has, and opens no other', async () => {
        const session = await makeSession({
            prNumber: 7,
            prState: 'open',
            prTitle: 'feat: earlier',
            prUrl: `https://github.com/${repoOwner}/shop/pull/7`,
        })
        const res = await post(owner.token, session.id)
        expect(res.status).toBe(200)
        expect(res.body.data.created).toBe(false)
        expect(res.body.data.pullRequest).toMatchObject({ prNumber: 7, title: 'feat: earlier' })
        expect(hostCalls).toHaveLength(0)
    })

    it('a read names the pushed branch of a session with no pull request', async () => {
        const session = await makeSession()
        const read = await request(app)
            .get(`/api/v1/session/${session.id}/pull-requests`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${owner.token}`)
        expect(read.status).toBe(200)
        expect(read.body.data).toEqual({
            pullRequest: null,
            pullRequests: [],
            pushedBranch: 'feat/cart',
            pullRequestAsked: false,
            hasRepository: true,
        })
    })
})
