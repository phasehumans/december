import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { prisma } from '@december/database'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { pullRequestRepository } from '../../src/modules/pullrequest/pullrequest.repository'
import { sessionService } from '../../src/modules/session/session.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { Prisma } from '@december/database'

// a session with several pull requests over its life (M3-A): one SessionPullRequest row
// each, the list newest first, webhooks and the tab writing the row of an older one, and
// ?number= on the pull request tab routes. GitHub is faked; no call leaves the process
const { privateKey: appKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
})

describe('the pull requests of one session (SessionPullRequest)', () => {
    const stamp = Date.now()
    const repoOwner = `pr-rows-${stamp}`
    const repoId = `${stamp}`
    const originalFetch = globalThis.fetch
    const originalAppKey = env.GITHUB_APP_PRIVATE_KEY
    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }
    let githubCalls: Array<{ url: string; method: string }> = []

    const send = (method: 'get' | 'patch', token: string, path: string, body?: object) =>
        request(app)
            [method](`/api/v1/session${path}`)
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
            .send(body ?? {})

    const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10))

    /** a session whose newest pull request is #9 (open); #7 was merged before it */
    const makeSession = async (data: Partial<Prisma.SessionUncheckedCreateInput> = {}) => {
        const session = await prisma.session.create({
            data: {
                userId: owner.userId,
                title: 'Dark mode',
                gitProvider: 'GITHUB',
                githubRepoOwner: repoOwner,
                githubRepoName: 'web',
                githubRepoId: repoId,
                branch: 'main',
                prBranch: 'december/dark-mode',
                prNumber: 9,
                prState: 'open',
                prTitle: 'Dark mode, second try',
                prUrl: `https://github.com/${repoOwner}/web/pull/9`,
                prOpenedAt: at(10),
                prUpdatedAt: at(11),
                prAdditions: 12,
                prDeletions: 1,
                ...data,
            },
        })
        await prisma.sessionPullRequest.createMany({
            data: [
                {
                    sessionId: session.id,
                    gitProvider: 'GITHUB',
                    repoId,
                    number: 9,
                    url: `https://github.com/${repoOwner}/web/pull/9`,
                    title: 'Dark mode, second try',
                    state: 'open',
                    headRef: 'december/dark-mode',
                    baseRef: 'main',
                    openedAt: at(10),
                    hostUpdatedAt: at(11),
                    additions: 12,
                    deletions: 1,
                },
                {
                    sessionId: session.id,
                    gitProvider: 'GITHUB',
                    repoId,
                    number: 7,
                    url: `https://github.com/${repoOwner}/web/pull/7`,
                    title: 'Dark mode',
                    state: 'merged',
                    headRef: 'december/dark-mode',
                    baseRef: 'main',
                    openedAt: at(1),
                    mergedAt: at(3),
                    closedAt: at(3),
                    hostUpdatedAt: at(3),
                    additions: 40,
                    deletions: 3,
                    changedFiles: 5,
                },
            ],
        })
        return session
    }

    const readRow = (sessionId: string, number: number) =>
        prisma.sessionPullRequest.findUnique({
            where: { sessionId_number: { sessionId, number } },
        })

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `pr-rows-owner-${stamp}@example.com` })
        other = await createSignedInUser({ email: `pr-rows-other-${stamp}@example.com` })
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
            // the December app is on the repository, and the user may push there
            if (url.endsWith('/installation')) return Response.json({ id: 77 })
            if (url.endsWith('/app/installations/77/access_tokens')) {
                return Response.json({ token: 'ghs_app', expires_at: '2099-01-01T00:00:00Z' })
            }
            if (url.endsWith('/collaborators/chetan/permission')) {
                return Response.json({ permission: 'write' })
            }
            githubCalls.push({ url, method })
            if (method === 'PATCH' && url.endsWith(`/repos/${repoOwner}/web/pulls/7`)) {
                return Response.json({
                    number: 7,
                    state: 'open',
                    draft: false,
                    merged: false,
                    closed_at: null,
                })
            }
            if (url.endsWith(`/repos/${repoOwner}/web/pulls/7/commits?per_page=100&page=1`)) {
                return Response.json([{ sha: 'a'.repeat(40), commit: { message: 'first try' } }])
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

    describe('GET /session/:id/pull-requests', () => {
        it('lists both pull requests, newest first, the first one being pullRequest', async () => {
            const session = await makeSession()
            const res = await send('get', owner.token, `/${session.id}/pull-requests`)
            expect(res.status).toBe(200)
            const data = res.body.data
            expect(data.pullRequest).toMatchObject({ prNumber: 9, state: 'open' })
            expect(data.pullRequests).toHaveLength(2)
            expect(data.pullRequests[0]).toEqual(data.pullRequest)
            expect(data.pullRequests[1]).toEqual({
                prNumber: 7,
                gitProvider: 'GITHUB',
                url: `https://github.com/${repoOwner}/web/pull/7`,
                title: 'Dark mode',
                state: 'merged',
                headRef: 'december/dark-mode',
                baseRef: 'main',
                diffSummary: { additions: 40, deletions: 3, changedFiles: 5 },
                createdAt: at(1).toISOString(),
                updatedAt: at(3).toISOString(),
            })
            expect(data.pushedBranch).toBeNull()
            expect(data.hasRepository).toBe(true)
            expect(data.pullRequestAsked).toBe(false)
        })

        it('pullRequestAsked: true while a run goes that will open one, false otherwise', async () => {
            const session = await makeSession({ prState: 'merged', vmStatus: 'RUNNING' })
            await prisma.sessionPullRequest.update({
                where: { sessionId_number: { sessionId: session.id, number: 9 } },
                data: { state: 'merged' },
            })
            await prisma.sessionSettings.create({
                data: { sessionId: session.id, config: { openPullRequest: true } },
            })
            const asked = await send('get', owner.token, `/${session.id}/pull-requests`)
            expect(asked.body.data.pullRequestAsked).toBe(true)

            // the run ended
            await prisma.session.update({
                where: { id: session.id },
                data: { vmStatus: 'STOPPED' },
            })
            const ended = await send('get', owner.token, `/${session.id}/pull-requests`)
            expect(ended.body.data.pullRequestAsked).toBe(false)

            // a run goes, but the session has an open pull request: the run updates it
            await prisma.session.update({
                where: { id: session.id },
                data: { vmStatus: 'RUNNING', prState: 'open' },
            })
            const live = await send('get', owner.token, `/${session.id}/pull-requests`)
            expect(live.body.data.pullRequestAsked).toBe(false)
        })

        it('a session with no repository and no pull request', async () => {
            const session = await prisma.session.create({
                data: { userId: owner.userId, title: 'no repo', vmStatus: 'RUNNING' },
            })
            const res = await send('get', owner.token, `/${session.id}/pull-requests`)
            expect(res.body.data).toEqual({
                pullRequest: null,
                pullRequests: [],
                pushedBranch: null,
                pullRequestAsked: false,
                hasRepository: false,
            })
        })
    })

    describe('webhooks (applyPullRequestEvent)', () => {
        it('an event for an older pull request writes its row, not the session', async () => {
            const session = await makeSession()
            const result = await sessionService.applyPullRequestEvent({
                gitProvider: 'GITHUB',
                repoId,
                repoOwner,
                repoName: 'web',
                number: 7,
                state: 'closed',
                title: 'Dark mode (old)',
                closedAt: at(12).toISOString(),
                mergedAt: null,
                updatedAt: at(12).toISOString(),
            })
            expect(result).toEqual({ updated: 1 })
            const older = await readRow(session.id, 7)
            expect(older).toMatchObject({
                state: 'closed',
                title: 'Dark mode (old)',
                mergedAt: null,
                closedAt: at(12),
                hostUpdatedAt: at(12),
            })
            const saved = await prisma.session.findUnique({ where: { id: session.id } })
            expect(saved).toMatchObject({ prNumber: 9, prState: 'open' })
            expect(saved?.isArchived).toBe(false)
            // the newest row is untouched
            expect((await readRow(session.id, 9))?.state).toBe('open')
        })

        it('an event for the newest pull request writes the session and its row', async () => {
            const session = await makeSession()
            await sessionService.applyPullRequestEvent({
                gitProvider: 'GITHUB',
                repoId,
                repoOwner,
                repoName: 'web',
                number: 9,
                state: 'draft',
                additions: 20,
                deletions: 2,
            })
            expect((await prisma.session.findUnique({ where: { id: session.id } }))?.prState).toBe(
                'draft'
            )
            expect(await readRow(session.id, 9)).toMatchObject({
                state: 'draft',
                additions: 20,
                deletions: 2,
            })
            expect((await readRow(session.id, 7))?.state).toBe('merged')
        })

        it('a session saved before rows were kept gets the row of its pull request', async () => {
            const session = await prisma.session.create({
                data: {
                    userId: owner.userId,
                    title: 'Old session',
                    gitProvider: 'GITHUB',
                    githubRepoOwner: repoOwner,
                    githubRepoName: 'web',
                    branch: 'develop',
                    prNumber: 31,
                    prState: 'open',
                    prBranch: 'december/old',
                },
            })
            await sessionService.applyPullRequestEvent({
                gitProvider: 'GITHUB',
                repoOwner,
                repoName: 'web',
                number: 31,
                state: 'closed',
                closedAt: at(5).toISOString(),
            })
            expect(await readRow(session.id, 31)).toMatchObject({
                state: 'closed',
                headRef: 'december/old',
                baseRef: 'develop',
                closedAt: at(5),
            })
        })

        it('the webhook notice finds the sessions of an older pull request too', async () => {
            const session = await makeSession()
            const found = await pullRequestRepository.findSessionsForPullRequests({
                repoId,
                repoOwner,
                repoName: 'web',
                numbers: [7, 9],
            })
            expect(found).toHaveLength(2)
            expect(found).toEqual(
                expect.arrayContaining([
                    { id: session.id, number: 7 },
                    { id: session.id, number: 9 },
                ])
            )
        })
    })

    describe('?number= on /session/:id/pull-request', () => {
        it('a number the session did not open is 404, a bad one 400, and GitHub is not called', async () => {
            const session = await makeSession()
            const foreign = await send('get', owner.token, `/${session.id}/pull-request?number=8`)
            expect(foreign.status).toBe(404)
            expect(foreign.body.message).toBe('Pull request not found')
            const write = await send(
                'patch',
                owner.token,
                `/${session.id}/pull-request/state?number=8`,
                { state: 'closed' }
            )
            expect(write.status).toBe(404)
            for (const bad of ['0', '-1', 'abc', '1.5']) {
                const res = await send(
                    'get',
                    owner.token,
                    `/${session.id}/pull-request/commits?number=${bad}`
                )
                expect(res.status).toBe(400)
            }
            // a number of another user's session is still 404 for the session
            const theirs = await send('get', other.token, `/${session.id}/pull-request?number=7`)
            expect(theirs.status).toBe(404)
            expect(theirs.body.message).toBe('Session not found')
            expect(githubCalls).toHaveLength(0)
        })

        it('reads the asked pull request', async () => {
            env.GITHUB_APP_PRIVATE_KEY = appKey
            const session = await makeSession()
            const res = await send(
                'get',
                owner.token,
                `/${session.id}/pull-request/commits?number=7`
            )
            expect(res.status).toBe(200)
            expect(res.body.data.commits).toHaveLength(1)
            expect(githubCalls.map((call) => call.url)).toEqual([
                `https://api.github.com/repos/${repoOwner}/web/pulls/7/commits?per_page=100&page=1`,
            ])
        })

        it('reopening an older pull request writes its row, not the session', async () => {
            env.GITHUB_APP_PRIVATE_KEY = appKey
            const session = await makeSession()
            await prisma.sessionPullRequest.update({
                where: { sessionId_number: { sessionId: session.id, number: 7 } },
                data: { state: 'closed', mergedAt: null },
            })
            const res = await send(
                'patch',
                owner.token,
                `/${session.id}/pull-request/state?number=7`,
                { state: 'open' }
            )
            expect(res.status).toBe(200)
            expect(await readRow(session.id, 7)).toMatchObject({ state: 'open', closedAt: null })
            const saved = await prisma.session.findUnique({ where: { id: session.id } })
            expect(saved).toMatchObject({ prNumber: 9, prState: 'open', prClosedAt: null })
        })

        it('the tab state of the newest pull request writes the session and its row', async () => {
            const session = await makeSession()
            const before = await prisma.session.findUnique({ where: { id: session.id } })
            await pullRequestRepository.savePullRequestState({
                sessionId: session.id,
                number: 9,
                state: 'merged',
                mergedAt: at(15),
                closedAt: at(15),
            })
            const saved = await prisma.session.findUnique({ where: { id: session.id } })
            expect(saved).toMatchObject({ prState: 'merged', prMergedAt: at(15) })
            // the session keeps its place in the lists
            expect(saved?.updatedAt).toEqual(before!.updatedAt)
            expect(await readRow(session.id, 9)).toMatchObject({
                state: 'merged',
                mergedAt: at(15),
            })
        })
    })

    describe('the migration backfill', () => {
        it('makes one row from the pr* fields of a session, once', async () => {
            const session = await prisma.session.create({
                data: {
                    userId: owner.userId,
                    title: 'Before the table',
                    gitProvider: 'GITLAB',
                    githubRepoOwner: repoOwner,
                    githubRepoName: 'web',
                    githubRepoId: '555',
                    branch: 'main',
                    prNumber: 4,
                    prUrl: 'https://gitlab.com/acme/web/-/merge_requests/4',
                    prState: 'merged',
                    prTitle: 'Fix login',
                    prBranch: 'december/login',
                    prOpenedAt: at(1),
                    prMergedAt: at(2),
                    prClosedAt: at(2),
                    prUpdatedAt: at(2),
                },
            })
            const none = await prisma.session.create({
                data: { userId: owner.userId, title: 'No pull request' },
            })
            const sql = readFileSync(
                join(
                    import.meta.dir,
                    '../../../../packages/database/prisma/migrations/20261220120000_session_pull_requests/migration.sql'
                ),
                'utf8'
            )
            const backfill = sql.slice(sql.indexOf('INSERT INTO "SessionPullRequest"'))
            // only this test's sessions: the statement is run as written, limited to them
            const scoped = backfill.replace(
                'WHERE s."prNumber" IS NOT NULL',
                `WHERE s."prNumber" IS NOT NULL AND s."userId" = '${owner.userId}'`
            )
            expect(scoped).not.toBe(backfill)
            await prisma.$executeRawUnsafe(scoped)
            await prisma.$executeRawUnsafe(scoped)

            const rows = await prisma.sessionPullRequest.findMany({
                where: { sessionId: { in: [session.id, none.id] } },
            })
            expect(rows).toHaveLength(1)
            expect(rows[0]).toMatchObject({
                sessionId: session.id,
                gitProvider: 'GITLAB',
                repoId: '555',
                number: 4,
                url: 'https://gitlab.com/acme/web/-/merge_requests/4',
                title: 'Fix login',
                state: 'merged',
                headRef: 'december/login',
                baseRef: 'main',
                openedAt: at(1),
                mergedAt: at(2),
                closedAt: at(2),
                hostUpdatedAt: at(2),
                additions: null,
                deletions: null,
                changedFiles: null,
            })
        })
    })
})
