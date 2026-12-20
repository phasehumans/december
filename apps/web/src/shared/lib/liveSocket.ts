import { io, type Socket } from 'socket.io-client'

import { getWebSocketUrl } from '@/shared/config/env'

// one socket for the app-wide live updates (session status, inbox). socket.io opens a new
// connection for every io() call on a namespace that is already open, so each hook used to
// hold its own websocket and its own sign-in handshake. the hooks take the socket here and
// give it back; it closes when the last one gives it back (sign out).
let socket: Socket | null = null
let users = 0

export const acquireLiveSocket = (): Socket => {
    if (!socket) {
        socket = io(getWebSocketUrl(), {
            path: '/socket.io/',
            withCredentials: true,
            reconnection: true,
            reconnectionDelay: 2000,
            transports: ['websocket', 'polling'],
        })
    }
    users += 1
    return socket
}

export const releaseLiveSocket = () => {
    users = Math.max(0, users - 1)
    if (users > 0 || !socket) return
    socket.disconnect()
    socket = null
}

/** true while the live socket is up: polls that it replaces can stop */
export const isLiveSocketConnected = (): boolean => Boolean(socket?.connected)

/** the unread count: pushed by the socket, so it is only polled (every 30 s) while it is down */
export const UNREAD_POLL_MS = 30 * 1000
export const unreadRefetchInterval = (): number | false =>
    isLiveSocketConnected() ? false : UNREAD_POLL_MS
