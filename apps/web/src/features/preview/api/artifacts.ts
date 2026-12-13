import type { SessionArtifactView } from '@december/shared/attachments'

import { API_BASE_URL, ApiError, apiFetch, apiRequest } from '@/shared/api/client'

export type { SessionArtifactView }

const artifactsPath = (sessionId: string) => `/session/${encodeURIComponent(sessionId)}/artifacts`

const contentPath = (sessionId: string, artifactId: string) =>
    `${artifactsPath(sessionId)}/${encodeURIComponent(artifactId)}/content`

/** the plans, screenshots and files of a session, newest first */
const list = async (sessionId: string): Promise<SessionArtifactView[]> => {
    const data = await apiRequest<{ artifacts?: SessionArtifactView[] }>(artifactsPath(sessionId))
    return Array.isArray(data?.artifacts) ? data.artifacts : []
}

/**
 * the bytes of one artifact. the server sends html and svg as plain text, so the blob
 * keeps the server's type: the viewers set the real type where they need it
 */
const contentBlob = async (sessionId: string, artifactId: string): Promise<Blob> => {
    const res = await apiFetch(contentPath(sessionId, artifactId))
    if (!res.ok) {
        let payload: { message?: string } | null
        try {
            payload = await res.json()
        } catch {
            // Intentionally swallowed: an error with no json body still gets a message
            payload = null
        }
        throw new ApiError(
            payload?.message || `Request failed with status ${res.status}`,
            res.status
        )
    }
    return res.blob()
}

/** the link that saves the file (Content-Disposition: attachment) */
const downloadUrl = (sessionId: string, artifactId: string): string =>
    `${API_BASE_URL}${contentPath(sessionId, artifactId)}?download=1`

const remove = (sessionId: string, artifactId: string) =>
    apiRequest<{ deleted: boolean }>(
        `${artifactsPath(sessionId)}/${encodeURIComponent(artifactId)}`,
        { method: 'DELETE' }
    )

/**
 * ONE1-B: opens an HTML artifact in the Chromium of the session's computer. The server
 * answers 409 with words when the screen is not live
 */
const openOnComputer = (sessionId: string, artifactId: string) =>
    apiRequest<unknown>(`${artifactsPath(sessionId)}/${encodeURIComponent(artifactId)}/open`, {
        method: 'POST',
    })

export const artifactsAPI = { list, contentBlob, downloadUrl, remove, openOnComputer }

export const sessionArtifactsKey = (sessionId: string | null | undefined) =>
    ['session-artifacts', sessionId ?? null] as const

export const artifactContentKey = (sessionId: string, artifactId: string) =>
    ['session-artifact-content', sessionId, artifactId] as const
