import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import React from 'react'

import { useAppStore } from '@/app/store'
import { latestPlan, planProgress, type PlanProgress } from '@/features/chat/lib/agentPlan'
import { getSharedSocket } from '@/features/generation/api/generation'
import {
    artifactContentKey,
    artifactsAPI,
    sessionArtifactsKey,
    type SessionArtifactView,
} from '@/features/preview/api/artifacts'
import { artifactTargetOfSearch, artifactViewer } from '@/features/preview/lib/artifacts'
import { requestWorkspaceArtifact } from '@/features/preview/lib/workspaceTabRequest'
import { joinSessionRoom } from '@/shared/lib/pageSocket'

interface ArtifactSharedEvent {
    type?: string
    sessionId?: string
    artifact?: SessionArtifactView
    data?: { sessionId?: string; artifact?: SessionArtifactView }
}

/** the artifact an `ArtifactShared` agent event carries, with the session it names */
const sharedArtifactOf = (event: ArtifactSharedEvent | null) => {
    if (event?.type !== 'ArtifactShared') return null
    const artifact = event.artifact ?? event.data?.artifact
    const sessionId = event.sessionId ?? event.data?.sessionId
    return { artifact: artifact?.id ? artifact : null, sessionId: sessionId ?? null }
}

/**
 * A new artifact goes on top of the session's list at once (S1-A), then the list is read
 * again. A picture starts loading now, so its row's thumbnail is not empty for long (S3-A).
 */
export const addSharedArtifact = (
    queryClient: QueryClient,
    sessionId: string,
    artifact: SessionArtifactView
) => {
    queryClient.setQueryData<SessionArtifactView[]>(sessionArtifactsKey(sessionId), (old) =>
        old?.some((item) => item.id === artifact.id) ? old : [artifact, ...(old ?? [])]
    )
    const viewer = artifactViewer(artifact)
    if (viewer === 'image' || viewer === 'svg') {
        void queryClient.prefetchQuery({
            queryKey: artifactContentKey(sessionId, artifact.id),
            queryFn: () => artifactsAPI.contentBlob(sessionId, artifact.id),
            staleTime: Infinity,
        })
    }
    void queryClient.invalidateQueries({ queryKey: sessionArtifactsKey(sessionId) })
}

/**
 * The artifacts of a session, newest first. A new one the agent shares (the
 * `ArtifactShared` event) goes on top at once, then the list is read again.
 */
export const useSessionArtifacts = (sessionId?: string | null) => {
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: sessionArtifactsKey(sessionId),
        queryFn: () => (sessionId ? artifactsAPI.list(sessionId) : []),
        enabled: Boolean(sessionId),
        staleTime: 30_000,
        retry: 1,
    })

    React.useEffect(() => {
        if (!sessionId) return
        const socket = getSharedSocket()
        const onAgentEvent = (event: ArtifactSharedEvent | null) => {
            const shared = sharedArtifactOf(event)
            if (!shared) return
            // the socket stays in the rooms of sessions opened before
            if (shared.sessionId && shared.sessionId !== sessionId) return
            if (shared.artifact) {
                addSharedArtifact(queryClient, sessionId, shared.artifact)
                return
            }
            void queryClient.invalidateQueries({ queryKey: sessionArtifactsKey(sessionId) })
        }
        // the events come to the room of the session: the page is in it while this listens
        const leaveRoom = joinSessionRoom(sessionId)
        socket.on('agent_event', onAgentEvent)
        return () => {
            socket.off('agent_event', onAgentEvent)
            leaveRoom()
        }
    }, [sessionId, queryClient])

    return query
}

/**
 * A copied artifact link (`?tab=artifacts&artifact=<id>`) opens the Artifacts tab on that
 * artifact, on the desktop and the phone. The session page only opens for its owner, and
 * the list only answers the owner.
 */
export const useOpenArtifactFromLink = (sessionId?: string | null) => {
    React.useEffect(() => {
        if (!sessionId) return
        const target = artifactTargetOfSearch(window.location.search)
        if (!target) return
        requestWorkspaceArtifact(target.artifactId ? target : undefined)
    }, [sessionId])
}

/** the session's plan: the last update_plan call in the chat */
export const useSessionPlan = (): PlanProgress | null => {
    const messages = useAppStore((state) => state.messages)
    return React.useMemo(() => planProgress(latestPlan(messages)), [messages])
}

/**
 * the quiet count after the Artifacts label, on the desktop and the phone: the artifacts,
 * not the plan. the tab itself always shows
 */
export const useArtifactsCount = (sessionId?: string | null): number => {
    const { data } = useSessionArtifacts(sessionId)
    return sessionId ? (data?.length ?? 0) : 0
}
