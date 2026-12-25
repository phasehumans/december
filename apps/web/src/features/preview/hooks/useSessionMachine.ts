import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { getSharedSocket } from '@/features/generation/api/generation'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { machineStatusOf } from '@/features/preview/lib/machineStatus'
import { sessionAPI } from '@/features/sessions/api/session'
import { joinSessionRoom } from '@/shared/lib/pageSocket'

/**
 * The session's computer: its state (read again every 3 s while it starts), and Resume,
 * which wakes a paused computer without a prompt.
 */
export const useSessionMachine = (sessionId?: string | null) => {
    const queryClient = useQueryClient()
    const [isResuming, setIsResuming] = React.useState(false)
    const [resumeError, setResumeError] = React.useState<string | null>(null)

    const query = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => (sessionId ? sessionAPI.getSession(sessionId) : null),
        enabled: Boolean(sessionId),
        refetchInterval: (query) => {
            const status = machineStatusOf(query.state.data as any)
            return status === 'starting' ? 3000 : false
        },
    })

    const session = query.data

    const status: MachineStatus = sessionId ? machineStatusOf(session) : 'none'

    // the worker says when the computer pauses, wakes or stops: read the session again
    React.useEffect(() => {
        if (!sessionId) return
        const socket = getSharedSocket()
        const onAgentEvent = (event: { type?: string } | null) => {
            if (event?.type === 'SandboxStatus') {
                void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
            }
        }
        // the events come to the room of the session: the page is in it while this listens
        const leaveRoom = joinSessionRoom(sessionId)
        socket.on('agent_event', onAgentEvent)
        return () => {
            socket.off('agent_event', onAgentEvent)
            leaveRoom()
        }
    }, [sessionId, queryClient])

    const resume = React.useCallback(async () => {
        if (!sessionId) return
        setIsResuming(true)
        setResumeError(null)
        try {
            const result = await workspaceAPI.resume(sessionId)
            queryClient.setQueryData(['session', sessionId], (old: any) =>
                old ? { ...old, sandboxStatus: result?.sandboxStatus ?? 'STARTING' } : old
            )
        } catch (error) {
            setResumeError(error instanceof Error ? error.message : 'Could not resume')
        } finally {
            setIsResuming(false)
            void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
        }
    }, [sessionId, queryClient])

    return { status, session, resume, isResuming, resumeError, query }
}
