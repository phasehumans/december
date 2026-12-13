import React from 'react'

import { useAppStore } from '@/app/store'
import { sessionAPI } from '@/features/sessions/api/session'
import { API_BASE_URL } from '@/shared/api/client'

/** the iframe link of one port, from the link the server gave for the main port */
export const previewUrlForPort = (
    sessionId: string,
    base: string | null | undefined,
    port: number
): string => {
    const path =
        base && /\/preview\/\d+/.test(base)
            ? base.replace(/\/preview\/\d+/, `/preview/${port}`)
            : `/api/v1/sessions/${encodeURIComponent(sessionId)}/preview/${port}`
    if (/^https?:\/\//.test(path)) return path
    try {
        return new URL(path, API_BASE_URL).toString()
    } catch {
        // Intentionally swallowed: a relative base url keeps the path as it is
        return path
    }
}

/**
 * The ports of the session's app (B1): read once when the workspace opens, so the preview
 * link is back after a reload; the live PreviewPortDetected event keeps it fresh after that.
 * `apps` (G4): every port the read saw, with running false for one that stopped listening
 */
export const usePreviewPorts = (sessionId: string | null | undefined) => {
    const previewPorts = useAppStore((state) => state.previewPorts)
    const setPreviewPorts = useAppStore((state) => state.setPreviewPorts)
    const [apps, setApps] = React.useState<{ sessionId: string; list: unknown[] } | null>(null)

    React.useEffect(() => {
        if (!sessionId) return
        let isCurrent = true
        sessionAPI
            .getSessionPreviewPort(sessionId)
            .then((res) => {
                if (!isCurrent) return
                const list = (res as { apps?: unknown }).apps
                setApps({ sessionId, list: Array.isArray(list) ? list : [] })
                setPreviewPorts({
                    sessionId,
                    port: res.port ?? null,
                    ports: Array.isArray(res.ports) ? res.ports : [],
                    previewUrl: res.previewUrl ?? null,
                })
            })
            .catch((error: unknown) => {
                console.warn('[usePreviewPorts] could not read the preview port', error)
            })
        return () => {
            isCurrent = false
        }
    }, [sessionId, setPreviewPorts])

    return {
        ports: previewPorts && previewPorts.sessionId === sessionId ? previewPorts : null,
        apps: apps && apps.sessionId === sessionId ? apps.list : [],
    }
}
