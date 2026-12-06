import { getWebSocketUrl } from '@/shared/config/env'

/**
 * The live picture of the agent's browser (CV-B). One socket per session, shared by every
 * view that shows it (the Computer tab, the New tab card); it joins the session's screen room
 * while one of them is on screen and leaves when the last one goes, so the worker only sends
 * frames while someone looks.
 */

export interface ScreenFrame {
    /** a data URL of the JPEG */
    src: string
    width: number
    height: number
    at: number
}

/** idle: the agent's browser is not open; live: frames come */
export type ScreenStatus = 'connecting' | 'idle' | 'live'

export interface ScreenSnapshot {
    frame: ScreenFrame | null
    status: ScreenStatus
}

interface Feed {
    socket: any | null
    listeners: Set<() => void>
    snapshot: ScreenSnapshot
    refresh: ReturnType<typeof setInterval> | null
    closed: boolean
}

// the worker stops the screencast when no join came for 60 s: join again every 30 s
const REJOIN_MS = 30_000

const feeds = new Map<string, Feed>()
// the last frame of a session stays after its views close, for the New tab card
const lastFrames = new Map<string, ScreenFrame>()

const EMPTY: ScreenSnapshot = { frame: null, status: 'connecting' }

export const getScreenSnapshot = (sessionId: string): ScreenSnapshot =>
    feeds.get(sessionId)?.snapshot ?? {
        frame: lastFrames.get(sessionId) ?? null,
        status: EMPTY.status,
    }

export const getLastScreenFrame = (sessionId: string): ScreenFrame | null =>
    lastFrames.get(sessionId) ?? null

const publish = (feed: Feed, next: Partial<ScreenSnapshot>) => {
    feed.snapshot = { ...feed.snapshot, ...next }
    feed.listeners.forEach((listener) => listener())
}

/** a frame event of the server; null when it is not a usable picture */
export const toScreenFrame = (payload: any): ScreenFrame | null => {
    const data = typeof payload?.data === 'string' ? payload.data : ''
    if (!data) return null
    return {
        src: data.startsWith('data:') ? data : `data:image/jpeg;base64,${data}`,
        width: Number(payload.width) || 0,
        height: Number(payload.height) || 0,
        at: Number(payload.at) || Date.now(),
    }
}

const open = (sessionId: string, feed: Feed) => {
    import('socket.io-client')
        .then(({ io }) => {
            if (feed.closed) return
            const socket = io(getWebSocketUrl(), {
                path: '/socket.io/',
                withCredentials: true,
                reconnection: true,
                reconnectionAttempts: 10,
                reconnectionDelay: 2000,
            })
            feed.socket = socket
            const join = () => socket.emit('join_session_screen', { sessionId })
            socket.on('connect', () => {
                join()
                if (feed.refresh) clearInterval(feed.refresh)
                feed.refresh = setInterval(join, REJOIN_MS)
            })
            socket.on('disconnect', () => publish(feed, { status: 'connecting' }))
            socket.on('SCREEN_FRAME', (payload: any) => {
                if (payload?.sessionId && payload.sessionId !== sessionId) return
                const frame = toScreenFrame(payload)
                if (!frame) return
                lastFrames.set(sessionId, frame)
                publish(feed, { frame, status: 'live' })
            })
            socket.on('SCREEN_STATUS', (payload: any) => {
                if (payload?.sessionId && payload.sessionId !== sessionId) return
                const status = payload?.status === 'live' ? 'live' : 'idle'
                publish(feed, { status })
            })
        })
        .catch((error: unknown) => {
            console.warn('[screenFeed] could not open the socket', error)
            publish(feed, { status: 'idle' })
        })
}

/** watches the session's screen; returns the call that stops watching */
export const subscribeScreen = (sessionId: string, listener: () => void): (() => void) => {
    let feed = feeds.get(sessionId)
    if (!feed) {
        feed = {
            socket: null,
            listeners: new Set(),
            snapshot: { frame: lastFrames.get(sessionId) ?? null, status: 'connecting' },
            refresh: null,
            closed: false,
        }
        feeds.set(sessionId, feed)
        open(sessionId, feed)
    }
    feed.listeners.add(listener)
    const current = feed
    return () => {
        current.listeners.delete(listener)
        if (current.listeners.size > 0) return
        current.closed = true
        if (current.refresh) clearInterval(current.refresh)
        if (current.socket) {
            current.socket.emit('leave_session_screen', { sessionId })
            current.socket.disconnect()
        }
        feeds.delete(sessionId)
    }
}
