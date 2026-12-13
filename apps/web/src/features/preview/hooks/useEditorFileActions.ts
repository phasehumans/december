import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import {
    sessionFilesAPI,
    type SessionFileContent,
    type SessionFileList,
} from '@/features/preview/api/sessionFiles'
import { cleanEditorPath } from '@/features/preview/lib/editorFiles'

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/**
 * New file, Rename and Delete of the Explorer (I7). Each writes on the session machine,
 * then puts the change in the file list and the file's text at once and reads the list
 * again. Each gives back the error to show, or null when it worked.
 */
export const useEditorFileActions = (data: {
    sessionId?: string
    onCreated: (path: string) => void
    onRenamed: (from: string, to: string) => void
    onDeleted: (path: string) => void
}) => {
    const { sessionId, onCreated, onRenamed, onDeleted } = data
    const queryClient = useQueryClient()

    const updateList = React.useCallback(
        (change: (files: string[]) => string[]) => {
            queryClient.setQueryData<SessionFileList>(['session-files', sessionId], (prev) =>
                prev ? { ...prev, files: change(prev.files).sort() } : prev
            )
            void queryClient.invalidateQueries({ queryKey: ['session-files', sessionId] })
        },
        [queryClient, sessionId]
    )

    const createFile = React.useCallback(
        async (path: string): Promise<string | null> => {
            if (!sessionId) return 'No session.'
            const clean = cleanEditorPath(path)
            try {
                await sessionFilesAPI.createSessionFile(sessionId, clean)
            } catch (error) {
                return errorText(error, 'Could not make the file.')
            }
            queryClient.setQueryData<SessionFileContent>(['session-file', sessionId, clean], {
                path: clean,
                content: '',
                size: 0,
            })
            updateList((files) => [...files.filter((file) => file !== clean), clean])
            onCreated(clean)
            return null
        },
        [onCreated, queryClient, sessionId, updateList]
    )

    const renameFile = React.useCallback(
        async (from: string, to: string): Promise<string | null> => {
            if (!sessionId) return 'No session.'
            const cleanFrom = cleanEditorPath(from)
            const cleanTo = cleanEditorPath(to)
            try {
                await sessionFilesAPI.renameSessionFile(sessionId, cleanFrom, cleanTo)
            } catch (error) {
                return errorText(error, 'Could not rename the file.')
            }
            const text = queryClient.getQueryData<SessionFileContent>([
                'session-file',
                sessionId,
                cleanFrom,
            ])
            if (text) {
                queryClient.setQueryData<SessionFileContent>(['session-file', sessionId, cleanTo], {
                    ...text,
                    path: cleanTo,
                })
            }
            // the tab moves to the new path first, so nothing reads the old one again
            onRenamed(cleanFrom, cleanTo)
            queryClient.removeQueries({ queryKey: ['session-file', sessionId, cleanFrom] })
            updateList((files) => [...files.filter((file) => file !== cleanFrom), cleanTo])
            return null
        },
        [onRenamed, queryClient, sessionId, updateList]
    )

    const deleteFile = React.useCallback(
        async (path: string): Promise<string | null> => {
            if (!sessionId) return 'No session.'
            const clean = cleanEditorPath(path)
            try {
                await sessionFilesAPI.deleteSessionFile(sessionId, clean)
            } catch (error) {
                return errorText(error, 'Could not delete the file.')
            }
            onDeleted(clean)
            queryClient.removeQueries({ queryKey: ['session-file', sessionId, clean] })
            updateList((files) => files.filter((file) => file !== clean))
            return null
        },
        [onDeleted, queryClient, sessionId, updateList]
    )

    return { createFile, renameFile, deleteFile }
}
