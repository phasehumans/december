import { getPageSocket, joinScreenRoom } from '@/shared/lib/pageSocket'

/**
 * The live picture of the agent's browser (CV-B). One feed per session on the socket of the
 * page, shared by every view that shows it (the Computer tab, the New tab card); the page is
 * in the session's screen room while one of them is on screen and leaves when the last one
 * goes, so the worker only sends frames while someone looks.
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
    /** takes the feed off the socket and gives the screen room back */
    stop: (() => void) | null
    listeners: Set<() => void>
    snapshot: ScreenSnapshot
    refresh: ReturnType<typeof setInterval> | null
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
    const socket = getPageSocket()
    const onDisconnect = () => publish(feed, { status: 'connecting' })
    const onFrame = (payload: any) => {
        if (payload?.sessionId && payload.sessionId !== sessionId) return
        const frame = toScreenFrame(payload)
        if (!frame) return
        lastFrames.set(sessionId, frame)
        publish(feed, { frame, status: 'live' })
    }
    const onStatus = (payload: any) => {
        if (payload?.sessionId && payload.sessionId !== sessionId) return
        const status = payload?.status === 'live' ? 'live' : 'idle'
        publish(feed, { status })
    }
    socket.on('disconnect', onDisconnect)
    socket.on('SCREEN_FRAME', onFrame)
    socket.on('SCREEN_STATUS', onStatus)
    // the page joins the room now, and again after each reconnect
    const leaveRoom = joinScreenRoom(sessionId)
    feed.refresh = setInterval(() => {
        if (socket.connected) socket.emit('join_session_screen', { sessionId })
    }, REJOIN_MS)
    feed.stop = () => {
        socket.off('disconnect', onDisconnect)
        socket.off('SCREEN_FRAME', onFrame)
        socket.off('SCREEN_STATUS', onStatus)
        leaveRoom()
    }
}

/** watches the session's screen; returns the call that stops watching */
export const subscribeScreen = (sessionId: string, listener: () => void): (() => void) => {
    let feed = feeds.get(sessionId)
    if (!feed) {
        feed = {
            stop: null,
            listeners: new Set(),
            snapshot: { frame: lastFrames.get(sessionId) ?? null, status: 'connecting' },
            refresh: null,
        }
        feeds.set(sessionId, feed)
        open(sessionId, feed)
    }
    feed.listeners.add(listener)
    const current = feed
    return () => {
        current.listeners.delete(listener)
        if (current.listeners.size > 0) return
        if (current.refresh) clearInterval(current.refresh)
        current.stop?.()
        feeds.delete(sessionId)
    }
}
