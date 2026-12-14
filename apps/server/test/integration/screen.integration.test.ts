import { createServer } from 'http'

import { prisma } from '@december/database'
import { machinePausingKey, SCREEN_SIGNAL_CHANNEL, screenKeys } from '@december/shared'
import { getRedisClient, setAgentQueue } from '@december/shared/queue'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { Server as SocketIoServer } from 'socket.io'
import request from 'supertest'
import { WebSocket, WebSocketServer } from 'ws'

import app from '../../src/app'
import { redisClient as serverRedis } from '../../src/config/redis'
import { SOCKET_IO_UPGRADE_OPTIONS, screenProxy } from '../../src/modules/screen/screen.proxy'
import { screenService } from '../../src/modules/screen/screen.service'
import { cleanupTestUser, createSignedInUser, getRandomIP } from '../helpers'

import type { AddressInfo } from 'net'

// the Computer tab's real screen (CU1-B, CU3-B, CU5-B): start, ticket, control, websocket
describe('screen routes and websocket', () => {
    const stamp = Date.now()
    const sharedRedis = getRedisClient()
    const savedPublish = sharedRedis.publish
    const events: Array<{ channel: string; message: any }> = []
    const queued: Array<{ name: string; data: any }> = []

    let owner: { userId: string; token: string }
    let stranger: { userId: string; token: string }
    let httpServer: ReturnType<typeof createServer>
    let io: SocketIoServer
    let apiPort = 0
    let upstream: WebSocketServer
    let upstreamPort = 0
    // what the fake websockify got, per connection
    const upstreamReceived: Buffer[][] = []
    // the url each websockify connection asked for (the token is in it)
    const upstreamUrls: string[] = []

    const redis = () => serverRedis!

    const as = (token: string) => ({
        get: (path: string) =>
            request(app)
                .get(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
        post: (path: string) =>
            request(app)
                .post(`/api/v1${path}`)
                .set('x-forwarded-for', getRandomIP())
                .set('Authorization', `Bearer ${token}`),
    })

    const runningSession = (title: string, fields: Record<string, unknown> = {}) =>
        prisma.session.create({
            data: {
                userId: owner.userId,
                title,
                vmId: `vm-screen-${title}-${stamp}`,
                vmStatus: 'STOPPED',
                sandboxStatus: 'RUNNING',
                ...fields,
            },
        })

    /** the worker's part: the screen is live, with its password and host */
    const markLive = async (session: { id: string; vmId: string | null }) => {
        await redis().set(
            screenKeys.state(session.id),
            JSON.stringify({
                status: 'live',
                step: 'ready',
                sandboxId: session.vmId,
                host: `ws://127.0.0.1:${upstreamPort}`,
                at: Date.now(),
            })
        )
        await redis().set(screenKeys.vncPass(session.id), 'pw123456')
        await redis().set(screenKeys.wsToken(session.id), `token-${session.id}`)
    }

    const clearScreen = async (sessionId: string) => {
        await redis().del(
            screenKeys.state(sessionId),
            screenKeys.vncPass(sessionId),
            screenKeys.wsToken(sessionId),
            screenKeys.control(sessionId),
            screenKeys.controlSince(sessionId),
            screenKeys.userUsed(sessionId),
            screenKeys.timeZone(sessionId),
            `screen_start_request:${sessionId}`,
            `screen_verify_request:${sessionId}`,
            screenKeys.error(sessionId),
            machinePausingKey(sessionId)
        )
    }

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    const waitFor = async (check: () => boolean, ms = 3000) => {
        const deadline = Date.now() + ms
        while (Date.now() < deadline) {
            if (check()) return
            await sleep(20)
        }
        throw new Error('timed out')
    }

    /**
     * Opens the screen socket: resolves with the close code of a refused one (the proxy
     * upgrades, then closes with 44xx), or 0 for a socket that stays open (then closed).
     */
    const openScreen = (path: string, headers: Record<string, string> = {}) =>
        new Promise<{ status: number }>((resolve) => {
            const socket = new WebSocket(`ws://127.0.0.1:${apiPort}${path}`, ['binary'], {
                headers,
            })
            let opened = false
            const timer = setTimeout(() => {
                resolve({ status: opened ? 0 : -1 })
                socket.close()
            }, 400)
            socket.on('open', () => {
                opened = true
            })
            socket.on('close', (code: number) => {
                clearTimeout(timer)
                resolve({ status: code })
            })
            socket.on('error', () => undefined)
        })

    /** a real websocket to the screen (the ticket must be good: it is used once) */
    const connectScreen = (path: string) =>
        new Promise<WebSocket>((resolve, reject) => {
            const socket = new WebSocket(`ws://127.0.0.1:${apiPort}${path}`, ['binary'])
            socket.on('open', () => resolve(socket))
            socket.on('error', reject)
        })

    const ticketFor = async (sessionId: string) => {
        const res = await as(owner.token).post(`/session/${sessionId}/screen/ticket`)
        expect(res.status).toBe(200)
        return res.body.data as { ticket: string; password: string; wsPath: string }
    }

    beforeAll(async () => {
        sharedRedis.publish = (async (channel: string, message: string) => {
            events.push({ channel, message: JSON.parse(message) })
            return 1
        }) as any
        setAgentQueue({
            add: async (name: string, data: any) => {
                queued.push({ name, data })
                return { id: `job-${queued.length}` }
            },
        } as any)
        for (let i = 0; i < 50 && serverRedis?.status !== 'ready'; i++) await sleep(100)
        expect(serverRedis?.status).toBe('ready')

        owner = await createSignedInUser({ email: `screen-owner-${stamp}@example.com` })
        stranger = await createSignedInUser({ email: `screen-other-${stamp}@example.com` })

        // a fake websockify: says the RFB version, keeps what it gets
        upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise((resolve) => upstream.once('listening', resolve))
        upstreamPort = (upstream.address() as AddressInfo).port
        upstream.on('connection', (socket, req) => {
            upstreamUrls.push(req.url ?? '')
            const received: Buffer[] = []
            upstreamReceived.push(received)
            socket.on('message', (data) => received.push(Buffer.from(data as Buffer)))
            socket.send(Buffer.from('RFB 003.008\n', 'latin1'))
        })

        httpServer = createServer(app)
        // as in server.ts: socket.io shares the http server's upgrades with the screen
        io = new SocketIoServer(httpServer, { ...SOCKET_IO_UPGRADE_OPTIONS })
        screenProxy.attachScreenProxy(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()))
        apiPort = (httpServer.address() as AddressInfo).port
    })

    afterAll(async () => {
        await screenProxy.closeAllScreens()
        io.close()
        httpServer.closeAllConnections?.()
        httpServer.close()
        for (const client of upstream.clients) client.terminate()
        upstream.close()
        sharedRedis.publish = savedPublish
        setAgentQueue(null)
        const ids = [owner.userId, stranger.userId]
        const sessions = await prisma.session.findMany({
            where: { userId: { in: ids } },
            select: { id: true },
        })
        for (const session of sessions) await clearScreen(session.id)
        await prisma.session.deleteMany({ where: { userId: { in: ids } } })
        for (const id of ids) await cleanupTestUser({ id })
    })

    beforeEach(() => {
        events.length = 0
        queued.length = 0
    })

    const screenEvents = (sessionId: string) =>
        events
            .filter((event) => event.channel === `session_events:${sessionId}`)
            .map((event) => event.message)

    describe('POST /session/:id/screen/start', () => {
        it("answers 404 for another user's session and queues nothing", async () => {
            const session = await runningSession('start-stranger')
            const res = await as(stranger.token).post(`/session/${session.id}/screen/start`)
            expect(res.status).toBe(404)
            expect(queued).toEqual([])
        })

        it('answers 409 with the tab words when there is no machine or it is paused', async () => {
            const none = await runningSession('start-none', { vmId: null, sandboxStatus: null })
            const stopped = await runningSession('start-stopped', { sandboxStatus: 'STOPPED' })
            const paused = await runningSession('start-paused', { sandboxStatus: 'PAUSED' })

            for (const session of [none, stopped]) {
                const res = await as(owner.token).post(`/session/${session.id}/screen/start`)
                expect(res.status).toBe(409)
                expect(res.body.message).toBe(
                    'This session has no machine. Send a message to start one.'
                )
            }
            const res = await as(owner.token).post(`/session/${paused.id}/screen/start`)
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(queued).toEqual([])
        })

        it('queues one screen_start with the time zone, and keeps the zone', async () => {
            const session = await runningSession('start-ok')
            const res = await as(owner.token)
                .post(`/session/${session.id}/screen/start`)
                .send({ tz: 'Asia/Kolkata' })
            expect(res.status).toBe(200)
            expect(res.body.data).toEqual({ status: 'starting' })
            expect(queued).toEqual([
                {
                    name: 'sandbox_control',
                    data: {
                        taskType: 'sandbox_control',
                        action: 'screen_start',
                        sessionId: session.id,
                        userId: owner.userId,
                        sandboxId: session.vmId,
                        tz: 'Asia/Kolkata',
                    },
                },
            ])
            expect(await redis().get(screenKeys.timeZone(session.id))).toBe('Asia/Kolkata')

            // a second click while the first start is queued does not queue again
            const again = await as(owner.token).post(`/session/${session.id}/screen/start`)
            expect(again.body.data).toEqual({ status: 'starting' })
            expect(queued.length).toBe(1)
        })

        it('refuses a time zone that is not one', async () => {
            const session = await runningSession('start-tz')
            const res = await as(owner.token)
                .post(`/session/${session.id}/screen/start`)
                .send({ tz: "Europe/Berlin'; reboot" })
            expect(res.status).toBe(400)
            expect(queued).toEqual([])
        })

        it('answers live for a live screen of the same sandbox', async () => {
            const session = await runningSession('start-live')
            await markLive(session)
            const res = await as(owner.token).post(`/session/${session.id}/screen/start`)
            expect(res.body.data).toEqual({ status: 'live' })
            expect(queued).toEqual([])
        })

        it('queues a new start when a starting state is left over from a dead worker (Q5)', async () => {
            const session = await runningSession('start-left-over')
            const state = (at: number) =>
                JSON.stringify({ status: 'starting', sandboxId: session.vmId, at })
            // a start that runs now: nothing more is queued
            await redis().set(screenKeys.state(session.id), state(Date.now() - 30_000))
            let res = await as(owner.token).post(`/session/${session.id}/screen/start`)
            expect(res.body.data).toEqual({ status: 'starting' })
            expect(queued).toEqual([])
            // no step for 3 min: the start died, the tab reads off and Start queues again
            await redis().set(screenKeys.state(session.id), state(Date.now() - 3 * 60_000))
            const status = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(status.body.data.status).toBe('off')
            res = await as(owner.token).post(`/session/${session.id}/screen/start`)
            expect(res.body.data).toEqual({ status: 'starting' })
            expect(queued.length).toBe(1)
            expect(queued[0]!.data.action).toBe('screen_start')
        })

        it('E #1: answers 409 pausing while the worker pauses the computer, and queues nothing', async () => {
            // the other user's own session: the owner's starts are near the 10 a minute cap
            const session = await runningSession('start-pausing', { userId: stranger.userId })
            await redis().set(machinePausingKey(session.id), '1', 'EX', 120)
            const res = await as(stranger.token).post(`/session/${session.id}/screen/start`)
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('The computer is paused. Resume it to see this.')
            expect(res.body.code).toBe('pausing')
            expect(queued).toEqual([])
            // the ticket too: no socket to a sandbox that is going away
            await markLive(session)
            const ticket = await as(stranger.token).post(`/session/${session.id}/screen/ticket`)
            expect(ticket.status).toBe(409)
            expect(ticket.body.code).toBe('pausing')

            await redis().del(machinePausingKey(session.id))
            const after = await as(stranger.token).post(`/session/${session.id}/screen/ticket`)
            expect(after.status).toBe(200)
            await redis().del(screenKeys.ticket(after.body.data.ticket))
        })

        it('starts again when the saved screen is of an older sandbox', async () => {
            const session = await runningSession('start-stale')
            await markLive({ id: session.id, vmId: 'an-older-sandbox' })
            const res = await as(owner.token).post(`/session/${session.id}/screen/start`)
            expect(res.body.data).toEqual({ status: 'starting' })
            expect(queued.length).toBe(1)
        })
    })

    describe('GET /session/:id/screen', () => {
        // SZ1-C: no size saved yet is the start size, the tab's to change
        const START_SIZE = { width: 1024, height: 768, source: 'tab' }

        it('says off, then live with who holds it', async () => {
            const session = await runningSession('status')
            let res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({ status: 'off', mode: 'agent', size: START_SIZE })

            await markLive(session)
            await redis().set(screenKeys.control(session.id), 'user')
            res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({
                status: 'live',
                step: 'ready',
                mode: 'user',
                size: START_SIZE,
            })

            const other = await as(stranger.token).get(`/session/${session.id}/screen`)
            expect(other.status).toBe(404)
        })

        it('says why the last start of this sandbox failed, for 10 min', async () => {
            const session = await runningSession('status-error')
            await redis().set(
                screenKeys.error(session.id),
                JSON.stringify({
                    kind: 'no_screen',
                    error: 'This computer has no screen. Start a new session to get one.',
                    sandboxId: session.vmId,
                    at: Date.now(),
                }),
                'EX',
                600
            )
            let res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({
                status: 'off',
                mode: 'agent',
                error: 'This computer has no screen. Start a new session to get one.',
                errorKind: 'no_screen',
                size: START_SIZE,
            })

            // an error of an older sandbox is not this computer's
            await redis().set(
                screenKeys.error(session.id),
                JSON.stringify({ kind: 'failed', error: 'x', sandboxId: 'older', at: 1 })
            )
            res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({ status: 'off', mode: 'agent', size: START_SIZE })
        })

        it('E #2: a start error from before the last wake is old: plain off, so the tab starts it', async () => {
            const wokeAt = new Date()
            const session = await runningSession('status-error-wake', { sandboxStartedAt: wokeAt })
            const saveError = (at: number) =>
                redis().set(
                    screenKeys.error(session.id),
                    JSON.stringify({
                        kind: 'failed',
                        error: 'The screen did not start.',
                        sandboxId: session.vmId,
                        at,
                    })
                )
            await saveError(wokeAt.getTime() - 60_000)
            let res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({ status: 'off', mode: 'agent', size: START_SIZE })

            // one of this wake still counts
            await saveError(wokeAt.getTime() + 1_000)
            res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data.error).toBe('The screen did not start.')
        })

        it('E #3: off with reason pause while the worker pauses the computer', async () => {
            const session = await runningSession('status-pausing')
            await markLive(session)
            await redis().set(machinePausingKey(session.id), '1', 'EX', 120)
            const res = await as(owner.token).get(`/session/${session.id}/screen`)
            expect(res.body.data).toEqual({
                status: 'off',
                mode: 'agent',
                reason: 'pause',
                size: START_SIZE,
            })
        })
    })

    describe('POST /session/:id/screen/ticket', () => {
        it('answers 409 while the screen is off and 404 to a stranger', async () => {
            const session = await runningSession('ticket-off')
            const res = await as(owner.token).post(`/session/${session.id}/screen/ticket`)
            expect(res.status).toBe(409)
            expect(res.body.message).toBe('The screen is not on. Start it first.')

            await markLive(session)
            const other = await as(stranger.token).post(`/session/${session.id}/screen/ticket`)
            expect(other.status).toBe(404)
        })

        it('gives a 60 s ticket, the password and the ws path', async () => {
            const session = await runningSession('ticket-ok')
            await markLive(session)
            const res = await as(owner.token).post(`/session/${session.id}/screen/ticket`)
            expect(res.status).toBe(200)
            expect(res.headers['cache-control']).toBe('no-store')
            const { ticket, password, wsPath } = res.body.data
            expect(password).toBe('pw123456')
            expect(ticket.length).toBeGreaterThanOrEqual(40)
            expect(wsPath).toBe(`/api/v1/session/${session.id}/screen/ws?ticket=${ticket}`)
            // the websockify token and the sandbox's address never reach the browser
            const body = JSON.stringify(res.body)
            expect(body).not.toContain(`token-${session.id}`)
            expect(body).not.toContain('127.0.0.1')
            expect(Object.keys(res.body.data).sort()).toEqual(['password', 'ticket', 'wsPath'])
            const ttl = await redis().ttl(screenKeys.ticket(ticket))
            expect(ttl).toBeGreaterThan(0)
            expect(ttl).toBeLessThanOrEqual(60)
            await redis().del(screenKeys.ticket(ticket))
        })
    })

    describe('the ticket limit (RN9)', () => {
        it('counts per session: one busy session does not lock the others out', async () => {
            const busy = await runningSession('ticket-limit-busy')
            const quiet = await runningSession('ticket-limit-quiet')
            await markLive(busy)
            await markLive(quiet)
            for (let i = 0; i < 30; i++) {
                const res = await as(owner.token).post(`/session/${busy.id}/screen/ticket`)
                expect(res.status).toBe(200)
            }
            const over = await as(owner.token).post(`/session/${busy.id}/screen/ticket`)
            expect(over.status).toBe(429)
            const other = await as(owner.token).post(`/session/${quiet.id}/screen/ticket`)
            expect(other.status).toBe(200)
        })
    })

    describe('POST /session/:id/screen/control', () => {
        it('needs a live screen to take it, and only the owner', async () => {
            const session = await runningSession('control-off')
            const off = await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'user' })
            expect(off.status).toBe(409)

            await markLive(session)
            const other = await as(stranger.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'user' })
            expect(other.status).toBe(404)
            const bad = await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'both' })
            expect(bad.status).toBe(400)
            expect(await redis().get(screenKeys.control(session.id))).toBeNull()
        })

        it('take over, then give back adds the chat row once and marks the agent', async () => {
            const session = await runningSession('control-flow')
            await markLive(session)

            const take = await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'user' })
            expect(take.body.data).toEqual({ mode: 'user' })
            expect(await redis().get(screenKeys.control(session.id))).toBe('user')
            const ttl = await redis().ttl(screenKeys.control(session.id))
            expect(ttl).toBeGreaterThan(29 * 60)
            // every screen event names its session (Q1)
            expect(screenEvents(session.id)).toEqual([
                { sessionId: session.id, type: 'ScreenControl', mode: 'user' },
            ])

            // the user held it for 3 minutes
            await redis().set(screenKeys.controlSince(session.id), String(Date.now() - 3 * 60_000))
            events.length = 0
            const give = await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'agent' })
            expect(give.body.data).toEqual({ mode: 'agent' })
            expect(await redis().get(screenKeys.control(session.id))).toBeNull()
            expect(await redis().get(screenKeys.userUsed(session.id))).toBe('1')

            const rows = await prisma.message.findMany({ where: { sessionId: session.id } })
            expect(rows.length).toBe(1)
            expect(rows[0]!.role).toBe('SYSTEM')
            expect(rows[0]!.blocks).toEqual([
                {
                    type: 'notice',
                    kind: 'screen_control',
                    text: 'You used the computer · 3 min',
                    minutes: 3,
                },
            ])
            expect(rows[0]!.content).toContain('took over the computer for 3 min')
            const chatNotice = screenEvents(session.id).find((item) => item.type === 'ChatNotice')
            expect(chatNotice.message.id).toBe(rows[0]!.id)
            expect(chatNotice.message.role).toBe('SYSTEM')
            const event = screenEvents(session.id).find((item) => item.type === 'ScreenControl')
            expect(event.type).toBe('ScreenControl')
            expect(event.mode).toBe('agent')
            expect(event.notice.id).toBe(rows[0]!.id)
            expect(event.notice.blocks[0].text).toBe('You used the computer · 3 min')

            // a second give back writes nothing more
            await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'agent' })
            expect(await prisma.message.count({ where: { sessionId: session.id } })).toBe(1)
        })

        it('a take over that ran out (no Give back) still gets its row, once', async () => {
            const session = await runningSession('control-ran-out')
            const held = await runningSession('control-still-held')
            // took it 40 min ago; the 30 min control ran out (no key left)
            await redis().set(screenKeys.controlSince(session.id), String(Date.now() - 40 * 60_000))
            await redis().set(screenKeys.controlSince(held.id), String(Date.now() - 40 * 60_000))
            await redis().set(screenKeys.control(held.id), 'user')

            await screenService.sweepExpiredControls()

            const rows = await prisma.message.findMany({ where: { sessionId: session.id } })
            expect(rows.length).toBe(1)
            // used until its last input, 30 min before the control ran out
            expect((rows[0]!.blocks as any)[0].text).toBe('You used the computer · 10 min')
            expect(await redis().get(screenKeys.userUsed(session.id))).toBe('1')
            const types = screenEvents(session.id).map((event) => event.type)
            expect(types).toEqual(['ChatNotice', 'ScreenControl'])

            // still held: nothing; a second sweep: nothing more
            expect(await prisma.message.count({ where: { sessionId: held.id } })).toBe(0)
            expect(await redis().get(screenKeys.control(held.id))).toBe('user')
            await screenService.sweepExpiredControls()
            expect(await prisma.message.count({ where: { sessionId: session.id } })).toBe(1)
            await redis().del(screenKeys.control(held.id), screenKeys.controlSince(held.id))
        })

        it('a take over ended by a pause gets the minutes until the pause (Q11)', async () => {
            const session = await runningSession('control-paused-under')
            // took it 40 min ago, the screen stopped (pause) 5 min after that
            const since = Date.now() - 40 * 60_000
            await redis().set(screenKeys.controlSince(session.id), String(since))
            await redis().set(screenKeys.controlEnded(session.id), String(since + 5 * 60_000))

            await screenService.sweepExpiredControls()

            const row = await prisma.message.findFirst({ where: { sessionId: session.id } })
            expect((row!.blocks as any)[0].text).toBe('You used the computer · 5 min')
            expect(await redis().get(screenKeys.controlEnded(session.id))).toBeNull()
        })

        it('a Give back forgets an end saved by a pause (Q11)', async () => {
            const session = await runningSession('control-ended-give-back')
            await markLive(session)
            await redis().set(screenKeys.controlSince(session.id), String(Date.now() - 60_000))
            await redis().set(screenKeys.controlEnded(session.id), String(Date.now()))
            await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'agent' })
            expect(await redis().get(screenKeys.controlEnded(session.id))).toBeNull()
        })

        it('gives back even when the computer paused meanwhile', async () => {
            const session = await runningSession('control-paused', { sandboxStatus: 'PAUSED' })
            await redis().set(screenKeys.controlSince(session.id), String(Date.now() - 1000))
            const res = await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'agent' })
            expect(res.status).toBe(200)
            const row = await prisma.message.findFirst({ where: { sessionId: session.id } })
            expect((row!.blocks as any)[0].text).toBe('You used the computer · 1 min')
        })
    })

    describe('GET /api/v1/session/:id/screen/ws', () => {
        // the client side of an RFB 3.8 start: version, VNC auth, its answer, ClientInit
        const HANDSHAKE = Buffer.concat([
            Buffer.from('RFB 003.008\n', 'latin1'),
            Buffer.from([2]),
            Buffer.alloc(16, 7),
            Buffer.from([1]),
        ])
        const UPDATE_REQUEST = Buffer.from([3, 1, 0, 0, 0, 0, 4, 0, 3, 0])
        const KEY_EVENT = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x61])
        const POINTER_EVENT = Buffer.from([5, 1, 0, 10, 0, 20])

        const received = (index: number) => Buffer.concat(upstreamReceived[index] ?? [])

        it('refuses a missing, wrong or used ticket, and a ticket of another session', async () => {
            const session = await runningSession('ws-tickets')
            const other = await runningSession('ws-tickets-other')
            await markLive(session)
            await markLive(other)

            expect((await openScreen(`/api/v1/session/${session.id}/screen/ws`)).status).toBe(4401)
            expect(
                (await openScreen(`/api/v1/session/${session.id}/screen/ws?ticket=nope`)).status
            ).toBe(4401)

            const { ticket } = await ticketFor(other.id)
            expect(
                (await openScreen(`/api/v1/session/${session.id}/screen/ws?ticket=${ticket}`))
                    .status
            ).toBe(4401)
            // that try used it up
            expect(
                (await openScreen(`/api/v1/session/${other.id}/screen/ws?ticket=${ticket}`)).status
            ).toBe(4401)

            const fresh = await ticketFor(session.id)
            expect((await openScreen(fresh.wsPath)).status).toBe(0)
            expect((await openScreen(fresh.wsPath)).status).toBe(4401)
        })

        it('refuses an expired ticket and a page of another site', async () => {
            const session = await runningSession('ws-expired')
            await markLive(session)
            const { ticket, wsPath } = await ticketFor(session.id)
            await redis().pexpire(screenKeys.ticket(ticket), 1)
            await sleep(30)
            expect((await openScreen(wsPath)).status).toBe(4401)

            const second = await ticketFor(session.id)
            const foreign = await openScreen(second.wsPath, { Origin: 'https://evil.example' })
            expect(foreign.status).toBe(4403)
        })

        it('refuses when the sandbox paused after the ticket', async () => {
            const session = await runningSession('ws-paused')
            await markLive(session)
            const { ticket, wsPath } = await ticketFor(session.id)
            await prisma.session.update({
                where: { id: session.id },
                data: { sandboxStatus: 'PAUSED' },
            })
            expect((await openScreen(wsPath)).status).toBe(4409)
            // RN9: the refused try did not use the ticket up
            expect(await redis().exists(screenKeys.ticket(ticket))).toBe(1)
            await prisma.session.update({
                where: { id: session.id },
                data: { sandboxStatus: 'RUNNING' },
            })
            expect((await openScreen(wsPath)).status).toBe(0)
            expect(await redis().exists(screenKeys.ticket(ticket))).toBe(0)
            expect((await openScreen(wsPath)).status).toBe(4401)
        })

        it('RN9: a screen that is not live yet keeps the ticket for the next try', async () => {
            const session = await runningSession('ws-not-live-yet')
            await markLive(session)
            const { ticket, wsPath } = await ticketFor(session.id)
            await redis().del(screenKeys.state(session.id))
            expect((await openScreen(wsPath)).status).toBe(4409)
            expect(await redis().exists(screenKeys.ticket(ticket))).toBe(1)
            await markLive(session)
            expect((await openScreen(wsPath)).status).toBe(0)
        })

        it('RN9: two sockets with one ticket, one opens', async () => {
            const session = await runningSession('ws-two-takers')
            await markLive(session)
            for (let round = 0; round < 3; round++) {
                const { wsPath } = await ticketFor(session.id)
                const results = await Promise.all([openScreen(wsPath), openScreen(wsPath)])
                expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([
                    0, 4401,
                ])
            }
        })

        it('pipes both ways, and drops keys and clicks until the user takes the screen', async () => {
            const session = await runningSession('ws-pipe')
            await markLive(session)
            const index = upstreamReceived.length
            const { wsPath } = await ticketFor(session.id)
            const socket = await connectScreen(wsPath)

            const fromScreen: Buffer[] = []
            socket.on('message', (data) => fromScreen.push(Buffer.from(data as Buffer)))
            await waitFor(() => fromScreen.length > 0)
            // the proxy opens websockify with its secret token
            expect(upstreamUrls[index]).toBe(`/?token=token-${session.id}`)
            expect(Buffer.concat(fromScreen).toString('latin1')).toBe('RFB 003.008\n')

            // the agent holds the screen: the update request passes, the key and click do not
            socket.send(Buffer.concat([HANDSHAKE, UPDATE_REQUEST, KEY_EVENT, POINTER_EVENT]))
            await waitFor(() => received(index).length >= HANDSHAKE.length + UPDATE_REQUEST.length)
            await sleep(100)
            expect(received(index)).toEqual(Buffer.concat([HANDSHAKE, UPDATE_REQUEST]))

            // take over: the same socket now passes keys and clicks
            await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'user' })
            await sleep(150)
            // a message split over two frames is read whole
            socket.send(KEY_EVENT.subarray(0, 3))
            socket.send(Buffer.concat([KEY_EVENT.subarray(3), POINTER_EVENT]))
            await waitFor(
                () =>
                    received(index).length ===
                    HANDSHAKE.length +
                        UPDATE_REQUEST.length +
                        KEY_EVENT.length +
                        POINTER_EVENT.length
            )
            expect(received(index)).toEqual(
                Buffer.concat([HANDSHAKE, UPDATE_REQUEST, KEY_EVENT, POINTER_EVENT])
            )

            // give back: dropped again
            await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'agent' })
            await sleep(150)
            const before = received(index).length
            socket.send(Buffer.concat([KEY_EVENT, UPDATE_REQUEST]))
            await waitFor(() => received(index).length > before)
            await sleep(100)
            expect(received(index).subarray(before)).toEqual(UPDATE_REQUEST)
            socket.close()
        })

        it('keeps the sandbox of a watched screen awake (IM1-B)', async () => {
            const session = await runningSession('ws-watch', {
                vmLastActivityAt: new Date(Date.now() - 20 * 60_000),
            })
            await markLive(session)
            const { wsPath } = await ticketFor(session.id)
            const socket = await connectScreen(wsPath)
            await waitFor(() => screenProxy.openScreenCount(session.id) === 1)
            // the 2 s check touches the activity of a watched screen, with no input
            const deadline = Date.now() + 5000
            let touched = false
            while (Date.now() < deadline && !touched) {
                const row = await prisma.session.findUnique({
                    where: { id: session.id },
                    select: { vmLastActivityAt: true },
                })
                touched = (row?.vmLastActivityAt?.getTime() ?? 0) > Date.now() - 60_000
                if (!touched) await sleep(200)
            }
            expect(touched).toBe(true)
            socket.close()
        })

        it('an open screen notices a take over that ran out and writes the row', async () => {
            const session = await runningSession('ws-ran-out')
            await markLive(session)
            await as(owner.token)
                .post(`/session/${session.id}/screen/control`)
                .send({ mode: 'user' })
            const { wsPath } = await ticketFor(session.id)
            const socket = await connectScreen(wsPath)
            await waitFor(() => screenProxy.openScreenCount(session.id) === 1)
            // the control key runs out (no signal is sent for an expiry)
            await redis().set(screenKeys.controlSince(session.id), String(Date.now() - 31 * 60_000))
            await redis().del(screenKeys.control(session.id))
            await waitFor(() => screenEvents(session.id).some((e) => e.type === 'ChatNotice'), 5000)
            const row = await prisma.message.findFirst({ where: { sessionId: session.id } })
            expect((row!.blocks as any)[0].text).toBe('You used the computer · 1 min')
            socket.close()
        })

        it('closes the socket when the screen stops, and on a stream it cannot read', async () => {
            const session = await runningSession('ws-close')
            await markLive(session)
            const { wsPath } = await ticketFor(session.id)
            const socket = await connectScreen(wsPath)
            const closed = new Promise<number>((resolve) => socket.on('close', resolve))
            await waitFor(() => screenProxy.openScreenCount(session.id) === 1)
            // the worker forgets the screen on a pause and tells every proxy
            await redis().del(screenKeys.state(session.id))
            await redis().publish(
                SCREEN_SIGNAL_CHANNEL,
                JSON.stringify({ sessionId: session.id, closed: true })
            )
            expect(await closed).toBe(4001)
            await waitFor(() => screenProxy.openScreenCount(session.id) === 0)

            await markLive(session)
            const second = await ticketFor(session.id)
            const bad = await connectScreen(second.wsPath)
            const badClosed = new Promise<number>((resolve) => bad.on('close', resolve))
            bad.send(Buffer.from('SSH-2.0-not-vnc\n', 'latin1'))
            expect(await badClosed).toBe(4003)
        })

        it("stays open past socket.io's 1 s limit for upgrades it does not own", async () => {
            const session = await runningSession('ws-steady')
            await markLive(session)
            const { wsPath } = await ticketFor(session.id)
            const socket = await connectScreen(wsPath)
            const fromScreen: Buffer[] = []
            socket.on('message', (data) => fromScreen.push(Buffer.from(data as Buffer)))
            let closedWith: number | null = null
            socket.on('close', (code: number) => {
                closedWith = code
            })
            // engine.io ended every other upgrade after 1000 ms (under Bun: 1006 at 1 s)
            await sleep(1600)
            expect(closedWith).toBeNull()
            expect(socket.readyState).toBe(WebSocket.OPEN)
            expect(Buffer.concat(fromScreen).toString('latin1')).toBe('RFB 003.008\n')
            socket.close()
        })

        it('closes an upgrade that neither socket.io nor the screen owns', async () => {
            const result = await new Promise<string>((resolve) => {
                const socket = new WebSocket(`ws://127.0.0.1:${apiPort}/api/v1/nothing-here`)
                const timer = setTimeout(() => resolve('hung'), 1500)
                socket.on('open', () => resolve('open'))
                socket.on('error', () => {
                    clearTimeout(timer)
                    resolve('closed')
                })
                socket.on('close', () => {
                    clearTimeout(timer)
                    resolve('closed')
                })
            })
            expect(result).toBe('closed')
        })

        it('asks the worker to check the screen when websockify cannot be reached, once', async () => {
            const session = await runningSession('ws-verify')
            await markLive(session)
            // the screen's websockify died: nothing listens on its port
            const dead = new WebSocketServer({ port: 0, host: '127.0.0.1' })
            await new Promise((resolve) => dead.once('listening', resolve))
            const deadPort = (dead.address() as AddressInfo).port
            await new Promise((resolve) => dead.close(resolve))
            const state = JSON.parse((await redis().get(screenKeys.state(session.id)))!)
            await redis().set(
                screenKeys.state(session.id),
                JSON.stringify({ ...state, host: `ws://127.0.0.1:${deadPort}` })
            )

            const first = await ticketFor(session.id)
            const socket = await connectScreen(first.wsPath)
            const code = await new Promise<number>((resolve) => socket.on('close', resolve))
            expect(code).toBe(4002)
            await waitFor(() => queued.some((job) => job.data?.sessionId === session.id))
            const checks = () =>
                queued.filter(
                    (job) =>
                        job.data?.sessionId === session.id && job.data?.action === 'screen_start'
                )
            expect(checks()).toHaveLength(1)
            expect(checks()[0]!.data).toMatchObject({
                taskType: 'sandbox_control',
                action: 'screen_start',
                userId: owner.userId,
                sandboxId: session.vmId,
                verify: true,
            })

            // a second lost stream soon after does not queue another check
            const second = await ticketFor(session.id)
            const again = await connectScreen(second.wsPath)
            expect(await new Promise<number>((resolve) => again.on('close', resolve))).toBe(4002)
            await sleep(100)
            expect(checks()).toHaveLength(1)
        })
    })
})
