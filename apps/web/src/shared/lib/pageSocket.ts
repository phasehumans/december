import { io, type Socket } from 'socket.io-client'

import { refreshAuthSession } from '@/shared/api/client'
import { getWebSocketUrl } from '@/shared/config/env'

/**
 * The one socket of the page. socket.io opens a new connection for every io() call on a
 * namespace that is already open, so each feature used to hold its own websocket and its own
 * sign-in handshake. Every feature takes the socket here. It never gives up: it tries again
 * with a wait that grows to 30 s. Sign out closes it.
 *
 * The rooms of a session are counted: the page joins a room for its first user, joins it
 * again after each reconnect, and leaves it when its last user is gone.
 */

type RoomKind = 'session' | 'terminal' | 'screen'

const ROOM_EVENTS: Record<
    RoomKind,
    { join: string; leave: string; payload: (sessionId: string) => unknown }
> = {
    session: { join: 'join_session', leave: 'leave_session', payload: (sessionId) => sessionId },
    terminal: {
        join: 'join_session_terminal',
        leave: 'leave_session_terminal',
        payload: (sessionId) => ({ sessionId }),
    },
    screen: {
        join: 'join_session_screen',
        leave: 'leave_session_screen',
        payload: (sessionId) => ({ sessionId }),
    },
}

/** the longest wait between two tries */
export const PAGE_SOCKET_MAX_WAIT_MS = 30_000

let socket: Socket | null = null
// the users of each room, by `<kind>:<session>`
const rooms = new Map<string, { kind: RoomKind; sessionId: string; users: number }>()
// the tries the server refused one after the other (the sign-in check)
let refusals = 0
let refusedTimer: ReturnType<typeof setTimeout> | null = null
let recovering = false

const emitRoom = (event: 'join' | 'leave', kind: RoomKind, sessionId: string) => {
    if (!socket?.connected) return
    const events = ROOM_EVENTS[kind]
    socket.emit(events[event], events.payload(sessionId))
}

const stopRefusedTimer = () => {
    if (refusedTimer !== null) clearTimeout(refusedTimer)
    refusedTimer = null
    recovering = false
}

/**
 * The server refused the connection or closed it: socket.io does not try again by itself.
 * The first try is at once, after a new access token; the next ones wait longer each time.
 */
const connectAgain = (refused: Socket) => {
    if (recovering) return
    recovering = true
    const tryNow = () => {
        refusedTimer = null
        void refreshAuthSession()
            .catch(() => false)
            .then(() => {
                // closed in the meantime (sign out)
                if (socket !== refused) return
                recovering = false
                // up again by itself
                if (refused.connected || refused.active) return
                refused.connect()
            })
    }
    const wait = refusals === 0 ? 0 : Math.min(1000 * 2 ** (refusals - 1), PAGE_SOCKET_MAX_WAIT_MS)
    refusals += 1
    if (wait === 0) tryNow()
    else refusedTimer = setTimeout(tryNow, wait)
}

const open = (): Socket => {
    const next = io(getWebSocketUrl(), {
        path: '/socket.io/',
        withCredentials: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: PAGE_SOCKET_MAX_WAIT_MS,
        transports: ['websocket', 'polling'],
    })
    // the first listener of `connect`: the rooms are joined before a feature sends on them
    next.on('connect', () => {
        refusals = 0
        for (const room of rooms.values()) emitRoom('join', room.kind, room.sessionId)
    })
    next.on('connect_error', () => {
        // socket.io tries again by itself while the socket is active
        if (!next.active) connectAgain(next)
    })
    next.on('disconnect', (reason: string) => {
        if (reason === 'io server disconnect') connectAgain(next)
    })
    return next
}

/** the socket of the page: the same one for every call, also while it connects */
export const getPageSocket = (): Socket => {
    if (!socket) socket = open()
    return socket
}

export const isPageSocketConnected = (): boolean => Boolean(socket?.connected)

/** sign out: the socket closes, and the next sign in opens one with the new sign-in */
export const closePageSocket = () => {
    stopRefusedTimer()
    refusals = 0
    if (!socket) return
    const closed = socket
    socket = null
    closed.disconnect()
}

const holdRoom = (
    kind: RoomKind,
    sessionId: string,
    options: { emit?: 'first' | 'always' | 'never' } = {}
): (() => void) => {
    const { emit = 'first' } = options
    getPageSocket()
    const key = `${kind}:${sessionId}`
    const room = rooms.get(key) ?? { kind, sessionId, users: 0 }
    rooms.set(key, room)
    room.users += 1
    if (emit === 'always' || (emit === 'first' && room.users === 1)) {
        emitRoom('join', kind, sessionId)
    }
    let held = true
    return () => {
        if (!held) return
        held = false
        room.users -= 1
        if (room.users > 0) return
        if (rooms.get(key) === room) rooms.delete(key)
        emitRoom('leave', kind, sessionId)
    }
}

/**
 * A user of the events of a session. Returns the call that gives the room back.
 * `joined`: the caller sends its own join (one that asks for the kept events), so no plain
 * join goes out now; the room is still joined again after a reconnect.
 */
export const joinSessionRoom = (
    sessionId: string,
    options: { joined?: boolean } = {}
): (() => void) => holdRoom('session', sessionId, { emit: options.joined ? 'never' : 'first' })

/**
 * A Terminal of a session. Each one sends its join: the server answers a join with the
 * status and the old output, which a Terminal needs when it opens.
 */
export const joinTerminalRoom = (sessionId: string): (() => void) =>
    holdRoom('terminal', sessionId, { emit: 'always' })

/** a view of the screen of a session */
export const joinScreenRoom = (sessionId: string): (() => void) => holdRoom('screen', sessionId)
