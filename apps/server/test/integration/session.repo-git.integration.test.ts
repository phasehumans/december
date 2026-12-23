import { prisma } from '@december/database'
import { setAgentQueue } from '@december/shared/queue'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'
import { setUserAppToken } from '../support/user-app-token'

import type { Prisma } from '@december/database'

// repo + git flow (section 4): the repo access check when a session starts, "Start without
// repo", "Retry push", the base of "Create pull request" and the git fields of a session
describe('repo + git flow routes', () => {
    const stamp = Date.now()
    const originalFetch = globalThis.fetch
    const savedRepoCheck = env.GITHUB_REPO_CHECK
    const queued: Array<{ name: string; data: any }> = []

    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }

    // what the test sent to GitHub, and how GitHub answers
    let githubCalls: Array<{ url: string; method: string; auth: string | null; body: any }> = []
    let githubAnswer: (url: string, method: string) => Response | Promise<Response> = () =>
        new Response('{}', { status: 500 })

    const as = (token: string) => ({
        post: (path: string, body?: object) =>
            request(app)
                .post(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`)
                .send(body ?? {}),
        get: (path: string) =>
            request(app)
                .get(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        delete: (path: string) =>
            request(app)
                .delete(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
    })

    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json', ...headers },
        })

    const makeSession = (data: Partial<Prisma.SessionUncheckedCreateInput> = {}) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'cart work',
                repoUrl: 'https://github.com/acme/web',
                gitProvider: 'GITHUB',
                githubRepoOwner: 'acme',
                githubRepoName: 'web',
                githubRepoUrl: 'https://github.com/acme/web',
                branch: 'main',
                gitRef: 'abc123',
                ...data,
            },
        })

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `repo-git-owner-${stamp}@example.com` })
        other = await createSignedInUser({ email: `repo-git-other-${stamp}@example.com` })
        await prisma.user.update({
            where: { id: owner.userId },
            data: { creditBalance: 5000 },
        })
        setUserAppToken(owner.userId, 'ghp_owner_token')
        await prisma.user.update({ where: { id: other.userId }, data: { creditBalance: 5000 } })

        setAgentQueue({
            add: async (name: string, data: any) => {
                queued.push({ name, data })
                return { id: `job-${queued.length}` }
            },
        } as any)

        // only GitHub is faked; every other request goes out as it is
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = input.toString()
            if (!url.startsWith('https://api.github.com')) return originalFetch(input, init)
            const method = init?.method ?? 'GET'
            const headers = new Headers(init?.headers)
            githubCalls.push({
                url,
                method,
                auth: headers.get('authorization'),
                body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
            })
            return githubAnswer(url, method)
        }) as typeof fetch
    })

    beforeEach(() => {
        env.GITHUB_REPO_CHECK = true
    })

    afterEach(async () => {
        githubCalls = []
        githubAnswer = () => new Response('{}', { status: 500 })
        queued.length = 0
        await prisma.session.deleteMany({ where: { userId: { in: [owner.userId, other.userId] } } })
    })

    afterAll(async () => {
        globalThis.fetch = originalFetch
        env.GITHUB_REPO_CHECK = savedRepoCheck
        setAgentQueue(null)
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: other.userId })
    })

    describe('POST /session: the repo access check', () => {
        const start = (token: string, body: object) =>
            as(token).post('/session', { type: 'WEB', prompt: 'fix the cart', ...body })

        it('refuses a repo December cannot see, with repo_not_visible', async () => {
            githubAnswer = () => json({ message: 'Not Found' }, 404)
            const res = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })

            expect(res.status).toBe(409)
            expect(res.body.message).toBe("December can't see acme/web.")
            expect(res.body.code).toBe('repo_not_visible')
            expect(res.body.errors).toEqual({ code: 'repo_not_visible' })
            expect(githubCalls[0]?.url).toBe('https://api.github.com/repos/acme/web')
            // the user's token asks (the legacy token here: no app installation)
            expect(githubCalls[0]?.auth).toBe('Bearer ghp_owner_token')
            expect(await prisma.session.count({ where: { userId: owner.userId } })).toBe(0)
        })

        it('refuses a 403 that is not a rate limit', async () => {
            githubAnswer = () =>
                json({ message: 'Resource not accessible' }, 403, { 'x-ratelimit-remaining': '42' })
            const res = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })
            expect(res.status).toBe(409)
            expect(res.body.code).toBe('repo_not_visible')
        })

        it('refuses a branch that does not exist, with branch_not_found', async () => {
            githubAnswer = (url) =>
                url.endsWith('/branches/release-2')
                    ? json({ message: 'Branch not found' }, 404)
                    : json({ full_name: 'acme/web', default_branch: 'develop' })
            const res = await start(owner.token, {
                repoUrl: 'https://github.com/acme/web',
                branch: 'release-2',
            })

            expect(res.status).toBe(409)
            expect(res.body.message).toBe('Branch "release-2" does not exist in acme/web.')
            expect(res.body.code).toBe('branch_not_found')
            expect(githubCalls.map((call) => call.url)).toEqual([
                'https://api.github.com/repos/acme/web',
                'https://api.github.com/repos/acme/web/branches/release-2',
            ])
            expect(await prisma.session.count({ where: { userId: owner.userId } })).toBe(0)
        })

        it('keeps a branch that exists', async () => {
            githubAnswer = (url) =>
                url.includes('/branches/')
                    ? json({ name: 'feat/a' })
                    : json({ full_name: 'acme/web', default_branch: 'develop' })
            const res = await start(owner.token, {
                repoUrl: 'https://github.com/acme/web',
                branch: 'feat/a',
            })
            expect(res.status).toBe(201)
            expect(res.body.data.session.branch).toBe('feat/a')
            expect(githubCalls[1]?.url).toBe(
                'https://api.github.com/repos/acme/web/branches/feat%2Fa'
            )
        })

        it("saves the repo's default branch when no branch is given", async () => {
            githubAnswer = () => json({ full_name: 'acme/web', default_branch: 'develop' })
            const res = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })

            expect(res.status).toBe(201)
            expect(res.body.data.session.branch).toBe('develop')
            const row = await prisma.session.findUnique({
                where: { id: res.body.data.session.id },
            })
            expect(row?.branch).toBe('develop')
            expect(row?.githubRepoOwner).toBe('acme')
        })

        it('asks with no token when the user has no GitHub connection', async () => {
            githubAnswer = () => json({ full_name: 'octo/public', default_branch: 'trunk' })
            const res = await start(other.token, { repoUrl: 'https://github.com/octo/public' })
            expect(res.status).toBe(201)
            expect(res.body.data.session.branch).toBe('trunk')
            expect(githubCalls[0]?.auth).toBeNull()
        })

        it('lets the session start when GitHub is down, rate limited or unreachable', async () => {
            githubAnswer = () => json({ message: 'oops' }, 503)
            const down = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })
            expect(down.status).toBe(201)
            expect(down.body.data.session.branch).toBeNull()

            githubAnswer = () =>
                json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' })
            const limited = await start(owner.token, {
                repoUrl: 'https://github.com/acme/web',
                branch: 'main',
            })
            expect(limited.status).toBe(201)
            expect(limited.body.data.session.branch).toBe('main')

            githubAnswer = () => json({ message: 'slow down' }, 429)
            const tooMany = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })
            expect(tooMany.status).toBe(201)

            githubAnswer = () => {
                throw new TypeError('fetch failed')
            }
            const offline = await start(owner.token, { repoUrl: 'https://github.com/acme/web' })
            expect(offline.status).toBe(201)
        })

        it('does not ask GitHub for a GitLab repo or a session with no repo', async () => {
            const gitlab = await start(owner.token, { repoUrl: 'https://gitlab.com/acme/web' })
            expect(gitlab.status).toBe(201)
            const plain = await start(owner.token, {})
            expect(plain.status).toBe(201)
            expect(githubCalls).toHaveLength(0)
        })
    })

    describe('DELETE /session/:id/repo', () => {
        it('is 404 for a session of another user, and changes nothing', async () => {
            const session = await makeSession()
            const res = await as(other.token).delete(`/session/${session.id}/repo`)
            expect(res.status).toBe(404)
            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row?.githubRepoName).toBe('web')
        })

        it('refuses a session that has a pull request', async () => {
            const session = await makeSession({ prNumber: 12 })
            const res = await as(owner.token).delete(`/session/${session.id}/repo`)
            expect(res.status).toBe(409)
            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row?.githubRepoName).toBe('web')
        })

        it('clears the repo of the session', async () => {
            const session = await makeSession()
            const res = await as(owner.token).delete(`/session/${session.id}/repo`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ ok: true })
            const row = await prisma.session.findUnique({ where: { id: session.id } })
            expect(row).toMatchObject({
                repoUrl: null,
                // not nullable: back to the column default
                gitProvider: 'GITHUB',
                githubRepoOwner: null,
                githubRepoName: null,
                githubRepoUrl: null,
                branch: null,
                gitRef: null,
            })
        })
    })

    describe('POST /session/:id/push', () => {
        it('is 404 for a session of another user, and queues nothing', async () => {
            const session = await makeSession()
            const res = await as(other.token).post(`/session/${session.id}/push`)
            expect(res.status).toBe(404)
            expect(queued).toEqual([])
        })

        it('refuses a session with no repo', async () => {
            const session = await makeSession({
                repoUrl: null,
                githubRepoOwner: null,
                githubRepoName: null,
                githubRepoUrl: null,
            })
            const res = await as(owner.token).post(`/session/${session.id}/push`)
            expect(res.status).toBe(409)
            expect(queued).toEqual([])
        })

        it('queues push_work, at most once every 30 s for a session', async () => {
            const session = await makeSession()
            const res = await as(owner.token).post(`/session/${session.id}/push`)
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ ok: true })
            expect(queued).toEqual([
                {
                    name: 'push_work',
                    data: { taskType: 'push_work', sessionId: session.id, userId: owner.userId },
                },
            ])

            const again = await as(owner.token).post(`/session/${session.id}/push`)
            expect(again.status).toBe(429)
            expect(queued).toHaveLength(1)
        })
    })

    describe('POST /session/:id/pull-request: the base branch', () => {
        const pushed = {
            planFirst: false,
            effort: 'fast',
            openPullRequest: false,
            pushedBranch: 'december/k3f9',
        }
        const openedPr = {
            number: 7,
            html_url: 'https://github.com/acme/web/pull/7',
            title: 'cart work',
            state: 'open',
            draft: true,
            head: { sha: 'f00' },
            base: { repo: { id: 1 } },
        }

        it("opens it on the repo's default branch when the session has no branch", async () => {
            const session = await makeSession({
                branch: null,
                prBranch: 'december/k3f9',
                settings: { create: { config: pushed } },
            })
            githubAnswer = (url, method) => {
                if (url.endsWith('/installation')) return json({}, 404)
                if (url.endsWith('/pulls') && method === 'POST') return json(openedPr, 201)
                if (url === 'https://api.github.com/repos/acme/web') {
                    return json({ full_name: 'acme/web', default_branch: 'develop' })
                }
                return json([])
            }
            const res = await as(owner.token).post(`/session/${session.id}/pull-request`)
            expect(res.status).toBe(201)
            const opened = githubCalls.find((call) => call.method === 'POST')
            expect(opened?.body).toMatchObject({ head: 'december/k3f9', base: 'develop' })
        })

        it('refuses when the base branch cannot be read, and never guesses main', async () => {
            const session = await makeSession({
                branch: null,
                prBranch: 'december/k3f9',
                settings: { create: { config: pushed } },
            })
            githubAnswer = (url) => (url.endsWith('/installation') ? json({}, 404) : json({}, 503))
            const res = await as(owner.token).post(`/session/${session.id}/pull-request`)
            expect(res.status).toBe(502)
            expect(githubCalls.some((call) => call.method === 'POST')).toBe(false)
        })
    })

    describe('GET /session/:id: the git fields', () => {
        it('gives the repo, the branches and the pushed branch', async () => {
            const session = await makeSession({
                prBranch: 'december/k3f9',
                settings: { create: { config: { pushedBranch: 'december/k3f9' } } },
            })
            const res = await as(owner.token).get(`/session/${session.id}`)
            expect(res.status).toBe(200)
            expect(res.body.data.session).toMatchObject({
                githubRepoOwner: 'acme',
                githubRepoName: 'web',
                githubRepoUrl: 'https://github.com/acme/web',
                gitProvider: 'GITHUB',
                branch: 'main',
                prBranch: 'december/k3f9',
                pushedBranch: 'december/k3f9',
            })

            const plain = await makeSession({ repoUrl: null, githubRepoOwner: null })
            const plainRes = await as(owner.token).get(`/session/${plain.id}`)
            expect(plainRes.body.data.session.pushedBranch).toBeNull()
        })
    })
})
