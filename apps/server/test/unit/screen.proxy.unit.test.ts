import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { connect, createServer as createTcpServer } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { WebSocket, WebSocketServer } from 'ws'

import { SCREEN_CLOSE, screenProxy } from '../../src/modules/screen/screen.proxy'
import { screenRepository } from '../../src/modules/screen/screen.repository'
import { screenService } from '../../src/modules/screen/screen.service'
import {
    SCREEN_MAX_MISSED_PONGS,
    createPongWatch,
    toTicketLimitKey,
} from '../../src/modules/screen/screen.utils'

import type { ScreenCloseRecord, ScreenTicket } from '../../src/modules/screen/screen.types'
import type { AddressInfo, Socket } from 'node:net'

describe('createPongWatch (RN8)', () => {
    it('two pings in a row with no answer and the link is dead', () => {
        expect(SCREEN_MAX_MISSED_PONGS).toBe(2)
        const watch = createPongWatch()
        expect(watch.beat()).toBe(true)
        expect(watch.beat()).toBe(true)
        expect(watch.beat()).toBe(false)
        expect(watch.beat()).toBe(false)
    })

    it('an answer clears the count', () => {
        const watch = createPongWatch()
        for (let i = 0; i < 10; i++) {
            expect(watch.beat()).toBe(true)
            watch.heard()
        }
        // one missed answer is not yet a dead link
        expect(watch.beat()).toBe(true)
        expect(watch.beat()).toBe(true)
        watch.heard()
        expect(watch.beat()).toBe(true)
    })
})

describe('toTicketLimitKey (RN9)', () => {
    it('counts per user and session', () => {
        const a = toTicketLimitKey({ userId: 'u1', sessionId: 's1' })
        expect(a).toBe('user:u1:session:s1')
        expect(toTicketLimitKey({ userId: 'u1', sessionId: 's2' })).not.toBe(a)
        expect(toTicketLimitKey({ userId: 'u2', sessionId: 's1' })).not.toBe(a)
    })

    it('falls back to the user (null) with no user or no usable session id', () => {
        expect(toTicketLimitKey({ sessionId: 's1' })).toBeNull()
        expect(toTicketLimitKey({ userId: 'u1' })).toBeNull()
        expect(toTicketLimitKey({ userId: 'u1', sessionId: '' })).toBeNull()
        expect(toTicketLimitKey({ userId: 'u1', sessionId: ['s1'] })).toBeNull()
        expect(toTicketLimitKey({ userId: 'u1', sessionId: 'x'.repeat(65) })).toBeNull()
    })
})

/**
 * The proxy itself, with the repository in memory (no database, no Redis): a real http
 * server, a fake websockify, and browser sockets.
 */
describe('screen proxy', () => {
    const USER = 'user-proxy-unit'
    const tickets = new Map<string, ScreenTicket>()
    const sessions = new Map<string, { vmId: string; sandboxStatus: string }>()
    const states = new Map<string, Record<string, unknown>>()
    const closes: ScreenCloseRecord[] = []
    const savedRepository = { ...screenRepository }
    const savedService = { ...screenService }
    const savedLog = console.log

    let httpServer: ReturnType<typeof createServer>
    let apiPort = 0
    let upstream: WebSocketServer
    let upstreamPort = 0
    /** a websockify that opens the socket and then answers nothing, not even a ping */
    let silent: ReturnType<typeof createTcpServer>
    let silentPort = 0
    const silentSockets: Socket[] = []
    let counter = 0

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = async (check: () => boolean, ms = 3000) => {
        const deadline = Date.now() + ms
        while (Date.now() < deadline) {
            if (check()) return
            await sleep(10)
        }
        throw new Error('timed out')
    }

    /** a session with a live screen and one ticket for it */
    const liveSession = (options: { silentUpstream?: boolean } = {}) => {
        counter += 1
        const sessionId = `proxy-unit-${counter}`
        const sandboxId = `vm-${sessionId}`
        const ticket = `ticket-${sessionId}`
        sessions.set(sessionId, { vmId: sandboxId, sandboxStatus: 'RUNNING' })
        states.set(sessionId, {
            status: 'live',
            step: 'ready',
            sandboxId,
            host: `ws://127.0.0.1:${options.silentUpstream ? silentPort : upstreamPort}`,
            at: Date.now(),
        })
        tickets.set(ticket, { sessionId, userId: USER, sandboxId })
        return { sessionId, sandboxId, ticket, path: wsPath(sessionId, ticket) }
    }
    const wsPath = (sessionId: string, ticket: string) =>
        `/api/v1/session/${sessionId}/screen/ws?ticket=${ticket}`

    /** the close code of a refused socket, or 0 for one that stays open (then closed) */
    const openScreen = (path: string) =>
        new Promise<number>((resolve) => {
            const socket = new WebSocket(`ws://127.0.0.1:${apiPort}${path}`, ['binary'])
            let opened = false
            const timer = setTimeout(() => {
                resolve(opened ? 0 : -1)
                socket.close()
            }, 300)
            socket.on('open', () => {
                opened = true
            })
            socket.on('close', (code: number) => {
                clearTimeout(timer)
                resolve(code)
            })
            socket.on('error', () => undefined)
        })

    const connectScreen = (path: string) =>
        new Promise<WebSocket>((resolve, reject) => {
            const socket = new WebSocket(`ws://127.0.0.1:${apiPort}${path}`, ['binary'])
            socket.on('open', () => resolve(socket))
            socket.on('error', reject)
        })

    /**
     * A browser socket written by hand: it opens the websocket and then answers nothing (no
     * pong, no close). It keeps the close frame exactly as the server sent it (a websocket
     * client of Bun reports 1001 as 1000).
     */
    const rawScreen = (path: string) =>
        new Promise<{
            socket: Socket
            close: () => { code: number; reason: string } | null
            ended: () => boolean
        }>((resolve, reject) => {
            const socket = connect(apiPort, '127.0.0.1')
            let buffer = Buffer.alloc(0)
            let upgraded = false
            let closeFrame: { code: number; reason: string } | null = null
            let ended = false
            const readFrames = () => {
                while (buffer.length >= 2) {
                    const opcode = buffer[0]! & 0x0f
                    let length = buffer[1]! & 0x7f
                    let offset = 2
                    if (length === 126) {
                        if (buffer.length < 4) return
                        length = buffer.readUInt16BE(2)
                        offset = 4
                    }
                    if (buffer.length < offset + length) return
                    const payload = buffer.subarray(offset, offset + length)
                    if (opcode === 8 && payload.length >= 2) {
                        closeFrame = {
                            code: payload.readUInt16BE(0),
                            reason: payload.subarray(2).toString('utf8'),
                        }
                    }
                    buffer = buffer.subarray(offset + length)
                }
            }
            socket.on('connect', () => {
                socket.write(
                    [
                        `GET ${path} HTTP/1.1`,
                        `Host: 127.0.0.1:${apiPort}`,
                        'Upgrade: websocket',
                        'Connection: Upgrade',
                        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
                        'Sec-WebSocket-Version: 13',
                        'Sec-WebSocket-Protocol: binary',
                        '',
                        '',
                    ].join('\r\n')
                )
            })
            socket.on('data', (chunk: Buffer) => {
                buffer = Buffer.concat([buffer, chunk])
                if (!upgraded) {
                    const end = buffer.indexOf('\r\n\r\n')
                    if (end === -1) return
                    const head = buffer.subarray(0, end).toString('latin1')
                    if (!head.startsWith('HTTP/1.1 101')) return reject(new Error(head))
                    upgraded = true
                    buffer = buffer.subarray(end + 4)
                    resolve({ socket, close: () => closeFrame, ended: () => ended })
                }
                readFrames()
            })
            socket.on('close', () => {
                ended = true
            })
            socket.on('error', reject)
        })

    const closesOf = (sessionId: string) => closes.filter((item) => item.sessionId === sessionId)

    beforeAll(async () => {
        const repository = screenRepository as any
        repository.peekTicket = async (ticket: string) => tickets.get(ticket) ?? null
        // one step, as GETDEL is
        repository.takeTicket = async (ticket: string) => {
            const value = tickets.get(ticket) ?? null
            tickets.delete(ticket)
            return value
        }
        repository.findScreenSession = async (sessionId: string, userId: string) => {
            // the database takes a moment: two sockets with one ticket both pass the checks
            await sleep(15)
            const session = sessions.get(sessionId)
            return session && userId === USER ? { id: sessionId, ...session } : null
        }
        repository.readStateAndControl = async (sessionId: string) => ({
            state: states.get(sessionId) ?? null,
            mode: 'agent',
        })
        repository.readControl = async () => 'agent'
        repository.readWsToken = async () => 'unit-token'
        repository.touchSandboxActivity = async () => undefined
        repository.refreshControl = async () => undefined
        repository.duplicateSubscriber = () => null
        const service = screenService as any
        service.verifyScreen = async () => undefined
        service.sweepExpiredControls = async () => undefined
        service.expireControl = async () => undefined

        console.log = (...args: unknown[]) => {
            const line = typeof args[0] === 'string' ? args[0] : ''
            const mark = '[screen] stream closed '
            if (line.startsWith(mark)) closes.push(JSON.parse(line.slice(mark.length)))
            else savedLog(...args)
        }

        upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' })
        await new Promise((resolve) => upstream.once('listening', resolve))
        upstreamPort = (upstream.address() as AddressInfo).port
        upstream.on('connection', (socket) => {
            socket.send(Buffer.from('RFB 003.008\n', 'latin1'))
        })

        silent = createTcpServer((socket) => {
            silentSockets.push(socket)
            let head = ''
            socket.on('error', () => undefined)
            socket.on('data', (chunk: Buffer) => {
                if (head.includes('\r\n\r\n')) return
                head += chunk.toString('latin1')
                if (!head.includes('\r\n\r\n')) return
                const key = /sec-websocket-key: *(\S+)/i.exec(head)?.[1] ?? ''
                const accept = createHash('sha1')
                    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
                    .digest('base64')
                socket.write(
                    [
                        'HTTP/1.1 101 Switching Protocols',
                        'Upgrade: websocket',
                        'Connection: Upgrade',
                        `Sec-WebSocket-Accept: ${accept}`,
                        'Sec-WebSocket-Protocol: binary',
                        '',
                        '',
                    ].join('\r\n')
                )
            })
        })
        await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', () => resolve()))
        silentPort = (silent.address() as AddressInfo).port

        httpServer = createServer()
        screenProxy.attachScreenProxy(httpServer)
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()))
        apiPort = (httpServer.address() as AddressInfo).port
    })

    afterAll(async () => {
        screenProxy.setTimingForTesting(null)
        await screenProxy.closeAllScreens()
        httpServer.closeAllConnections?.()
        httpServer.close()
        for (const client of upstream.clients) client.terminate()
        upstream.close()
        for (const socket of silentSockets) socket.destroy()
        silent.close()
        Object.assign(screenRepository, savedRepository)
        Object.assign(screenService, savedService)
        console.log = savedLog
    })

    beforeEach(() => {
        screenProxy.setTimingForTesting(null)
    })

    describe('the ticket is taken last (RN9)', () => {
        it('a try that a later check refuses does not use the ticket up', async () => {
            const { sessionId, ticket, path } = liveSession()

            // the sandbox is paused: refused, and the ticket stays
            sessions.get(sessionId)!.sandboxStatus = 'PAUSED'
            expect(await openScreen(path)).toBe(SCREEN_CLOSE.notLive)
            expect(tickets.has(ticket)).toBe(true)

            // the screen is not live yet: refused, and the ticket stays
            sessions.get(sessionId)!.sandboxStatus = 'RUNNING'
            const state = states.get(sessionId)!
            states.set(sessionId, { ...state, status: 'starting' })
            expect(await openScreen(path)).toBe(SCREEN_CLOSE.notLive)
            expect(tickets.has(ticket)).toBe(true)

            // live: the same ticket opens the stream, once
            states.set(sessionId, state)
            expect(await openScreen(path)).toBe(0)
            expect(tickets.has(ticket)).toBe(false)
            expect(await openScreen(path)).toBe(SCREEN_CLOSE.badTicket)
        })

        it('two sockets with one ticket: one opens, the other is refused', async () => {
            for (let round = 0; round < 3; round++) {
                const { path } = liveSession()
                const codes = await Promise.all([openScreen(path), openScreen(path)])
                expect([...codes].sort((a, b) => a - b)).toEqual([0, SCREEN_CLOSE.badTicket])
            }
        })

        it('a ticket shown to another session is spent', async () => {
            const mine = liveSession()
            const other = liveSession()
            expect(await openScreen(wsPath(other.sessionId, mine.ticket))).toBe(
                SCREEN_CLOSE.badTicket
            )
            expect(tickets.has(mine.ticket)).toBe(false)
            expect(tickets.has(other.ticket)).toBe(true)
        })
    })

    describe('a link that stops answering (RN8)', () => {
        it('names the close code the web retries on', () => {
            expect(SCREEN_CLOSE.stale).toBe(4008)
        })

        it('a browser that answers no ping: both sides close with 4008', async () => {
            screenProxy.setTimingForTesting({ pingMs: 80, staleDropMs: 60 })
            const { sessionId, path } = liveSession()
            const before = screenProxy.closeCountsByCode()[String(SCREEN_CLOSE.stale)] ?? 0
            const upstreamBefore = upstream.clients.size
            const raw = await rawScreen(path)
            await waitFor(() => screenProxy.openScreenCount(sessionId) === 1)
            // one missed answer is not enough (the close comes with the third ping, at 240 ms)
            await sleep(100)
            expect(raw.close()).toBeNull()

            await waitFor(() => raw.close() !== null)
            expect(raw.close()).toEqual({ code: 4008, reason: 'stale' })
            expect(screenProxy.openScreenCount(sessionId)).toBe(0)
            expect(closesOf(sessionId)).toHaveLength(1)
            expect(closesOf(sessionId)[0]).toMatchObject({ code: 4008, by: 'server' })
            expect(screenProxy.closeCountsByCode()[String(SCREEN_CLOSE.stale)]).toBe(before + 1)
            // websockify's side closed too, and the dead browser link is dropped
            await waitFor(() => upstream.clients.size <= upstreamBefore)
            await waitFor(() => raw.ended())
        })

        it('a websockify that answers no ping: the browser gets 4008', async () => {
            screenProxy.setTimingForTesting({ pingMs: 40, staleDropMs: 60 })
            const { sessionId, path } = liveSession({ silentUpstream: true })
            const socket = await connectScreen(path)
            const code = await new Promise<number>((resolve) => socket.on('close', resolve))
            expect(code).toBe(4008)
            expect(closesOf(sessionId)).toHaveLength(1)
            expect(closesOf(sessionId)[0]).toMatchObject({ code: 4008, by: 'server' })
        })

        it('links that answer stay open', async () => {
            screenProxy.setTimingForTesting({ pingMs: 30, staleDropMs: 60 })
            const { sessionId, path } = liveSession()
            const socket = await connectScreen(path)
            let closed = false
            socket.on('close', () => {
                closed = true
            })
            // eight pings, every one answered by both sides
            await sleep(250)
            expect(closed).toBe(false)
            expect(screenProxy.openScreenCount(sessionId)).toBe(1)
            socket.close()
            await waitFor(() => closed)
        })
    })

    describe('one line per closed stream (RN11)', () => {
        it('the browser closed first', async () => {
            const { sessionId, path } = liveSession()
            const socket = await connectScreen(path)
            await sleep(30)
            socket.close(1000)
            await waitFor(() => closesOf(sessionId).length === 1)
            const record = closesOf(sessionId)[0]!
            expect(record).toMatchObject({ sessionId, code: 1000, by: 'client' })
            expect(record.upMs).toBeGreaterThanOrEqual(20)
            expect(record.upMs).toBeLessThan(3000)
        })

        it('websockify closed first', async () => {
            const { sessionId, path } = liveSession()
            const before = new Set(upstream.clients)
            const socket = await connectScreen(path)
            const closed = new Promise<number>((resolve) => socket.on('close', resolve))
            await waitFor(() => upstream.clients.size > before.size)
            for (const client of upstream.clients) {
                if (!before.has(client)) client.close(1000)
            }
            expect(await closed).toBe(SCREEN_CLOSE.upstreamClosed)
            expect(closesOf(sessionId)).toHaveLength(1)
            expect(closesOf(sessionId)[0]).toMatchObject({
                code: SCREEN_CLOSE.upstreamClosed,
                by: 'upstream',
            })
        })
    })

    describe('the server stops (RN7)', () => {
        it('every stream closes with 1001, and a second call is safe', async () => {
            expect(SCREEN_CLOSE.goingAway).toBe(1001)
            const one = liveSession()
            const two = liveSession()
            const first = await rawScreen(one.path)
            const second = await rawScreen(two.path)
            await waitFor(
                () =>
                    screenProxy.openScreenCount(one.sessionId) === 1 &&
                    screenProxy.openScreenCount(two.sessionId) === 1
            )
            const before = screenProxy.closeCountsByCode()['1001'] ?? 0

            // as server.ts does on SIGTERM and SIGINT
            const stopping = screenProxy.closeAllScreens({
                code: SCREEN_CLOSE.goingAway,
                reason: 'server stops',
            })
            // the sockets are closed in the same step, before anything is awaited
            expect(screenProxy.openScreenCount(one.sessionId)).toBe(0)
            expect(screenProxy.openScreenCount(two.sessionId)).toBe(0)
            await stopping
            await screenProxy.closeAllScreens()

            await waitFor(() => first.close() !== null && second.close() !== null)
            expect(first.close()).toEqual({ code: 1001, reason: 'server stops' })
            expect(second.close()).toEqual({ code: 1001, reason: 'server stops' })
            for (const { sessionId } of [one, two]) {
                expect(closesOf(sessionId)).toHaveLength(1)
                expect(closesOf(sessionId)[0]).toMatchObject({ code: 1001, by: 'server' })
            }
            expect(screenProxy.closeCountsByCode()['1001']).toBe(before + 2)
            first.socket.destroy()
            second.socket.destroy()
        })

        it('streams open again after a stop (the watch starts again)', async () => {
            const { path } = liveSession()
            expect(await openScreen(path)).toBe(0)
        })
    })
})
