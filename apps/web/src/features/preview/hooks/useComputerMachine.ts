import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { getSharedSocket } from '@/features/generation/api/generation'
import { machineAPI } from '@/features/preview/api/screen'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { machineRefusalOf, type MachineRefusal } from '@/features/preview/lib/computerScreen'
import { ApiError } from '@/shared/api/client'
import { joinSessionRoom } from '@/shared/lib/pageSocket'
import { queryClient } from '@/shared/providers/query-provider'

/** waking: a paused computer resumes (AS1-B); starting: a new computer (AS2-B) */
export type ComputerMachinePhase = 'idle' | 'waking' | 'starting'

/** the session as useSessionMachine keeps it in the query cache */
type CachedSession = { sandboxStatus?: string | null } | null | undefined

const readCachedStatus = (sessionId: string) =>
    (queryClient.getQueryData(['session', sessionId]) as CachedSession)?.sandboxStatus ?? null

const writeCachedStatus = (sessionId: string, sandboxStatus: string | null) => {
    queryClient.setQueryData(['session', sessionId], (old: CachedSession) =>
        old ? { ...old, sandboxStatus } : old
    )
}

const refresh = (sessionId: string) => {
    void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
}

/**
 * The Computer tab's own wake, start and cancel of the session's computer (AS1-B, AS2-B,
 * AS4-A). The session query (useSessionMachine, key ['session', id]) gets STARTING at once,
 * so the tab says so before the worker's SandboxStatus event comes.
 */
export const useComputerMachine = (data: {
    sessionId: string | null | undefined
    machineStatus: MachineStatus
}) => {
    const { sessionId, machineStatus } = data
    const [phase, setPhase] = React.useState<ComputerMachinePhase>('idle')
    const [refusal, setRefusal] = React.useState<MachineRefusal | null>(null)
    const [isCancelling, setIsCancelling] = React.useState(false)
    const [cancelError, setCancelError] = React.useState<string | null>(null)
    // the status before a start, put back when the start is cancelled
    const beforeRef = React.useRef<string | null>(null)
    const seenStartingRef = React.useRef(false)

    // the phase ends when the computer runs, or when it stops starting (failed, cancelled)
    React.useEffect(() => {
        if (phase === 'idle') {
            seenStartingRef.current = false
            return
        }
        if (machineStatus === 'starting') {
            seenStartingRef.current = true
            return
        }
        if (machineStatus === 'ready' || seenStartingRef.current) {
            seenStartingRef.current = false
            setPhase('idle')
        }
    }, [phase, machineStatus])

    // another session: nothing of this one stays
    React.useEffect(() => {
        setPhase('idle')
        setRefusal(null)
        setCancelError(null)
    }, [sessionId])

    // it runs now: why an older start failed is no longer true
    React.useEffect(() => {
        if (machineStatus === 'ready') setRefusal(null)
    }, [machineStatus])

    // the server took the start, then the worker could not do it (every computer is busy, E2B
    // did not answer): the event says why, and useSessionMachine reads the new status
    React.useEffect(() => {
        if (!sessionId) return
        const socket = getSharedSocket()
        const onAgentEvent = (event: { type?: string; error?: unknown } | null) => {
            if (event?.type !== 'SandboxStatus') return
            if (typeof event.error !== 'string' || !event.error) return
            setPhase('idle')
            setRefusal({ kind: 'other', text: event.error })
        }
        const leaveRoom = joinSessionRoom(sessionId)
        socket.on('agent_event', onAgentEvent)
        return () => {
            socket.off('agent_event', onAgentEvent)
            leaveRoom()
        }
    }, [sessionId])

    const run = React.useCallback(
        async (kind: 'wake' | 'start') => {
            if (!sessionId) return
            const nextPhase: ComputerMachinePhase = kind === 'wake' ? 'waking' : 'starting'
            beforeRef.current = readCachedStatus(sessionId)
            setRefusal(null)
            setCancelError(null)
            setPhase(nextPhase)
            try {
                const result =
                    kind === 'wake'
                        ? await workspaceAPI.resume(sessionId)
                        : await machineAPI.start(sessionId)
                writeCachedStatus(sessionId, result?.sandboxStatus ?? 'STARTING')
                if (result?.sandboxStatus === 'RUNNING') setPhase('idle')
            } catch (error) {
                setPhase('idle')
                setRefusal(
                    machineRefusalOf(
                        error,
                        kind === 'wake'
                            ? 'Could not wake the computer.'
                            : 'Could not start the computer.'
                    )
                )
            } finally {
                refresh(sessionId)
            }
        },
        [sessionId]
    )

    const wake = React.useCallback(() => run('wake'), [run])
    const start = React.useCallback(() => run('start'), [run])

    /** AS1-B Cancel: the server stops the start; a server with no such route just stops waiting */
    const cancel = React.useCallback(async () => {
        if (!sessionId) return
        const was = phase
        setIsCancelling(true)
        setCancelError(null)
        try {
            const result = await machineAPI.pause(sessionId)
            if (result?.cancelled) {
                writeCachedStatus(sessionId, was === 'waking' ? 'PAUSED' : beforeRef.current)
            }
            setPhase('idle')
        } catch (error) {
            if (error instanceof ApiError && error.status === 404) {
                setPhase('idle')
            } else {
                setCancelError(
                    error instanceof Error && error.message ? error.message : 'Could not cancel.'
                )
            }
        } finally {
            setIsCancelling(false)
            refresh(sessionId)
        }
    }, [sessionId, phase])

    const clearRefusal = React.useCallback(() => setRefusal(null), [])

    return {
        phase,
        refusal,
        clearRefusal,
        wake,
        start,
        cancel,
        isCancelling,
        cancelError,
    }
}
