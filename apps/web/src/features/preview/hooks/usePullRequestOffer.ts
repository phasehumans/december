import { QueryClientContext } from '@tanstack/react-query'
import React from 'react'

import type { SessionPullRequestFields } from '@/features/preview/lib/pullRequestState'

import { useAppStore } from '@/app/store'
import { offeredPushedBranch } from '@/features/preview/lib/pullRequestState'

const noSubscription = () => () => {}

/**
 * The saved session from the query cache (GET /session/:id), without reading it again:
 * the workspace reads it. Works with no query client too (it then has none).
 */
export const useCachedSession = (sessionId?: string | null): SessionPullRequestFields | null => {
    const client = React.useContext(QueryClientContext)
    const subscribe = React.useCallback(
        (listener: () => void) => client?.getQueryCache().subscribe(listener) ?? (() => {}),
        [client]
    )
    const read = () =>
        (sessionId && client
            ? client.getQueryData<SessionPullRequestFields | null>(['session', sessionId])
            : null) ?? null
    return React.useSyncExternalStore(client ? subscribe : noSubscription, read, () => null)
}

/**
 * The branch to offer "Create pull request" for in this session, or null: a branch a run
 * pushed while the session has no real pull request (store or saved session).
 */
export const useOfferedPushedBranch = (sessionId?: string | null): string | null => {
    const stored = useAppStore((state) => state.pullRequest)
    const session = useCachedSession(sessionId)
    return sessionId ? offeredPushedBranch(stored, session) : null
}
