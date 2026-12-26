import { createServer } from 'http'

import { prisma } from '@december/database'
import { runMarkKey, sessionStatusChannel } from '@december/shared'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'
import { io as connect } from 'socket.io-client'

import { env } from '../../src/env'
import { sessionService } from '../../src/modules/session/session.service'
import { initSocket } from '../../src/socket'
import { cleanupTestUser, createSignedInUser } from '../helpers'

import type { AddressInfo } from 'net'
import type { Socket } from 'socket.io-client'

type StatusEvent = {
    sessionId: string
    vmStatus: string
    sandboxStatus: string | null
    needsAnswer: boolean
    prChecks: string | null
}

// R2 + R3 + R5: a running session shows as running in every list and tab
describe('the run state of a session', () => {
    const stamp = Date.now()
    const httpServer = createServer()
    const redisUrl = env.REDIS_URL || 'redis://localhost:6379'
    // what the worker does: a publish after a status write, and the end of a run
    const redis = new Redis(redisUrl)
    const sessionIds: string[] = []

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let ownerSocket: Socket
    let strangerSocket: Socket
    const ownerEvents: StatusEvent[] = []
    const strangerEvents: StatusEvent[] = []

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

    /** waits until the owner's tab got an event for this session that passes the check */
    const eventFor = async (
        sessionId: string,
        check: (event: StatusEvent) => boolean,
        // only the events after this many
        after = 0
    ) => {
        const end = Date.now() + 5000
        while (Date.now() < end) {
            const found = ownerEvents
                .slice(after)
                .find((event) => event.sessionId === sessionId && check(event))
            if (found) return found
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return null
    }

    const newSession = async (data: object = {}) => {
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'run status', type: 'WEB', ...data },
        })
        sessionIds.push(session.id)
        // createSession clears the cached lists; a row made here does the same
        await sessionService.invalidateRecentSessions({ userId: owner.userId })
        return session.id
    }

    const statusOf = async (sessionId: string) =>
        (await prisma.session.findUnique({ where: { id: sessionId } }))?.vmStatus

    /** the list row as GET /session sends it, through the list cache */
    const listRow = async (sessionId: string) => {
        const list = await sessionService.getUserSessions({
            userId: owner.userId,
            filters: { type: 'WEB', isArchived: false },
        } as any)
        return list.sessions.find((session) => session.id === sessionId)
    }

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `run-status-owner-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `run-status-stranger-${stamp}@example.com` })

        initSocket(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
        // the server subscribes to redis when it starts: give that a moment
        await new Promise((resolve) => setTimeout(resolve, 300))

        ownerSocket = await open(owner.token)
        strangerSocket = await open(stranger.token)
        ownerSocket.on('session_status', (event: StatusEvent) => ownerEvents.push(event))
        strangerSocket.on('session_status', (event: StatusEvent) => strangerEvents.push(event))
    })

    afterAll(async () => {
        for (const sessionId of sessionIds) await redis.del(runMarkKey(sessionId))
        ownerSocket?.disconnect()
        strangerSocket?.disconnect()
        redis.disconnect()
        httpServer.close()
        await prisma.session.deleteMany({ where: { id: { in: sessionIds } } })
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: stranger.userId })
    })

    it('a prompt that starts a run shows the session as starting at once (R3)', async () => {
        const sessionId = await newSession()
        // the list is cached while the session is idle
        expect((await listRow(sessionId))?.vmStatus).toBe('STOPPED')

        const routed = await sessionService.routePrompt({ userId: owner.userId, sessionId })

        expect(routed.route).toBe('run')
        expect(await statusOf(sessionId)).toBe('PROVISIONING')
        // the status write cleared the cached list
        expect((await listRow(sessionId))?.vmStatus).toBe('PROVISIONING')
        // a second prompt during the run changes nothing
        expect((await sessionService.routePrompt({ userId: owner.userId, sessionId })).route).toBe(
            'queued'
        )
        expect(await statusOf(sessionId)).toBe('PROVISIONING')
    })

    it("the owner's tabs hear it, another user's tabs do not (R2)", async () => {
        const sessionId = await newSession()

        await sessionService.routePrompt({ userId: owner.userId, sessionId })

        expect(await eventFor(sessionId, (event) => event.vmStatus === 'PROVISIONING')).toEqual({
            sessionId,
            vmStatus: 'PROVISIONING',
            needsAnswer: false,
            // a session with no pull request has no checks (#672)
            sandboxStatus: null,
            prChecks: null,
        })
        expect(strangerEvents.some((event) => event.sessionId === sessionId)).toBe(false)
    })

    it('a run refused before it starts puts the status back', async () => {
        const sessionId = await newSession({ vmStatus: 'FAILED' })
        const routed = await sessionService.routePrompt({ userId: owner.userId, sessionId })
        expect(await statusOf(sessionId)).toBe('PROVISIONING')

        await sessionService.releaseRun({ sessionId, runId: routed.runId! })

        // the failed run before keeps showing; the session is free for the next prompt
        expect(await statusOf(sessionId)).toBe('FAILED')
        expect(await redis.exists(runMarkKey(sessionId))).toBe(0)
        expect(await eventFor(sessionId, (event) => event.vmStatus === 'FAILED')).not.toBeNull()
    })

    it('a run the server starts by itself (GitHub app, Continue) shows as starting too', async () => {
        const sessionId = await newSession()

        const runId = await sessionService.claimSessionRun({ sessionId })

        expect(typeof runId).toBe('string')
        expect(await statusOf(sessionId)).toBe('PROVISIONING')
        await sessionService.releaseRun({ sessionId, runId: runId! })
        expect(await statusOf(sessionId)).toBe('STOPPED')
    })

    it('the session detail says a run is active from the run mark (R5)', async () => {
        const sessionId = await newSession()
        const detail = () => sessionService.getSession({ userId: owner.userId, sessionId })
        expect((await detail()).session.isRunActive).toBe(false)

        const runId = await sessionService.claimSessionRun({ sessionId })
        expect((await detail()).session.isRunActive).toBe(true)

        await sessionService.releaseRun({ sessionId, runId: runId! })
        expect((await detail()).session.isRunActive).toBe(false)
    })

    it("a worker's status write reaches the owner's tabs and clears the cached list", async () => {
        const sessionId = await newSession()
        expect((await listRow(sessionId))?.vmStatus).toBe('STOPPED')

        // the worker started the sandbox, saved RUNNING and published
        await prisma.session.update({ where: { id: sessionId }, data: { vmStatus: 'RUNNING' } })
        await redis.publish(sessionStatusChannel(sessionId), '{}')

        expect(await eventFor(sessionId, (event) => event.vmStatus === 'RUNNING')).not.toBeNull()
        expect((await listRow(sessionId))?.vmStatus).toBe('RUNNING')
    })

    it('the end of a run (RunClosed) reaches the tabs', async () => {
        const sessionId = await newSession({ vmStatus: 'RUNNING' })
        expect((await listRow(sessionId))?.vmStatus).toBe('RUNNING')

        await prisma.session.update({ where: { id: sessionId }, data: { vmStatus: 'STOPPED' } })
        await redis.publish(
            `session_events:${sessionId}`,
            JSON.stringify({ type: 'RunClosed', sessionId, runFollows: false })
        )

        expect(await eventFor(sessionId, (event) => event.vmStatus === 'STOPPED')).not.toBeNull()
        expect((await listRow(sessionId))?.vmStatus).toBe('STOPPED')
    })

    it('a question asked and answered reaches the tabs (Needs answer)', async () => {
        const sessionId = await newSession({ vmStatus: 'RUNNING' })

        await sessionService.markQuestionAsked({ sessionId, question: 'which one?' })
        expect(await eventFor(sessionId, (event) => event.needsAnswer)).toEqual({
            sessionId,
            vmStatus: 'RUNNING',
            needsAnswer: true,
            sandboxStatus: null,
            prChecks: null,
        })
        expect((await listRow(sessionId))?.needsAnswer).toBe(true)

        const seen = ownerEvents.length
        await sessionService.clearPendingQuestion({ userId: owner.userId, sessionId })
        expect(await eventFor(sessionId, (event) => !event.needsAnswer, seen)).not.toBeNull()
        expect((await listRow(sessionId))?.needsAnswer).toBe(false)
    })
})
