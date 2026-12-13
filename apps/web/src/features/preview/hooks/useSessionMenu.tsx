import { useQuery, useQueryClient } from '@tanstack/react-query'
import React, { useState } from 'react'

import { sandboxAPI } from '@/features/profile/api/sandbox'
import { sessionAPI } from '@/features/sessions/api/session'
import {
    LINK_COPIED_MS,
    useSessionActions,
    type SessionDialogKind,
} from '@/features/sessions/hooks/useSessionActions'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'
import { canStopSession } from '@/features/sessions/lib/stopSessions'
import { NEW_SESSION_REQUEST_EVENT } from '@/shared/lib/appEvents'

export type SessionMenuDialog = SessionDialogKind

/**
 * The actions of a session's ⋯ menu that the desktop menu and the phone sheet share: pin,
 * copy link, new session in the repo, insights, feedback, report, stop and delete. Render
 * `modals` once next to the menu.
 */
export const useSessionMenu = (projectId?: string | null) => {
    const queryClient = useQueryClient()
    // archiving or deleting the open session lands on home through the app's new session
    // step, like the sidebar: a bare navigate let the link of the gone session be looked up
    const sessionActions = useSessionActions(() =>
        window.dispatchEvent(new CustomEvent(NEW_SESSION_REQUEST_EVENT))
    )
    const linksFor = useSessionLinks()
    const [isLinkCopied, setIsLinkCopied] = useState(false)
    const [stopError, setStopError] = useState<string | null>(null)

    const { data: sessionData } = useQuery({
        queryKey: ['session', projectId],
        queryFn: () => (projectId ? sessionAPI.getSession(projectId) : null),
        enabled: Boolean(projectId),
        staleTime: 5000,
    })

    const isArchived = Boolean((sessionData as { isArchived?: boolean } | null)?.isArchived)
    // GET /session/:id sends the row: pinnedAt, not isPinned
    const isPinned = Boolean(sessionData?.pinnedAt ?? sessionData?.isPinned)
    // the agent works or the sandbox (Computer) is up: Stop session pauses both
    const canStop = sessionData ? canStopSession(sessionData) : false
    const onNewInRepo = sessionData ? linksFor(sessionData).onNewInRepo : undefined

    const refresh = React.useCallback(() => {
        if (!projectId) return
        void queryClient.invalidateQueries({ queryKey: ['session', projectId] })
        void queryClient.invalidateQueries({ queryKey: ['sessions'] })
    }, [projectId, queryClient])

    /** the run state changes on its own: read the session again when the menu opens */
    const onMenuOpen = () => {
        if (projectId) void queryClient.invalidateQueries({ queryKey: ['session', projectId] })
        setStopError(null)
    }

    const togglePin = () => {
        if (sessionData) sessionActions.togglePin({ ...sessionData, isPinned })
    }

    /** copies /sessions/<id>; `onDone` runs once "Link copied" has shown */
    const copyLink = (onDone?: () => void) => {
        if (!projectId) return
        void sessionActions.copyLink(projectId).then((copied) => {
            if (!copied) return
            setIsLinkCopied(true)
            setTimeout(() => {
                setIsLinkCopied(false)
                onDone?.()
            }, LINK_COPIED_MS)
        })
    }

    const openDialog = (kind: SessionMenuDialog) => {
        if (projectId) sessionActions.openDialog(kind, projectId, sessionData ?? null)
    }

    /** ends the agent run and pauses the sandbox; the next prompt resumes it. true when done */
    const stopSession = async (): Promise<boolean> => {
        if (!projectId) return false
        try {
            await sandboxAPI.stop(projectId)
            return true
        } catch (error) {
            setStopError(error instanceof Error ? error.message : 'Could not stop the session.')
            return false
        } finally {
            refresh()
            // the worker pauses the sandbox a moment later
            setTimeout(refresh, 2000)
        }
    }

    const openDelete = () => {
        if (sessionData) sessionActions.openDelete(sessionData)
    }

    const modals = sessionActions.modals

    return {
        sessionData,
        isArchived,
        isPinned,
        canStop,
        onNewInRepo,
        isLinkCopied,
        stopError,
        onMenuOpen,
        togglePin,
        copyLink,
        openDialog,
        stopSession,
        openDelete,
        modals,
    }
}
