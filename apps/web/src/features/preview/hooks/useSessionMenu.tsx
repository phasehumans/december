import { useQuery, useQueryClient } from '@tanstack/react-query'
import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { SessionInsightsModal } from '@/features/preview/components/SessionInsightsModal'
import { sandboxAPI } from '@/features/profile/api/sandbox'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { sessionAPI } from '@/features/sessions/api/session'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'

export type SessionMenuDialog = 'insights' | 'feedback' | 'report'

/**
 * The actions of a session's ⋯ menu that the desktop menu and the phone sheet share: pin,
 * copy link, new session in the repo, insights, feedback, report, stop and delete. Render
 * `modals` once next to the menu.
 */
export const useSessionMenu = (projectId?: string | null) => {
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const sessionActions = useSessionActions(() => navigate('/'))
    const linksFor = useSessionLinks()
    const [dialog, setDialog] = useState<SessionMenuDialog | null>(null)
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
    const canStop =
        ['PROVISIONING', 'RUNNING'].includes(sessionData?.vmStatus ?? '') ||
        ['STARTING', 'RUNNING'].includes(sessionData?.sandboxStatus ?? '')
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
        const url = `${window.location.origin}/sessions/${projectId}`
        navigator.clipboard.writeText(url).then(
            () => {
                setIsLinkCopied(true)
                setTimeout(() => {
                    setIsLinkCopied(false)
                    onDone?.()
                }, 700)
            },
            (error: unknown) => {
                console.warn('[useSessionMenu] could not copy the session link', error)
            }
        )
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

    const modals = (
        <>
            {sessionActions.modals}
            <SessionInsightsModal
                isOpen={dialog === 'insights'}
                onClose={() => setDialog(null)}
                session={sessionData}
            />
            <ProfileFeedbackModal
                isOpen={dialog === 'feedback' || dialog === 'report'}
                onClose={() => setDialog(null)}
                kind={dialog === 'report' ? 'report' : 'feedback'}
                sessionId={projectId}
            />
        </>
    )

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
        openDialog: setDialog,
        stopSession,
        openDelete,
        modals,
    }
}
