import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { type OpenSessionDialog, type SessionDialogKind } from './useCopySessionLink'

import type { BackendSession } from '@/features/sessions/api/session'

import { SessionInsightsModal } from '@/features/preview/components/SessionInsightsModal'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { sessionAPI } from '@/features/sessions/api/session'

export {
    LINK_COPIED_MS,
    copySessionLink,
    useCopySessionLink,
    type OpenSessionDialog,
    type SessionDialogKind,
} from './useCopySessionLink'

interface SessionDialog {
    kind: SessionDialogKind
    sessionId: string
    /** the list row, shown in the insights until the full session is read */
    session: BackendSession | null
}

/**
 * Session insights, Give feedback and Report session for any list of sessions. Render
 * `modals` once next to the list.
 */
export const useSessionDialogs = () => {
    const [dialog, setDialog] = React.useState<SessionDialog | null>(null)

    // the insights need the whole session (repository owner, model); a list row may not have it
    const insightsId = dialog?.kind === 'insights' ? dialog.sessionId : null
    const { data: fullSession } = useQuery({
        queryKey: ['session', insightsId],
        queryFn: () => (insightsId ? sessionAPI.getSession(insightsId) : null),
        enabled: Boolean(insightsId),
        staleTime: 5000,
    })

    const openDialog: OpenSessionDialog = (kind, sessionId, session = null) =>
        setDialog({ kind, sessionId, session })

    const modals = (
        <>
            <SessionInsightsModal
                isOpen={dialog?.kind === 'insights'}
                onClose={() => setDialog(null)}
                session={fullSession ?? dialog?.session}
            />
            <ProfileFeedbackModal
                isOpen={dialog?.kind === 'feedback' || dialog?.kind === 'report'}
                onClose={() => setDialog(null)}
                kind={dialog?.kind === 'report' ? 'report' : 'feedback'}
                sessionId={dialog?.sessionId}
            />
        </>
    )

    return { openDialog, modals }
}
