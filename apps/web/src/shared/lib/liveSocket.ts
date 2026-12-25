import type { Socket } from 'socket.io-client'

import { getPageSocket, isPageSocketConnected } from '@/shared/lib/pageSocket'

// the app-wide live updates (session status, inbox) come on the socket of the page, the one
// the session page uses too. the hooks take it here and give it back; it stays open for the
// other features, and sign out closes it.
export const acquireLiveSocket = (): Socket => getPageSocket()

export const releaseLiveSocket = () => {
    // nothing to close: the socket belongs to the page
}

/** true while the live socket is up: polls that it replaces can stop */
export const isLiveSocketConnected = (): boolean => isPageSocketConnected()

/** the unread count: pushed by the socket, so it is only polled (every 30 s) while it is down */
export const UNREAD_POLL_MS = 30 * 1000
export const unreadRefetchInterval = (): number | false =>
    isLiveSocketConnected() ? false : UNREAD_POLL_MS
