import { createServer } from 'http'

import { prisma } from '@december/database'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'
import { io as connect } from 'socket.io-client'

import { env } from '../../src/env'
import { sessionCache } from '../../src/modules/auth/auth.cache'
import { sessionService } from '../../src/modules/session/session.service'
import { initSocket } from '../../src/socket'
import { cleanupTestUser, createSignedInUser } from '../helpers'

import type { AddressInfo } from 'net'
import type { Socket } from 'socket.io-client'

// a signed-in user reaches only their own sessions over the socket
describe('socket session ownership', () => {
    const stamp = Date.now()
    const httpServer = createServer()
    const redisUrl = env.REDIS_URL || 'redis://localhost:6379'
    const publisher = new Redis(redisUrl)
    const subscriber = new Redis(redisUrl)
    const received: Array<{ channel: string; message: string }> = []

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let sessionId: string
    let ownerSocket: Socket
    let strangerSocket: Socket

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

    const once = <T>(socket: Socket, event: string) =>
        new Promise<T>((resolve) => socket.once(event, (payload: T) => resolve(payload)))

    /** the server has read every event this socket sent before; then a short wait for its work */
    const settle = async (socket: Socket) => {
        const pong = once(socket, 'pong')
        socket.emit('ping')
        await pong
        await new Promise((resolve) => setTimeout(resolve, 300))
    }

    const waitFor = async (check: () => boolean) => {
        const end = Date.now() + 5000
        while (!check() && Date.now() < end) {
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
    }

    const on = (channel: string) =>
        received.filter((entry) => entry.channel === channel).map((entry) => entry.message)

    beforeAll(async () => {
        owner = await createSignedInUser({ email: `socket-owner-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `socket-stranger-${stamp}@example.com` })
        const session = await prisma.session.create({
            data: { userId: owner.userId, title: 'socket ownership' },
        })
        sessionId = session.id

        initSocket(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
        // the server subscribes to redis when it starts: give that a moment
        await new Promise((resolve) => setTimeout(resolve, 300))

        subscriber.on('message', (channel, message) => received.push({ channel, message }))
        await subscriber.subscribe(
            `session_question_answer:${sessionId}`,
            `session_terminal_input:${sessionId}`,
            `session_terminal_resize:${sessionId}`,
            `session_terminal_attach:${sessionId}`,
            `session_terminal_detach:${sessionId}`,
            `session_screen_attach:${sessionId}`,
            `session_screen_detach:${sessionId}`
        )

        ownerSocket = await open(owner.token)
        strangerSocket = await open(stranger.token)
    })

    afterAll(async () => {
        ownerSocket?.disconnect()
        strangerSocket?.disconnect()
        subscriber.disconnect()
        publisher.disconnect()
        httpServer.close()
        await cleanupTestUser({ id: owner.userId })
        await cleanupTestUser({ id: stranger.userId })
    })

    it('ownsSession is true only for the owner of the session', async () => {
        expect(await sessionService.ownsSession({ userId: owner.userId, sessionId })).toBe(true)
        expect(await sessionService.ownsSession({ userId: stranger.userId, sessionId })).toBe(false)
        expect(
            await sessionService.ownsSession({ userId: owner.userId, sessionId: 'no-such-session' })
        ).toBe(false)
        expect(await sessionService.ownsSession({ userId: undefined, sessionId })).toBe(false)
        expect(
            await sessionService.ownsSession({ userId: owner.userId, sessionId: { id: 1 } })
        ).toBe(false)
    })

    it('send_prompt to a session of another user is refused', async () => {
        const error = once<{ message: string }>(strangerSocket, 'error')
        strangerSocket.emit('send_prompt', { sessionId, prompt: 'delete everything' })

        expect((await error).message).toBe('Session not found')
        expect(await prisma.message.count({ where: { sessionId } })).toBe(0)
    })

    it('send_prompt with no text is refused: no message is saved and no run is claimed', async () => {
        for (const prompt of ['', '   \n ']) {
            const error = once<{ message: string }>(ownerSocket, 'error')
            ownerSocket.emit('send_prompt', { sessionId, prompt })
            expect((await error).message).toBe('prompt is required')
        }

        expect(await prisma.message.count({ where: { sessionId } })).toBe(0)
        // the session is free: a real prompt can still start a run
        const runId = await sessionService.claimSessionRun({ sessionId })
        expect(typeof runId).toBe('string')
        await sessionService.releaseRun({ sessionId, runId: runId! })
    })

    it('join_session gives the events of a session only to its owner', async () => {
        const strangerEvents: unknown[] = []
        strangerSocket.on('agent_event', (event) => strangerEvents.push(event))
        const ownerEvent = once<{ type: string }>(ownerSocket, 'agent_event')

        strangerSocket.emit('join_session', sessionId)
        ownerSocket.emit('join_session', sessionId)
        await settle(strangerSocket)
        await settle(ownerSocket)
        await publisher.publish(`session_events:${sessionId}`, JSON.stringify({ type: 'Probe' }))

        expect((await ownerEvent).type).toBe('Probe')
        await settle(strangerSocket)
        expect(strangerEvents).toEqual([])
    })

    it('QUESTION_ANSWER reaches the agent only from the owner', async () => {
        const channel = `session_question_answer:${sessionId}`

        strangerSocket.emit('QUESTION_ANSWER', { sessionId, questionId: 'q1', answer: 'no' })
        await settle(strangerSocket)
        ownerSocket.emit('QUESTION_ANSWER', { sessionId, questionId: 'q1', answer: 'yes' })
        await waitFor(() => on(channel).length > 0)

        expect(on(channel).map((message) => JSON.parse(message).answer)).toEqual(['yes'])
    })

    it('terminal events reach the sandbox only from the owner', async () => {
        const input = `session_terminal_input:${sessionId}`
        const resize = `session_terminal_resize:${sessionId}`
        const attach = `session_terminal_attach:${sessionId}`
        const detach = `session_terminal_detach:${sessionId}`

        strangerSocket.emit('join_session_terminal', { sessionId })
        strangerSocket.emit('TERMINAL_INPUT', { sessionId, data: 'rm -rf /\n' })
        strangerSocket.emit('TERMINAL_RESIZE', { sessionId, cols: 1, rows: 1 })
        strangerSocket.emit('leave_session_terminal', { sessionId })
        await settle(strangerSocket)

        ownerSocket.emit('join_session_terminal', { sessionId })
        ownerSocket.emit('TERMINAL_INPUT', { sessionId, data: 'ls\n' })
        ownerSocket.emit('TERMINAL_RESIZE', { sessionId, cols: 120, rows: 30 })
        await waitFor(() => on(resize).length > 0 && on(input).length > 0)
        ownerSocket.emit('leave_session_terminal', { sessionId })
        await waitFor(() => on(detach).length > 0)

        expect(on(input)).toEqual(['ls\n'])
        expect(on(resize).map((message) => JSON.parse(message))).toEqual([{ cols: 120, rows: 30 }])
        // the socket id says who gets the old output (B4)
        const viewer = { userId: owner.userId, socketId: ownerSocket.id }
        expect(on(attach).map((message) => JSON.parse(message))).toEqual([viewer])
        expect(on(detach).map((message) => JSON.parse(message))).toEqual([viewer])
    })

    it('terminal output of a session goes only to its owner', async () => {
        const strangerData: unknown[] = []
        strangerSocket.on('TERMINAL_DATA', (data) => strangerData.push(data))
        const ownerData = once<unknown>(ownerSocket, 'TERMINAL_DATA')

        strangerSocket.emit('join_session_terminal', { sessionId })
        ownerSocket.emit('join_session_terminal', { sessionId })
        await settle(strangerSocket)
        await settle(ownerSocket)
        await publisher.publish(`session_terminal_data:${sessionId}`, 'secret output')

        // TM2-B: the output says its shell; Shell 1 keeps the channel of before
        expect(await ownerData).toEqual({ sessionId, shellId: 's1', data: 'secret output' })
        const later: Array<{ shellId?: string }> = []
        const collect = (payload: { shellId?: string }) => later.push(payload)
        ownerSocket.on('TERMINAL_DATA', collect)
        await publisher.publish(`session_terminal_data:${sessionId}:s3`, 'in shell 3')
        await waitFor(() => later.some((item) => item.shellId === 's3'))
        ownerSocket.off('TERMINAL_DATA', collect)
        // another server on the same Redis (a dev server) can send it twice: same payload
        const fromThree = later.filter((item) => item.shellId === 's3')
        expect(fromThree.length).toBeGreaterThan(0)
        for (const item of fromThree) {
            expect(item).toEqual({ sessionId, shellId: 's3', data: 'in shell 3' } as any)
        }
        await settle(strangerSocket)
        expect(strangerData).toEqual([])
    })

    it('opening a terminal says its status from the saved state first (B2)', async () => {
        const status = once<{ sessionId: string; status: string }>(ownerSocket, 'TERMINAL_STATUS')
        ownerSocket.emit('join_session_terminal', { sessionId })
        // the session has no machine
        expect(await status).toEqual({ sessionId, status: 'none' })

        await prisma.session.update({
            where: { id: sessionId },
            data: { vmId: `vm-socket-${stamp}`, sandboxStatus: 'PAUSED' },
        })
        const paused = once<{ status: string }>(ownerSocket, 'TERMINAL_STATUS')
        ownerSocket.emit('join_session_terminal', { sessionId })
        expect((await paused).status).toBe('paused')

        // the worker's status goes to the terminal room
        const ready = once<{ status: string }>(ownerSocket, 'TERMINAL_STATUS')
        await publisher.publish(
            `session_terminal_status:${sessionId}`,
            JSON.stringify({ status: 'ready' })
        )
        expect((await ready).status).toBe('ready')
        await prisma.session.update({
            where: { id: sessionId },
            data: { vmId: null, sandboxStatus: null },
        })
    })

    it('the old output of a terminal goes only to the socket that opened it (B4)', async () => {
        const second = await open(owner.token)
        try {
            const secondData: unknown[] = []
            second.on('TERMINAL_DATA', (data) => secondData.push(data))
            ownerSocket.emit('join_session_terminal', { sessionId })
            second.emit('join_session_terminal', { sessionId })
            await settle(ownerSocket)
            await settle(second)

            const ownerData = once<unknown>(ownerSocket, 'TERMINAL_DATA')
            await publisher.publish(
                `session_terminal_replay:${sessionId}`,
                JSON.stringify({ socketId: ownerSocket.id, data: 'old output', shellId: 's2' })
            )
            expect(await ownerData).toEqual({
                sessionId,
                shellId: 's2',
                data: 'old output',
                replay: true,
            })
            await settle(second)
            expect(secondData).toEqual([])
        } finally {
            second.disconnect()
        }
    })

    it('keys and sizes go to the shell named; shell actions only from the owner (TM2-B)', async () => {
        const inputTwo = `session_terminal_input:${sessionId}:s2`
        const resize = `session_terminal_resize:${sessionId}`
        const shell = `session_terminal_shell:${sessionId}`
        await subscriber.subscribe(inputTwo, shell)
        received.length = 0

        strangerSocket.emit('join_session_terminal', { sessionId })
        strangerSocket.emit('TERMINAL_SHELL', { sessionId, action: 'create' })
        strangerSocket.emit('TERMINAL_INPUT', { sessionId, shellId: 's2', data: 'whoami\n' })
        await settle(strangerSocket)

        ownerSocket.emit('join_session_terminal', { sessionId })
        ownerSocket.emit('TERMINAL_INPUT', { sessionId, shellId: 's2', data: 'pwd\n' })
        // a shell id that is not one of s1 to s4 goes nowhere
        ownerSocket.emit('TERMINAL_INPUT', { sessionId, shellId: 's2:x', data: 'bad\n' })
        ownerSocket.emit('TERMINAL_RESIZE', { sessionId, shellId: 's2', cols: 90, rows: 20 })
        ownerSocket.emit('TERMINAL_SHELL', { sessionId, action: 'create' })
        ownerSocket.emit('TERMINAL_SHELL', {
            sessionId,
            action: 'rename',
            shellId: 's2',
            name: 'server',
        })
        ownerSocket.emit('TERMINAL_SHELL', { sessionId, action: 'drop', shellId: 's2' })
        ownerSocket.emit('TERMINAL_SHELL', { sessionId, action: 'close' })
        await waitFor(() => on(shell).length >= 2 && on(resize).length > 0)
        await settle(ownerSocket)

        expect(on(inputTwo)).toEqual(['pwd\n'])
        expect(on(resize).map((message) => JSON.parse(message))).toEqual([
            { cols: 90, rows: 20, shellId: 's2' },
        ])
        expect(on(shell).map((message) => JSON.parse(message))).toEqual([
            { action: 'create' },
            { action: 'rename', shellId: 's2', name: 'server' },
        ])
        ownerSocket.emit('leave_session_terminal', { sessionId })
        strangerSocket.emit('leave_session_terminal', { sessionId })
        await subscriber.unsubscribe(inputTwo, shell)
    })

    it('the shell list goes to the terminal room only (TM2-B)', async () => {
        const strangerLists: unknown[] = []
        strangerSocket.on('TERMINAL_SHELLS', (list) => strangerLists.push(list))
        strangerSocket.emit('join_session_terminal', { sessionId })
        ownerSocket.emit('join_session_terminal', { sessionId })
        await settle(strangerSocket)
        await settle(ownerSocket)

        const list = once<unknown>(ownerSocket, 'TERMINAL_SHELLS')
        await publisher.publish(
            `session_terminal_shells:${sessionId}`,
            JSON.stringify({
                shells: [
                    { id: 's1', name: 'Shell 1' },
                    { id: 's2', name: 'server' },
                    { id: 'x', name: 'bad' },
                ],
            })
        )
        expect(await list).toEqual({
            sessionId,
            shells: [
                { id: 's1', name: 'Shell 1' },
                { id: 's2', name: 'server' },
            ],
        })
        await settle(strangerSocket)
        expect(strangerLists).toEqual([])
        ownerSocket.emit('leave_session_terminal', { sessionId })
    })

    it('screen frames reach only the owner who opened the Computer tab (CV-B)', async () => {
        const attach = `session_screen_attach:${sessionId}`
        const detach = `session_screen_detach:${sessionId}`
        const strangerFrames: unknown[] = []
        strangerSocket.on('SCREEN_FRAME', (frame) => strangerFrames.push(frame))

        strangerSocket.emit('join_session_screen', { sessionId })
        await settle(strangerSocket)
        expect(on(attach)).toEqual([])

        // no running computer: idle at once
        const idle = once<{ status: string }>(ownerSocket, 'SCREEN_STATUS')
        ownerSocket.emit('join_session_screen', { sessionId })
        expect((await idle).status).toBe('idle')
        await waitFor(() => on(attach).length > 0)
        expect(JSON.parse(on(attach)[0]!)).toEqual({
            userId: owner.userId,
            socketId: ownerSocket.id,
        })

        const frame = once<{ data: string; width: number }>(ownerSocket, 'SCREEN_FRAME')
        await publisher.publish(
            `session_screen_frame:${sessionId}`,
            JSON.stringify({ data: 'jpegdata', width: 1024, height: 640, at: 1 })
        )
        expect(await frame).toEqual({
            sessionId,
            data: 'jpegdata',
            width: 1024,
            height: 640,
            at: 1,
        } as any)
        await settle(strangerSocket)
        expect(strangerFrames).toEqual([])

        strangerSocket.emit('leave_session_screen', { sessionId })
        ownerSocket.emit('leave_session_screen', { sessionId })
        await waitFor(() => on(detach).length > 0)
        expect(on(detach)).toHaveLength(1)
    })

    it('a signed-out sign-in or a deleted account cannot open a socket', async () => {
        const signedOut = await createSignedInUser({
            email: `socket-signed-out-${stamp}@example.com`,
        })
        const deleted = await createSignedInUser({ email: `socket-deleted-${stamp}@example.com` })

        try {
            const signedOutSocket = await open(signedOut.token)
            signedOutSocket.disconnect()

            await prisma.authSession.updateMany({
                where: { userId: signedOut.userId },
                data: { isRevoked: true, revokedAt: new Date() },
            })
            await prisma.user.update({
                where: { id: deleted.userId },
                data: { isDeleted: true, deletedAt: new Date() },
            })
            for (const user of [signedOut, deleted]) {
                const authSession = await prisma.authSession.findFirstOrThrow({
                    where: { userId: user.userId },
                })
                await sessionCache.invalidate(authSession.id)
            }

            await expect(open(signedOut.token)).rejects.toThrow('Authentication error')
            await expect(open(deleted.token)).rejects.toThrow('Authentication error')
        } finally {
            await cleanupTestUser({ id: signedOut.userId })
            await cleanupTestUser({ id: deleted.userId })
        }
    })
})
