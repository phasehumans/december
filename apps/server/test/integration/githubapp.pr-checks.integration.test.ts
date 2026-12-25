import crypto from 'crypto'
import { createServer } from 'http'

import { prisma } from '@december/database'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { io as connect } from 'socket.io-client'
import request from 'supertest'

import app from '../../src/app'
import { env } from '../../src/env'
import { appCache } from '../../src/shared/cache'
import { initSocket } from '../../src/socket'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { Prisma } from '@december/database'
import type { AddressInfo } from 'net'
import type { Socket } from 'socket.io-client'

type StatusEvent = { sessionId: string; vmStatus: string; needsAnswer: boolean; prChecks: unknown }

// #672: the check_suite and check_run webhooks of the GitHub app keep the state of the
// checks on the sessions of December pull requests, GET /sessions returns it, and
// session_status sends it to open lists
describe('the state of the pull request checks on a session', () => {
    const stamp = Date.now()
    // a repository only this file uses, so the webhooks touch no other rows
    const repoOwner = `checks-acme-${stamp}`
    const repoId = 672001
    const httpServer = createServer()

    let owner: { userId: string; token: string }
    let other: { userId: string; token: string }
    let ownerSocket: Socket
    let otherSocket: Socket
    const ownerEvents: StatusEvent[] = []
    const otherEvents: StatusEvent[] = []

    let minute = 0
    /** a session with an open pull request; each one has its own number */
    const makePr = async (data: Partial<Prisma.SessionUncheckedCreateInput> = {}) => {
        minute += 1
        const at = new Date(Date.UTC(2026, 0, 1, 0, minute))
        return prisma.session.create({
            data: {
                userId: owner.userId,
                title: `checks ${minute}`,
                createdAt: at,
                updatedAt: at,
                githubRepoOwner: repoOwner,
                githubRepoName: 'web',
                githubRepoId: String(repoId),
                prNumber: minute,
                prState: 'open',
                ...data,
            },
        })
    }
    const saved = async (id: string) => {
        const row = await prisma.session.findUnique({ where: { id } })
        return { state: row?.prChecks ?? null, detail: row?.prChecksDetail as any, row }
    }

    const sign = (body: string) =>
        `sha256=${crypto
            .createHmac('sha256', env.GITHUB_APP_WEBHOOK_SECRET || 'secret')
            .update(body)
            .digest('hex')}`
    const send = (event: string, payload: object, signature?: string | null) => {
        const body = JSON.stringify(payload)
        const req = request(app)
            .post('/api/v1/githubapp/webhook')
            .set('Content-Type', 'application/json')
            .set('x-github-event', event)
        const header = signature === undefined ? sign(body) : signature
        return (header === null ? req : req.set('x-hub-signature-256', header)).send(body)
    }

    const repository = { id: repoId, name: 'web', owner: { login: repoOwner } }
    /** second `s` of one minute: the times GitHub puts on its events */
    const time = (s: number) => new Date(Date.UTC(2026, 11, 25, 10, 0, s)).toISOString()
    const pulls = (number: number, sha: string) => [{ number, head: { sha, ref: 'december/x' } }]

    /** check_suite completed */
    const suiteDone = (
        number: number,
        data: { id?: number; sha?: string; conclusion?: string; at?: number; head?: string } = {}
    ) => {
        const { id = 1, sha = 'aaa', conclusion = 'success', at = 30, head = sha } = data
        return send('check_suite', {
            action: 'completed',
            repository,
            check_suite: {
                id,
                head_sha: sha,
                status: 'completed',
                conclusion,
                updated_at: time(at),
                pull_requests: pulls(number, head),
            },
        })
    }
    /** check_run created: a check of the suite waits or works */
    const runStarted = (
        number: number,
        data: { id?: number; sha?: string; at?: number; head?: string } = {}
    ) => {
        const { id = 1, sha = 'aaa', at = 10, head = sha } = data
        return send('check_run', {
            action: 'created',
            repository,
            check_run: {
                id: id * 100 + at,
                head_sha: sha,
                status: 'queued',
                conclusion: null,
                started_at: time(at),
                check_suite: { id, head_sha: sha },
                pull_requests: pulls(number, head),
            },
        })
    }
    /** pull_request synchronize: the pull request has a new head commit */
    const pushed = (number: number, sha: string, at: number) =>
        send('pull_request', {
            action: 'synchronize',
            repository,
            pull_request: {
                number,
                state: 'open',
                draft: false,
                merged_at: null,
                closed_at: null,
                updated_at: time(at),
                head: { sha },
            },
        })

    const list = (token: string) =>
        request(app)
            .get('/api/v1/sessions')
            .query({ limit: '100' })
            .set('x-forwarded-for', getRandomIP())
            .set('Authorization', `Bearer ${token}`)
    const listRow = async (token: string, id: string) =>
        (await list(token)).body.data.sessions.find((s: { id: string }) => s.id === id)

    const open = (token: string) =>
        new Promise<Socket>((resolve, reject) => {
            const { port } = httpServer.address() as AddressInfo
            const socket = connect(`http://127.0.0.1:${port}`, {
                auth: { token },
                transports: ['websocket'],
                forceNew: true,
                reconnection: false,
            })
            socket.once('connect', () => resolve(socket))
            socket.once('connect_error', reject)
        })
    /** waits until the owner's tab got an event for this session with this state */
    const eventFor = async (sessionId: string, prChecks: string | null, after = 0) => {
        const end = Date.now() + 5000
        while (Date.now() < end) {
            const found = ownerEvents
                .slice(after)
                .find((event) => event.sessionId === sessionId && event.prChecks === prChecks)
            if (found) return found
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return null
    }

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `checks-owner-${stamp}@example.com` })
        other = await createSignedInUser({ email: `checks-other-${stamp}@example.com` })

        initSocket(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
        // the server subscribes to redis when it starts: give that a moment
        await new Promise((resolve) => setTimeout(resolve, 300))
        ownerSocket = await open(owner.token)
        otherSocket = await open(other.token)
        ownerSocket.on('session_status', (event: StatusEvent) => ownerEvents.push(event))
        otherSocket.on('session_status', (event: StatusEvent) => otherEvents.push(event))
    })

    beforeEach(async () => {
        await prisma.session.deleteMany({ where: { userId: { in: [owner.userId, other.userId] } } })
        // the rows are written straight to the database: the cached lists of the users go
        await appCache.delPattern(appCache.key('sessions', 'recent', owner.userId, '*'))
        await appCache.delPattern(appCache.key('sessions', 'recent', other.userId, '*'))
    })

    afterAll(async () => {
        ownerSocket?.disconnect()
        otherSocket?.disconnect()
        httpServer.close()
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: other.userId })
    })

    describe('each state', () => {
        it('pending when a check starts', async () => {
            const pr = await makePr()
            expect((await saved(pr.id)).state).toBeNull()

            expect((await runStarted(pr.prNumber as number)).status).toBe(200)

            const now = await saved(pr.id)
            expect(now.state).toBe('pending')
            expect(now.detail).toMatchObject({ number: pr.prNumber, sha: 'aaa' })
        })

        it('passing when the suite passes', async () => {
            const pr = await makePr()
            await runStarted(pr.prNumber as number)
            await suiteDone(pr.prNumber as number, { conclusion: 'success' })
            expect((await saved(pr.id)).state).toBe('passing')
        })

        it('failing when the suite fails, times out or is cancelled', async () => {
            for (const conclusion of ['failure', 'timed_out', 'cancelled']) {
                const pr = await makePr()
                await suiteDone(pr.prNumber as number, { conclusion })
                expect((await saved(pr.id)).state).toBe('failing')
            }
        })

        it('the session keeps its date, so a check does not move it up the lists', async () => {
            const pr = await makePr()
            await suiteDone(pr.prNumber as number)
            const now = await saved(pr.id)
            expect(now.state).toBe('passing')
            expect(now.row?.updatedAt.toISOString()).toBe(pr.updatedAt.toISOString())
        })
    })

    describe('several check suites of one commit', () => {
        it('pending while one still runs, failing as soon as a finished one failed', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await runStarted(number, { id: 1, at: 10 })
            await runStarted(number, { id: 2, at: 11 })
            await suiteDone(number, { id: 1, conclusion: 'success', at: 20 })
            expect((await saved(pr.id)).state).toBe('pending')

            await runStarted(number, { id: 3, at: 21 })
            await suiteDone(number, { id: 2, conclusion: 'failure', at: 25 })
            // suite 3 still runs, but a finished one failed
            expect((await saved(pr.id)).state).toBe('failing')
        })

        it('passing only when all finished ones passed', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await suiteDone(number, { id: 1, conclusion: 'success', at: 20 })
            await suiteDone(number, { id: 2, conclusion: 'failure', at: 21 })
            expect((await saved(pr.id)).state).toBe('failing')

            // the failed suite runs again and passes
            await runStarted(number, { id: 2, at: 40 })
            expect((await saved(pr.id)).state).toBe('pending')
            await suiteDone(number, { id: 2, conclusion: 'success', at: 50 })
            expect((await saved(pr.id)).state).toBe('passing')
        })

        it('a start that comes after the end of its suite does not make it pending again', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await suiteDone(number, { id: 1, conclusion: 'success', at: 20 })
            await runStarted(number, { id: 1, at: 10 })
            expect((await saved(pr.id)).state).toBe('passing')
        })

        it('suites that end at the same moment are all kept', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            const ids = [1, 2, 3, 4, 5, 6]
            const answers = await Promise.all(
                ids.map((id) =>
                    suiteDone(number, { id, conclusion: id === 4 ? 'failure' : 'success' })
                )
            )
            expect(answers.map((res) => res.status)).toEqual(ids.map(() => 200))

            const now = await saved(pr.id)
            expect(Object.keys(now.detail.suites).sort()).toEqual(ids.map(String))
            expect(now.state).toBe('failing')
        })
    })

    describe('an old commit', () => {
        it('a new head commit clears the state', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await suiteDone(number, { sha: 'aaa', conclusion: 'failure', at: 20 })
            expect((await saved(pr.id)).state).toBe('failing')

            await pushed(number, 'bbb', 30)

            const now = await saved(pr.id)
            expect(now.state).toBeNull()
            expect(now.detail).toMatchObject({ sha: 'bbb', suites: {} })
            expect(now.row?.updatedAt.toISOString()).toBe(pr.updatedAt.toISOString())
        })

        it('an event of the old commit does not overwrite the state of the newest', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await runStarted(number, { sha: 'aaa', at: 5 })
            await pushed(number, 'bbb', 30)
            await runStarted(number, { id: 2, sha: 'bbb', at: 31 })
            expect((await saved(pr.id)).state).toBe('pending')

            // the suite of the old commit ended before the push; its event comes late
            await suiteDone(number, { id: 1, sha: 'aaa', conclusion: 'failure', at: 20 })
            let now = await saved(pr.id)
            expect(now.state).toBe('pending')
            expect(now.detail.sha).toBe('bbb')

            // it ended after the push: GitHub then names the new head of the pull request
            await suiteDone(number, {
                id: 1,
                sha: 'aaa',
                head: 'bbb',
                conclusion: 'failure',
                at: 40,
            })
            now = await saved(pr.id)
            expect(now.state).toBe('pending')
            expect(Object.keys(now.detail.suites)).toEqual(['2'])
        })

        it('a check of a new commit the server did not hear of starts new', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await suiteDone(number, { id: 1, sha: 'aaa', conclusion: 'failure', at: 20 })

            // no pull_request event came for the push of bbb
            await runStarted(number, { id: 2, sha: 'bbb', at: 35 })

            const now = await saved(pr.id)
            expect(now.state).toBe('pending')
            expect(now.detail).toMatchObject({ sha: 'bbb' })
            expect(Object.keys(now.detail.suites)).toEqual(['2'])
        })
    })

    describe('which pull requests', () => {
        it('a pull request that no December session opened changes nothing', async () => {
            const pr = await makePr()
            const otherRepo = await makePr({ githubRepoId: '999', githubRepoName: 'api' })

            // another number in the repository of the session
            const res = await suiteDone(9000, { conclusion: 'failure' })
            expect(res.status).toBe(200)
            // the same number in another repository
            await send('check_suite', {
                action: 'completed',
                repository: { id: 555, name: 'other', owner: { login: repoOwner } },
                check_suite: {
                    id: 1,
                    head_sha: 'aaa',
                    status: 'completed',
                    conclusion: 'failure',
                    updated_at: time(30),
                    pull_requests: pulls(pr.prNumber as number, 'aaa'),
                },
            })

            for (const id of [pr.id, otherRepo.id]) {
                const now = await saved(id)
                expect(now.state).toBeNull()
                expect(now.detail).toBeNull()
            }
        })

        it('only the newest pull request of a session has checks', async () => {
            const pr = await makePr()
            const older = (pr.prNumber as number) + 5000
            await prisma.sessionPullRequest.create({
                data: { sessionId: pr.id, number: older, repoId: String(repoId), state: 'merged' },
            })
            await suiteDone(older, { conclusion: 'failure' })
            expect((await saved(pr.id)).state).toBeNull()
        })

        it('a commit of no pull request changes nothing', async () => {
            const pr = await makePr()
            const res = await send('check_suite', {
                action: 'completed',
                repository,
                check_suite: {
                    id: 1,
                    head_sha: 'aaa',
                    status: 'completed',
                    conclusion: 'failure',
                    updated_at: time(30),
                    pull_requests: [],
                },
            })
            expect(res.status).toBe(200)
            expect((await saved(pr.id)).state).toBeNull()
        })
    })

    describe('the signature', () => {
        it('refuses a bad or missing signature and writes nothing', async () => {
            const pr = await makePr()
            const payload = {
                action: 'completed',
                repository,
                check_suite: {
                    id: 1,
                    head_sha: 'aaa',
                    status: 'completed',
                    conclusion: 'failure',
                    updated_at: time(30),
                    pull_requests: pulls(pr.prNumber as number, 'aaa'),
                },
            }
            const wrong = `sha256=${crypto
                .createHmac('sha256', 'not-the-secret')
                .update(JSON.stringify(payload))
                .digest('hex')}`

            expect((await send('check_suite', payload, wrong)).status).toBe(401)
            expect((await send('check_suite', payload, null)).status).toBe(401)
            const now = await saved(pr.id)
            expect(now.state).toBeNull()
            expect(now.detail).toBeNull()

            // the same payload with the right signature is taken
            expect((await send('check_suite', payload)).status).toBe(200)
            expect((await saved(pr.id)).state).toBe('failing')
        })
    })

    describe('GET /sessions and session_status', () => {
        it('the list returns the state, and a webhook clears the cached list', async () => {
            const pr = await makePr()
            const plain = await prisma.session.create({
                data: { userId: owner.userId, title: 'no pull request' },
            })
            // the list is cached from here on
            expect((await listRow(owner.token, pr.id)).prChecks).toBeNull()
            expect((await listRow(owner.token, plain.id)).prChecks).toBeNull()

            await runStarted(pr.prNumber as number)
            expect((await listRow(owner.token, pr.id)).prChecks).toBe('pending')

            await suiteDone(pr.prNumber as number, { conclusion: 'failure' })
            expect((await listRow(owner.token, pr.id)).prChecks).toBe('failing')
            expect((await listRow(owner.token, plain.id)).prChecks).toBeNull()

            // another user sees neither the row nor its checks
            expect(await listRow(other.token, pr.id)).toBeUndefined()

            // the session itself: the state, without the suites it is made from
            const one = await request(app)
                .get(`/api/v1/sessions/${pr.id}`)
                .query({ messageLimit: '0' })
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${owner.token}`)
            expect(one.status).toBe(200)
            expect(one.body.data.session.prChecks).toBe('failing')
            expect(one.body.data.session).not.toHaveProperty('prChecksDetail')
        })

        it('a later pull request of the session starts with no state', async () => {
            const pr = await makePr()
            await suiteDone(pr.prNumber as number, { conclusion: 'failure' })
            expect((await listRow(owner.token, pr.id)).prChecks).toBe('failing')

            // the worker saves the next pull request of the session; it knows no checks
            const next = (pr.prNumber as number) + 7000
            await prisma.session.update({ where: { id: pr.id }, data: { prNumber: next } })
            await appCache.delPattern(appCache.key('sessions', 'recent', owner.userId, '*'))
            expect((await listRow(owner.token, pr.id)).prChecks).toBeNull()

            // its first check starts new: the suites of the pull request before are gone
            await runStarted(next, { id: 8, sha: 'ccc', at: 50 })
            expect((await listRow(owner.token, pr.id)).prChecks).toBe('pending')
            expect(Object.keys((await saved(pr.id)).detail.suites)).toEqual(['8'])
        })

        it("session_status carries the state to the owner's tabs only", async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            const before = ownerEvents.length

            await runStarted(number)
            expect(await eventFor(pr.id, 'pending', before)).toEqual({
                sessionId: pr.id,
                vmStatus: 'STOPPED',
                needsAnswer: false,
                prChecks: 'pending',
            })

            await suiteDone(number, { conclusion: 'success' })
            expect(await eventFor(pr.id, 'passing', before)).not.toBeNull()

            // a new head commit: open lists drop the state
            const cleared = ownerEvents.length
            await pushed(number, 'bbb', 45)
            expect(await eventFor(pr.id, null, cleared)).not.toBeNull()

            expect(otherEvents.some((event) => event.sessionId === pr.id)).toBe(false)
        })

        it('an event that does not change the state sends nothing', async () => {
            const pr = await makePr()
            const number = pr.prNumber as number
            await runStarted(number, { id: 1, at: 10 })
            expect(await eventFor(pr.id, 'pending')).not.toBeNull()
            const count = ownerEvents.filter((event) => event.sessionId === pr.id).length

            // a second suite starts: the state stays pending
            await runStarted(number, { id: 2, at: 11 })
            await new Promise((resolve) => setTimeout(resolve, 300))
            expect(ownerEvents.filter((event) => event.sessionId === pr.id)).toHaveLength(count)
            expect(Object.keys((await saved(pr.id)).detail.suites)).toEqual(['1', '2'])
        })
    })
})
