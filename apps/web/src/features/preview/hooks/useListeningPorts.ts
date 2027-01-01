import React from 'react'

import { terminalAPI } from '@/features/preview/api/terminal'

const PORTS_POLL_MS = 5000

/**
 * The ports something listens on now on the session's computer, read every 5 s while
 * `enabled`; null until the first read. The saved app ports only change after a command of
 * the agent, so an app that stops later is still in them (A2-A). `knownKey`: read again at
 * once when the saved ports change
 */
export const useListeningPorts = (
    sessionId: string | null | undefined,
    enabled: boolean,
    knownKey: string
): number[] | null => {
    const [read, setRead] = React.useState<{ sessionId: string; ports: number[] } | null>(null)

    React.useEffect(() => {
        // off: the last read is old when it is on again
        if (!sessionId || !enabled) {
            setRead(null)
            return
        }
        let isCurrent = true
        let timer: number | undefined
        const next = async () => {
            // a browser tab in the background asks nothing of the computer
            if (document.hidden) {
                timer = window.setTimeout(() => void next(), PORTS_POLL_MS)
                return
            }
            try {
                const ports = await terminalAPI.getListeningPorts(sessionId)
                if (!isCurrent) return
                setRead((prev) =>
                    prev?.sessionId === sessionId && prev.ports.join() === ports.join()
                        ? prev
                        : { sessionId, ports }
                )
            } catch (error) {
                // one read that failed says nothing about the app: the last answer stays
                console.warn('[useListeningPorts] could not read the ports', error)
            }
            if (isCurrent) timer = window.setTimeout(() => void next(), PORTS_POLL_MS)
        }
        void next()
        return () => {
            isCurrent = false
            if (timer !== undefined) window.clearTimeout(timer)
        }
    }, [sessionId, enabled, knownKey])

    return read && read.sessionId === sessionId ? read.ports : null
}
