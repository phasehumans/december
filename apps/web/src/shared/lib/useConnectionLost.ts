import React from 'react'

import { getPageSocket } from '@/shared/lib/pageSocket'

/** a drop shorter than this shows nothing */
export const CONNECTION_LOST_DELAY_MS = 3000

/** 'network': the browser says it is offline. 'server': the socket of the page is down */
export type ConnectionLost = 'network' | 'server' | null

/**
 * The page has no connection: the browser went offline, or the socket of the page is down.
 * It says so only after the drop has lasted `delayMs`, and until the connection is back (W1).
 */
export const useConnectionLost = (delayMs: number = CONNECTION_LOST_DELAY_MS): ConnectionLost => {
    const [lost, setLost] = React.useState<ConnectionLost>(null)

    React.useEffect(() => {
        const socket = getPageSocket()
        let timer: ReturnType<typeof setTimeout> | null = null
        let isShown = false

        const stopTimer = () => {
            if (timer !== null) clearTimeout(timer)
            timer = null
        }
        const read = (): ConnectionLost => {
            if (navigator.onLine === false) return 'network'
            return socket.connected ? null : 'server'
        }
        const check = () => {
            const now = read()
            if (now === null) {
                stopTimer()
                isShown = false
                setLost(null)
                return
            }
            // shown already: only the cause can change
            if (isShown) return setLost(now)
            // a phone closes the socket of a page in the background: the count starts
            // when the page shows again, so a return to the app does not flash the line
            if (document.visibilityState === 'hidden') return stopTimer()
            if (timer !== null) return
            timer = setTimeout(() => {
                timer = null
                const late = read()
                isShown = late !== null
                setLost(late)
            }, delayMs)
        }

        check()
        socket.on('connect', check)
        socket.on('disconnect', check)
        window.addEventListener('online', check)
        window.addEventListener('offline', check)
        document.addEventListener('visibilitychange', check)
        return () => {
            stopTimer()
            socket.off('connect', check)
            socket.off('disconnect', check)
            window.removeEventListener('online', check)
            window.removeEventListener('offline', check)
            document.removeEventListener('visibilitychange', check)
        }
    }, [delayMs])

    return lost
}
