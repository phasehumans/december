import { SCREEN_SIGNAL_CHANNEL } from '@december/shared'
import { WebSocket, WebSocketServer } from 'ws'

import { env } from '../../env'
import { allowedOrigins, isLocalOrigin } from '../../shared/urls'

import { screenRepository } from './screen.repository'
import { screenService } from './screen.service'
import {
    createPongWatch,
    createRfbInputFilter,
    parseScreenWsPath,
    toScreenUpstreamUrl,
    watchKeepsAwake,
} from './screen.utils'

import type {
    CloseAllScreens,
    ScreenClosedBy,
    ScreenCloseRecord,
    ScreenProxyTiming,
} from './screen.types'
import type { ScreenControlMode, ScreenSignal, ScreenState } from '@december/shared'
import type { IncomingMessage, Server } from 'http'
import type { Duplex } from 'node:stream'
import type { RawData } from 'ws'

/**
 * The screen's websocket (CU5-B): GET /api/v1/session/:id/screen/ws?ticket=... upgrades on
 * the API server, next to socket.io. The ticket (one use, 60 s, made for the owner) opens
 * one socket; the server then pipes binary frames both ways to the sandbox's websockify
 * (port 6080). The browser never gets the sandbox's address. While the agent holds the
 * screen, the keys, clicks and clipboard of the browser are dropped (screen.utils.ts).
 */

/** close codes the web reads */
export const SCREEN_CLOSE = {
    /** RN7: the server stops or starts again (a deploy): the tab tries again at once */
    goingAway: 1001,
    /** the screen stopped (pause, stop) or its sandbox changed */
    screenOff: 4001,
    /** the sandbox's websockify closed or could not be reached */
    upstreamClosed: 4002,
    /** the stream could not be read: input is never passed blind */
    badStream: 4003,
    /** the browser sent more than the proxy keeps while the sandbox connects */
    tooMuch: 4004,
    /** RN8: the link stopped answering; the tab tries again at once */
    stale: 4008,
    /** no ticket, or a used, expired or wrong one: ask for a new ticket */
    badTicket: 4401,
    /** a page of another site */
    forbidden: 4403,
    /** the sandbox is not running or the screen is not live */
    notLive: 4409,
    /** Redis or the database failed: try again */
    unavailable: 4503,
} as const

/**
 * socket.io's options for a server that also has the screen's websocket. By default
 * engine.io ends every upgrade of another path after 1 s when the socket wrote no bytes, and
 * under Bun a socket that `ws` upgraded always reads 0 bytes written: every screen stream
 * closed (1006) one second after it opened ("Connection lost"). Upgrades that neither
 * socket.io nor the screen owns are closed by attachScreenProxy instead.
 */
export const SOCKET_IO_UPGRADE_OPTIONS = { destroyUpgrade: false } as const

/** socket.io's own path: its upgrades are not ours to close */
const SOCKET_IO_PATH = '/socket.io/'

const PING_MS = 25_000
/** RN8: a link that stays quiet after its close frame is dropped after this long */
const STALE_DROP_MS = 5_000
const CHECK_MS = 2_000
/** how often a take over that ran out (no Give back) gets its chat row */
const CONTROL_SWEEP_MS = 60_000
const ACTIVITY_TOUCH_MS = 30_000
const CONTROL_REFRESH_MS = 60_000
const UPSTREAM_CONNECT_MS = 15_000
const MAX_QUEUED_BYTES = 256 * 1024
const MAX_TICKET_LENGTH = 128

interface ScreenConnection {
    sessionId: string
    sandboxId: string
    mode: ScreenControlMode
    /** when the socket opened (IM1-B: watching keeps the sandbox awake from here) */
    openedAt: number
    /** `by`: who closed first (RN11); the server when not given */
    close: (code: number, reason: string, by?: ScreenClosedBy) => void
}

const connections = new Map<string, Set<ScreenConnection>>()
/** RN11: how many streams closed with each code since this server started */
const closeCounts = new Map<number, number>()
/** the ping interval and the wait before a stale link is dropped; tests make them short */
let pingMs = PING_MS
let staleDropMs = STALE_DROP_MS
const lastTouch = new Map<string, number>()
const lastControlRefresh = new Map<string, number>()
/** IM1-B: the user's last key, click or clipboard, and the last touch of a watched screen */
const lastInput = new Map<string, number>()
const lastWatchTouch = new Map<string, number>()
let checkTimer: ReturnType<typeof setInterval> | null = null
let sweepTimer: ReturnType<typeof setInterval> | null = null
let subscriber: ReturnType<typeof screenRepository.duplicateSubscriber> = null

const toBuffer = (data: RawData): Buffer => {
    if (Buffer.isBuffer(data)) return data
    if (Array.isArray(data)) return Buffer.concat(data)
    return Buffer.from(data as ArrayBuffer)
}

/** RN11: one line per closed stream, and its code counted */
const recordClose = (record: ScreenCloseRecord) => {
    closeCounts.set(record.code, (closeCounts.get(record.code) ?? 0) + 1)
    console.log(`[screen] stream closed ${JSON.stringify(record)}`)
}

const originAllowed = (origin: string | undefined): boolean => {
    // no origin: not a browser (a browser always sends one on a websocket)
    if (!origin) return true
    if (allowedOrigins().includes(origin)) return true
    return env.NODE_ENV !== 'production' && (origin === 'null' || isLocalOrigin(origin))
}

/**
 * Refuses a screen socket: the upgrade completes, then the socket closes with a code the
 * web can read (a browser never sees the http status of a failed upgrade, and Bun's
 * upgrade socket takes no raw http answer).
 */
const refuse = (
    wss: WebSocketServer,
    upgrade: { req: IncomingMessage; socket: Duplex; head: Buffer },
    code: number,
    reason: string
) => {
    const { req, socket, head } = upgrade
    wss.handleUpgrade(req, socket, head, (client) => client.close(code, reason))
}

const forEachConnection = (sessionId: string, run: (connection: ScreenConnection) => void) => {
    const set = connections.get(sessionId)
    if (!set) return
    for (const connection of Array.from(set)) run(connection)
}

/** a control change or a closed screen, from any server node */
const applySignal = (signal: ScreenSignal) => {
    forEachConnection(signal.sessionId, (connection) => {
        if (signal.closed) {
            connection.close(SCREEN_CLOSE.screenOff, 'screen off')
            return
        }
        if (signal.mode === 'user' || signal.mode === 'agent') connection.mode = signal.mode
    })
}

const isLiveFor = (state: ScreenState | null, sandboxId: string) =>
    Boolean(state && state.status === 'live' && state.sandboxId === sandboxId)

/**
 * IM1-B: a screen someone watches keeps its sandbox awake (the idle pause waits), until
 * 60 min after the newest socket opened or the user's last input. The web closes the
 * socket when its page is hidden.
 */
const touchWatchedScreen = (sessionId: string, now: number) => {
    const openedAt: number[] = []
    forEachConnection(sessionId, (connection) => openedAt.push(connection.openedAt))
    const keepsAwake = watchKeepsAwake({
        now,
        openedAt,
        lastInputAt: lastInput.get(sessionId) ?? null,
        lastTouchAt: lastWatchTouch.get(sessionId) ?? null,
        everyMs: ACTIVITY_TOUCH_MS,
    })
    if (!keepsAwake) return
    lastWatchTouch.set(sessionId, now)
    void screenRepository.touchSandboxActivity(sessionId)
}

/** reads the control and the state of every open screen: a missed signal heals here */
const checkConnections = async () => {
    for (const sessionId of Array.from(connections.keys())) {
        touchWatchedScreen(sessionId, Date.now())
        try {
            const { state, mode } = await screenRepository.readStateAndControl(sessionId)
            let ranOut = false
            forEachConnection(sessionId, (connection) => {
                if (!isLiveFor(state, connection.sandboxId)) {
                    connection.close(SCREEN_CLOSE.screenOff, 'screen off')
                    return
                }
                // held, and now gone with no signal: the 30 min control ran out
                if (connection.mode === 'user' && mode === 'agent') ranOut = true
                connection.mode = mode
            })
            if (ranOut) await screenService.expireControl({ sessionId })
        } catch (error) {
            // Redis is down for a moment: the sockets keep their last mode
            console.warn('[screen] could not check the screen:', (error as Error)?.message)
        }
    }
}

const startWatching = () => {
    if (!checkTimer) {
        checkTimer = setInterval(() => {
            void checkConnections()
        }, CHECK_MS)
        checkTimer.unref?.()
    }
    if (!subscriber) {
        subscriber = screenRepository.duplicateSubscriber()
        if (!subscriber) return
        subscriber.on('error', (error: Error) => {
            console.warn('[screen] signal subscriber:', error?.message || error)
        })
        subscriber.on('message', (channel: string, message: string) => {
            if (channel !== SCREEN_SIGNAL_CHANNEL) return
            try {
                const signal = JSON.parse(message) as ScreenSignal
                if (typeof signal?.sessionId === 'string') applySignal(signal)
            } catch (error) {
                console.warn('[screen] bad signal:', (error as Error)?.message)
            }
        })
        subscriber.subscribe(SCREEN_SIGNAL_CHANNEL).catch((error: unknown) => {
            // the 2 s check still applies every change
            console.warn('[screen] could not subscribe to signals:', (error as Error)?.message)
        })
    }
}

const register = (connection: ScreenConnection) => {
    const set = connections.get(connection.sessionId) ?? new Set<ScreenConnection>()
    set.add(connection)
    connections.set(connection.sessionId, set)
    startWatching()
}

const unregister = (connection: ScreenConnection) => {
    const set = connections.get(connection.sessionId)
    if (!set) return
    set.delete(connection)
    if (set.size === 0) {
        connections.delete(connection.sessionId)
        lastTouch.delete(connection.sessionId)
        lastControlRefresh.delete(connection.sessionId)
        lastInput.delete(connection.sessionId)
        lastWatchTouch.delete(connection.sessionId)
    }
}

/** the user's keys and clicks keep the sandbox awake and the control held */
const onUserInput = (sessionId: string) => {
    const now = Date.now()
    lastInput.set(sessionId, now)
    if (now - (lastTouch.get(sessionId) ?? 0) >= ACTIVITY_TOUCH_MS) {
        lastTouch.set(sessionId, now)
        void screenRepository.touchSandboxActivity(sessionId)
    }
    if (now - (lastControlRefresh.get(sessionId) ?? 0) >= CONTROL_REFRESH_MS) {
        lastControlRefresh.set(sessionId, now)
        screenRepository.refreshControl(sessionId).catch((error: unknown) => {
            // the control lasts 30 min from the last refresh: the next input tries again
            console.warn('[screen] could not refresh the control:', (error as Error)?.message)
        })
    }
}

/** pipes one browser socket to the sandbox's websockify */
const pipeScreen = (data: {
    client: WebSocket
    sessionId: string
    sandboxId: string
    state: ScreenState & { host: string }
    /** websockify's token; the url that holds it is never logged or sent to the browser */
    wsToken: string | null
    mode: ScreenControlMode
    userId: string
}) => {
    const { client, sessionId, sandboxId, state, wsToken, mode, userId } = data
    const upstream = new WebSocket(toScreenUpstreamUrl(state.host, wsToken), ['binary'], {
        handshakeTimeout: UPSTREAM_CONNECT_MS,
        perMessageDeflate: false,
        ...(state.trafficToken
            ? { headers: { 'e2b-traffic-access-token': state.trafficToken } }
            : {}),
    })
    const filter = createRfbInputFilter()
    const queued: Buffer[] = []
    let queuedBytes = 0
    let closed = false
    /** the code websockify closed with, when it closed first (RN11) */
    let upstreamCode: number | null = null

    const connection: ScreenConnection = {
        sessionId,
        sandboxId,
        mode,
        openedAt: Date.now(),
        close: (code, reason, by = 'server') => {
            if (closed) return
            closed = true
            clearInterval(pingTimer)
            unregister(connection)
            recordClose({
                sessionId,
                code,
                by,
                upMs: Date.now() - connection.openedAt,
                ...(upstreamCode === null ? {} : { upstreamCode }),
            })
            if (
                client.readyState === WebSocket.OPEN ||
                client.readyState === WebSocket.CONNECTING
            ) {
                client.close(code, reason)
            }
            if (upstream.readyState === WebSocket.OPEN) upstream.close()
            else if (upstream.readyState === WebSocket.CONNECTING) upstream.terminate()
        },
    }
    register(connection)
    // a take over between the first read and register() has no signal for this socket:
    // read the control again now that signals reach it (Q12)
    screenRepository
        .readControl(sessionId)
        .then((current) => {
            if (!closed) connection.mode = current
        })
        .catch((error: unknown) => {
            // the 2 s check reads it again
            console.warn('[screen] could not read the control:', (error as Error)?.message)
        })

    // RN8: a ping nobody answers. Two in a row from the browser or from websockify and the
    // link is dead: both sides close (4008) and the tab opens a new stream
    const clientPongs = createPongWatch()
    const upstreamPongs = createPongWatch()
    const closeStale = (side: 'client' | 'upstream') => {
        console.warn(`[screen] the ${side} link of ${sessionId} stopped answering`)
        connection.close(SCREEN_CLOSE.stale, 'stale')
        // a dead link never answers the close frame either
        const dropTimer = setTimeout(() => {
            for (const socket of [client, upstream]) {
                if (socket.readyState !== WebSocket.CLOSED) socket.terminate()
            }
        }, staleDropMs)
        dropTimer.unref?.()
    }
    const pingTimer = setInterval(() => {
        // nginx and Cloudflare close a quiet socket; an idle screen sends nothing
        if (client.readyState === WebSocket.OPEN) {
            if (!clientPongs.beat()) return closeStale('client')
            client.ping()
        }
        if (upstream.readyState === WebSocket.OPEN) {
            if (!upstreamPongs.beat()) return closeStale('upstream')
            upstream.ping()
        }
    }, pingMs)
    pingTimer.unref?.()
    client.on('pong', () => clientPongs.heard())
    upstream.on('pong', () => upstreamPongs.heard())

    client.on('message', (raw: RawData, isBinary: boolean) => {
        // anything the browser sends shows the link is up
        clientPongs.heard()
        if (closed || !isBinary) return
        const result = filter.push(toBuffer(raw), connection.mode === 'user')
        if (result.error) {
            console.warn(`[screen] closing the screen of ${sessionId}: ${result.error}`)
            connection.close(SCREEN_CLOSE.badStream, 'bad stream')
            return
        }
        if (result.inputPassed) onUserInput(sessionId)
        if (!result.forward) return
        if (upstream.readyState === WebSocket.OPEN) {
            upstream.send(result.forward)
            return
        }
        queued.push(result.forward)
        queuedBytes += result.forward.length
        if (queuedBytes > MAX_QUEUED_BYTES) connection.close(SCREEN_CLOSE.tooMuch, 'too much')
    })

    upstream.on('open', () => {
        for (const chunk of queued.splice(0)) upstream.send(chunk)
        queuedBytes = 0
    })
    upstream.on('message', (raw: RawData) => {
        upstreamPongs.heard()
        if (client.readyState === WebSocket.OPEN) client.send(toBuffer(raw), { binary: true })
    })
    // websockify closed or could not be reached while the screen is meant to be live: the
    // worker checks the screen and starts it again if Xvnc or websockify died
    const lostUpstream = (code?: number) => {
        if (closed) return
        if (typeof code === 'number') upstreamCode = code
        connection.close(SCREEN_CLOSE.upstreamClosed, 'screen closed', 'upstream')
        screenService.verifyScreen({ sessionId, userId, sandboxId }).catch((error: unknown) => {
            // the tab's Reconnect asks again
            console.warn('[screen] could not queue a screen check:', (error as Error)?.message)
        })
    }
    upstream.on('close', (code: number) => lostUpstream(code))
    upstream.on('error', (error: Error) => {
        console.warn(`[screen] websockify of ${sessionId}:`, error?.message || error)
        lostUpstream()
    })
    // 1005: the browser closed with no code
    client.on('close', (code: number) => connection.close(code || 1005, 'bye', 'client'))
    client.on('error', (error: Error) => {
        console.warn(`[screen] browser socket of ${sessionId}:`, error?.message || error)
        connection.close(1011, 'error', 'client')
    })
}

/** checks the ticket and the session, then hands the socket to the websocket server */
const handleUpgrade = async (
    wss: WebSocketServer,
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer
) => {
    const target = parseScreenWsPath(req.url)
    if (!target) {
        // socket.io answers its own; nobody answers any other, so it is closed here
        // (socket.io runs with destroyUpgrade off, see SOCKET_IO_UPGRADE_OPTIONS)
        if (!(req.url ?? '').startsWith(SOCKET_IO_PATH)) socket.destroy()
        return
    }
    socket.on('error', (error: Error) => {
        console.warn('[screen] upgrade socket:', error?.message || error)
    })
    const upgrade = { req, socket, head }
    if (!originAllowed(req.headers.origin)) {
        return refuse(wss, upgrade, SCREEN_CLOSE.forbidden, 'forbidden')
    }
    if (!target.ticket || target.ticket.length > MAX_TICKET_LENGTH) {
        return refuse(wss, upgrade, SCREEN_CLOSE.badTicket, 'bad ticket')
    }

    try {
        // RN9: the ticket is read first and taken last, so a try that a later check refuses
        // (the screen is not live yet) does not use it up
        const seen = await screenRepository.peekTicket(target.ticket)
        if (!seen) return refuse(wss, upgrade, SCREEN_CLOSE.badTicket, 'bad ticket')
        if (seen.sessionId !== target.sessionId) {
            // a ticket shown to another session is spent, as before
            await screenRepository.takeTicket(target.ticket)
            return refuse(wss, upgrade, SCREEN_CLOSE.badTicket, 'bad ticket')
        }
        // still this user's session, on the same running sandbox, with the screen live
        const session = await screenRepository.findScreenSession(seen.sessionId, seen.userId)
        if (!session || session.vmId !== seen.sandboxId || session.sandboxStatus !== 'RUNNING') {
            return refuse(wss, upgrade, SCREEN_CLOSE.notLive, 'not live')
        }
        const { state, mode } = await screenRepository.readStateAndControl(seen.sessionId)
        if (!state || !isLiveFor(state, seen.sandboxId) || !state.host) {
            return refuse(wss, upgrade, SCREEN_CLOSE.notLive, 'not live')
        }
        const host = state.host
        const wsToken = await screenRepository.readWsToken(seen.sessionId)
        // the last step, in one Redis command: of two sockets with one ticket, one gets it
        const ticket = await screenRepository.takeTicket(target.ticket)
        if (
            !ticket ||
            ticket.sessionId !== seen.sessionId ||
            ticket.userId !== seen.userId ||
            ticket.sandboxId !== seen.sandboxId
        ) {
            return refuse(wss, upgrade, SCREEN_CLOSE.badTicket, 'bad ticket')
        }
        wss.handleUpgrade(req, socket, head, (client) => {
            pipeScreen({
                client,
                sessionId: ticket.sessionId,
                sandboxId: ticket.sandboxId,
                state: { ...state, host },
                wsToken,
                mode,
                userId: ticket.userId,
            })
        })
    } catch (error) {
        console.error('[screen] upgrade failed:', error)
        refuse(wss, upgrade, SCREEN_CLOSE.unavailable, 'try again')
    }
}

/**
 * Adds the screen's websocket to the http server. socket.io keeps its own upgrades: this
 * handler answers only /api/v1/session(s)/:id/screen/ws and closes the rest. socket.io on
 * the same server needs SOCKET_IO_UPGRADE_OPTIONS.
 */
const attachScreenProxy = (httpServer: Server): WebSocketServer => {
    const wss = new WebSocketServer({
        noServer: true,
        perMessageDeflate: false,
        maxPayload: 4 * 1024 * 1024,
    })
    httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        void handleUpgrade(wss, req, socket, head)
    })
    startControlSweep()
    return wss
}

/**
 * A take over that ran out with no Give back (the tab was closed) still gets its chat row
 * and the agent's mark. Every server node sweeps; the claim in Redis writes each row once.
 */
const startControlSweep = () => {
    if (sweepTimer) return
    sweepTimer = setInterval(() => {
        screenService.sweepExpiredControls().catch((error: unknown) => {
            console.warn('[screen] control sweep failed:', (error as Error)?.message || error)
        })
    }, CONTROL_SWEEP_MS)
    sweepTimer.unref?.()
}

/**
 * Closes every screen socket and the watch (shutdown, tests). RN7: the sockets close at
 * once, before the first await, with 1001 ("going away") unless another code is given.
 * Safe to call again: closed sockets and stopped timers are skipped.
 */
const closeAllScreens = async (data: CloseAllScreens = {}) => {
    const { code = SCREEN_CLOSE.goingAway, reason = 'server stops' } = data
    for (const sessionId of Array.from(connections.keys())) {
        forEachConnection(sessionId, (connection) => connection.close(code, reason))
    }
    if (checkTimer) {
        clearInterval(checkTimer)
        checkTimer = null
    }
    if (sweepTimer) {
        clearInterval(sweepTimer)
        sweepTimer = null
    }
    if (subscriber) {
        const sub = subscriber
        subscriber = null
        await sub.quit().catch(() => {
            // Intentionally swallowed: the connection is closing anyway
        })
    }
}

const openScreenCount = (sessionId: string) => connections.get(sessionId)?.size ?? 0

/** RN11: closed streams per close code since this server started */
const closeCountsByCode = (): Record<string, number> =>
    Object.fromEntries(Array.from(closeCounts, ([code, count]) => [String(code), count]))

/** tests only: short waits for the streams opened next (null: the real ones) */
const setTimingForTesting = (timing: ScreenProxyTiming | null) => {
    pingMs = timing?.pingMs ?? PING_MS
    staleDropMs = timing?.staleDropMs ?? STALE_DROP_MS
}

export const screenProxy = {
    attachScreenProxy,
    closeAllScreens,
    openScreenCount,
    closeCountsByCode,
    checkConnections,
    setTimingForTesting,
}
