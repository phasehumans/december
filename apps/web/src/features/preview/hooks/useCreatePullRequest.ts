import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { sessionAPI } from '@/features/sessions/api/session'

interface CreateState {
    isPending: boolean
    error: string | null
}

const IDLE: CreateState = { isPending: false, error: null }

// one state for each session, shared by every button (header, chat, phone sheet), so two
// clicks in two places never send two requests
const states = new Map<string, CreateState>()
// how many buttons of each session are on screen; an answer for a session no button
// shows any more is dropped
const mounted = new Map<string, number>()
const listeners = new Set<() => void>()

const setState = (sessionId: string, next: CreateState) => {
    states.set(sessionId, next)
    for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * "Create pull request" on a session whose branch a run pushed: the server opens the pull
 * request on the git host, with no run. The new pull request goes in the store, so the
 * view shows it; a failure gives the server's words in `error`.
 */
export const useCreatePullRequest = (sessionId?: string | null) => {
    const queryClient = useQueryClient()
    const state = React.useSyncExternalStore(
        subscribe,
        () => (sessionId ? (states.get(sessionId) ?? IDLE) : IDLE),
        () => IDLE
    )

    React.useEffect(() => {
        if (!sessionId) return
        mounted.set(sessionId, (mounted.get(sessionId) ?? 0) + 1)
        return () => {
            const left = (mounted.get(sessionId) ?? 1) - 1
            if (left > 0) {
                mounted.set(sessionId, left)
                return
            }
            mounted.delete(sessionId)
            // an old error does not show the next time the session opens
            if (!states.get(sessionId)?.isPending) states.delete(sessionId)
        }
    }, [sessionId])

    const create = React.useCallback(async () => {
        if (!sessionId || states.get(sessionId)?.isPending) return
        setState(sessionId, { isPending: true, error: null })
        try {
            const res = await sessionAPI.createSessionPullRequest(sessionId)
            if (!mounted.has(sessionId)) {
                states.delete(sessionId)
                return
            }
            if (res?.pullRequest) useAppStore.getState().setPullRequest(res.pullRequest)
            setState(sessionId, IDLE)
            void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
            void queryClient.invalidateQueries({ queryKey: ['sessions'] })
        } catch (err) {
            if (!mounted.has(sessionId)) {
                states.delete(sessionId)
                return
            }
            setState(sessionId, {
                isPending: false,
                error: err instanceof Error ? err.message : 'Could not create the pull request.',
            })
        }
    }, [queryClient, sessionId])

    return { create, isPending: state.isPending, error: state.error }
}
