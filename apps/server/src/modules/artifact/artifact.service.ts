import { toSessionArtifactView } from '@december/shared'

import { AppError } from '../../shared/appError'
import { deleteObject, deletePrefix, getBinaryFile } from '../../shared/project-storage'

import { artifactRepository } from './artifact.repository'
import { artifactPrefix, servedContentType } from './artifact.utils'

import type {
    ArtifactContent,
    DeleteSessionArtifacts,
    GetArtifactContent,
    ListArtifacts,
    RemoveArtifact,
} from './artifact.types'
import type { SessionArtifactView } from '@december/shared'

/** the screenshots and shared files of a session of the user, newest first */
const listArtifacts = async (data: ListArtifacts): Promise<SessionArtifactView[]> => {
    const { userId, sessionId } = data

    const session = await artifactRepository.findOwnedSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)

    const rows = await artifactRepository.findBySession(sessionId)
    return rows.map(toSessionArtifactView)
}

/** the stored bytes of one artifact, with the type the API may send them as */
const getArtifactContent = async (data: GetArtifactContent): Promise<ArtifactContent> => {
    const { userId, sessionId, artifactId } = data

    const artifact = await artifactRepository.findOwnedArtifact({ sessionId, userId, artifactId })
    if (!artifact) throw new AppError('Artifact not found', 404)

    const file = await getBinaryFile(artifact.fileKey)
    if (!file) throw new AppError('Artifact not found', 404)

    return {
        name: artifact.name,
        contentType: servedContentType(artifact.contentType),
        body: file.body,
    }
}

/** removes the stored bytes, then the row. a failed removal of the bytes keeps the row */
const removeArtifact = async (data: RemoveArtifact) => {
    const { userId, sessionId, artifactId } = data

    const artifact = await artifactRepository.findOwnedArtifact({ sessionId, userId, artifactId })
    if (!artifact) throw new AppError('Artifact not found', 404)

    await deleteObject(artifact.fileKey)
    await artifactRepository.deleteArtifact({ sessionId, artifactId })
}

/**
 * Removes the stored artifacts of sessions that are deleted. The rows go with the session.
 * It never fails the delete: the session wipe job removes the same prefix again.
 */
const deleteSessionArtifacts = async (data: DeleteSessionArtifacts) => {
    const { sessionIds } = data
    for (const sessionId of sessionIds) {
        await deletePrefix(artifactPrefix(sessionId)).catch((error: unknown) => {
            console.warn(
                `[Artifact] could not remove the artifacts of session ${sessionId}:`,
                error
            )
        })
    }
}

export const artifactService = {
    listArtifacts,
    getArtifactContent,
    removeArtifact,
    deleteSessionArtifacts,
}
