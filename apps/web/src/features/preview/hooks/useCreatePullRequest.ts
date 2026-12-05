import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { sessionAPI } from '@/features/sessions/api/session'

/**
 * "Create pull request" on a session whose branch a run pushed: the server opens the pull
 * request on the git host, with no run. The new pull request goes in the store, so the
 * view shows it; a failure gives the server's words in `error`.
 */
export const useCreatePullRequest = (sessionId?: string | null) => {
    const queryClient = useQueryClient()
    const [isPending, setIsPending] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    // the answer for a session the user already left is dropped
    const sessionRef = React.useRef(sessionId)

    React.useEffect(() => {
        sessionRef.current = sessionId
        setError(null)
        setIsPending(false)
    }, [sessionId])

    const create = React.useCallback(async () => {
        if (!sessionId) return
        setIsPending(true)
        setError(null)
        try {
            const res = await sessionAPI.createSessionPullRequest(sessionId)
            if (sessionRef.current !== sessionId) return
            if (res?.pullRequest) useAppStore.getState().setPullRequest(res.pullRequest)
            void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
            void queryClient.invalidateQueries({ queryKey: ['sessions'] })
        } catch (err) {
            if (sessionRef.current !== sessionId) return
            setError(err instanceof Error ? err.message : 'Could not create the pull request.')
        } finally {
            if (sessionRef.current === sessionId) setIsPending(false)
        }
    }, [queryClient, sessionId])

    return { create, isPending, error }
}
