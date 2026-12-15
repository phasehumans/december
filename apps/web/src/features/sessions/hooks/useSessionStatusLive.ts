import { useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { io } from 'socket.io-client'

import { isSessionWorking } from '../lib/runState'
import {
    applySessionStatus,
    setSessionStatusLive,
    toSessionStatusEvent,
} from '../lib/sessionStatus'

import { useAppStore } from '@/app/store'
import { getWebSocketUrl } from '@/shared/config/env'
import { FOLLOW_RUN_EVENT } from '@/shared/lib/appEvents'

/**
 * R2 + R5: listens once for the whole app for `session_status` (the server sends it to every
 * tab of the user). Every cached list and the open session take the new run state at once.
 * A run that starts for the open session somewhere else (another tab or device, the GitHub
 * app, "Continue" at a spend limit) shows live in its chat. While the socket is down, the
 * lists read again every 30 s (listRefreshMs).
 */
export const useSessionStatusLive = (isAuthenticated: boolean) => {
    const queryClient = useQueryClient()

    React.useEffect(() => {
        if (!isAuthenticated) return

        const socket = io(getWebSocketUrl(), {
            path: '/socket.io/',
            withCredentials: true,
            reconnection: true,
            reconnectionDelay: 2000,
            transports: ['websocket', 'polling'],
        })

        // the lists read again: what changed while the socket was down, and the refresh
        // time of each list follows the socket (30 s without it)
        const refreshLists = () => {
            void queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
        const onConnect = () => {
            setSessionStatusLive(true)
            refreshLists()
        }
        const onDisconnect = () => {
            setSessionStatusLive(false)
            refreshLists()
        }
        const onStatus = (raw: unknown) => {
            const event = toSessionStatusEvent(raw)
            if (!event) return
            applySessionStatus(queryClient, event)
            const state = useAppStore.getState()
            if (
                event.sessionId === state.activeProjectId &&
                isSessionWorking(event) &&
                !state.isGenerating
            ) {
                // the chat of the open session follows the run
                window.dispatchEvent(
                    new CustomEvent(FOLLOW_RUN_EVENT, {
                        detail: { sessionId: event.sessionId },
                        cancelable: true,
                    })
                )
            }
        }

        socket.on('connect', onConnect)
        socket.on('disconnect', onDisconnect)
        socket.on('session_status', onStatus)
        return () => {
            socket.off('connect', onConnect)
            socket.off('disconnect', onDisconnect)
            socket.off('session_status', onStatus)
            socket.disconnect()
            setSessionStatusLive(false)
        }
    }, [isAuthenticated, queryClient])
}
