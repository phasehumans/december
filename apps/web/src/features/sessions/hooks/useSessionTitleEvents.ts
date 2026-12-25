import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { getSharedSocket } from '@/features/generation/api/generation'
import { readSessionTitleEvent, withSessionTitle } from '@/features/sessions/lib/sessionTitle'
import { joinSessionRoom } from '@/shared/lib/pageSocket'

/**
 * The open session's title follows the worker: when the first run starts it swaps the title cut
 * from the prompt for a short model-written one, and the header and lists show it at once.
 * The caches are changed here, not read again: the server clears its list cache on the same
 * event, so a read now could still get the old title.
 */
export const useSessionTitleEvents = (sessionId?: string | null) => {
    const queryClient = useQueryClient()

    React.useEffect(() => {
        if (!sessionId) return
        const socket = getSharedSocket()
        const onAgentEvent = (event: unknown) => {
            const title = readSessionTitleEvent(event, sessionId)
            if (!title) return
            queryClient.setQueryData(['session', sessionId], (old: any) =>
                old ? { ...old, title, titleSource: 'AUTO' } : old
            )
            queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) =>
                withSessionTitle(old, sessionId, title)
            )
            const state = useAppStore.getState()
            if (state.activeProjectId === sessionId) state.setActiveProjectName(title)
        }
        // the events come to the room of the session: the page is in it while this listens
        const leaveRoom = joinSessionRoom(sessionId)
        socket.on('agent_event', onAgentEvent)
        return () => {
            socket.off('agent_event', onAgentEvent)
            leaveRoom()
        }
    }, [sessionId, queryClient])
}
