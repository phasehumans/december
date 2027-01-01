import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { useAppStore } from '@/app/store'
import {
    sessionFilesAPI,
    type SessionFileContent,
    type SessionFileList,
} from '@/features/preview/api/sessionFiles'
import { diffWithoutFile, textWithoutChanges } from '@/features/preview/lib/editorChanges'
import { cleanEditorPath, nameOf } from '@/features/preview/lib/editorFiles'
import { errorText } from '@/shared/lib/apiErrorMessage'

/** an undo that can still be put back */
export interface Undone {
    path: string
    /** the text before the undo */
    before: string
    /** the text after it; null when the file was new and is gone */
    after: string | null
    /** a new file that is gone was a program */
    executable?: boolean
}

/** U-A: takes changes of the session back in one file, and puts them back */
export const useEditorUndo = (data: {
    sessionId?: string
    writeThenRead: <T>(write: () => Promise<T>) => Promise<T>
    /** a new file is gone: its tab closes */
    onDeleted: (path: string) => void
    /** a file that was gone is back */
    onRestored: (path: string) => void
}) => {
    const { sessionId, writeThenRead, onDeleted, onRestored } = data
    const queryClient = useQueryClient()
    const [undone, setUndone] = React.useState<Undone | null>(null)
    const [isBusy, setIsBusy] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    const busyRef = React.useRef(false)
    /** the diff each file was undone from: it stays on screen until the new one comes */
    const usedRef = React.useRef(new Map<string, string>())

    const putText = React.useCallback(
        (path: string, content: string) =>
            queryClient.setQueryData<SessionFileContent>(
                ['session-file', sessionId, path],
                (prev) => ({ ...(prev ?? {}), path, content })
            ),
        [queryClient, sessionId]
    )
    const changeList = React.useCallback(
        (change: (files: string[]) => string[]) => {
            queryClient.setQueryData<SessionFileList>(['session-files', sessionId], (prev) =>
                prev ? { ...prev, files: change(prev.files).sort() } : prev
            )
            void queryClient.invalidateQueries({ queryKey: ['session-files', sessionId] })
        },
        [queryClient, sessionId]
    )

    /** one at a time; what went wrong goes in `error` */
    const run = React.useCallback(async (work: () => Promise<void>, fallback: string) => {
        if (busyRef.current) return
        busyRef.current = true
        setIsBusy(true)
        setError(null)
        try {
            await work()
        } catch (failure) {
            setError(errorText(failure, fallback))
        } finally {
            busyRef.current = false
            setIsBusy(false)
        }
    }, [])

    /** all changes of a file, or one of them by its index */
    const undo = React.useCallback(
        (file: ParsedFileDiff, only?: number) =>
            run(async () => {
                if (!sessionId) return
                const path = cleanEditorPath(file.filePath)
                const late = `${nameOf(path)} changed since. Try again in a moment.`
                if (usedRef.current.get(path) === file.diff) throw new Error(late)
                // the text on the machine, not the one on screen: it may be older
                const now = await sessionFilesAPI.getSessionFile(sessionId, path)
                if (now.binary || now.truncated)
                    throw new Error('This file can not be undone here.')
                if (file.action === 'created') {
                    await writeThenRead(() => sessionFilesAPI.deleteSessionFile(sessionId, path))
                    onDeleted(path)
                    queryClient.removeQueries({ queryKey: ['session-file', sessionId, path] })
                    changeList((files) => files.filter((item) => item !== path))
                    setUndone({
                        path,
                        before: now.content,
                        after: null,
                        executable: file.mode === '100755',
                    })
                } else {
                    const after = textWithoutChanges(now.content, file, only)
                    if (after === null) throw new Error(late)
                    await writeThenRead(() =>
                        sessionFilesAPI.saveSessionFile(sessionId, path, after)
                    )
                    putText(path, after)
                    setUndone({ path, before: now.content, after })
                }
                usedRef.current.set(path, file.diff)
                if (only !== undefined) return
                // the lists follow at once; the diff of the machine comes a moment later
                const { gitDiff, setGitDiff } = useAppStore.getState()
                if (gitDiff) setGitDiff(diffWithoutFile(gitDiff, path))
            }, 'Could not undo the changes.'),
        [changeList, onDeleted, putText, queryClient, run, sessionId, writeThenRead]
    )

    const putBack = React.useCallback(
        () =>
            run(async () => {
                if (!sessionId || !undone) return
                const { path, before, after, executable } = undone
                if (after === null) {
                    await writeThenRead(async () => {
                        try {
                            // refused when a file with this name is there again
                            await sessionFilesAPI.createSessionFile(
                                sessionId,
                                path,
                                before,
                                executable
                            )
                        } catch (failure) {
                            // an answer that got lost: the file is there with its text
                            const now = await sessionFilesAPI
                                .getSessionFile(sessionId, path)
                                .catch(() => null)
                            if (now?.content !== before) throw failure
                        }
                    })
                } else {
                    const now = await sessionFilesAPI.getSessionFile(sessionId, path)
                    if (now.content !== after) {
                        setUndone(null)
                        throw new Error(
                            `${nameOf(path)} changed after the undo, so it stays as it is.`
                        )
                    }
                    await writeThenRead(() =>
                        sessionFilesAPI.saveSessionFile(sessionId, path, before)
                    )
                }
                // the same diff is true again
                usedRef.current.delete(path)
                putText(path, before)
                if (after === null) {
                    changeList((files) => [...files.filter((item) => item !== path), path])
                    onRestored(path)
                }
                setUndone(null)
            }, 'Could not put the changes back.'),
        [changeList, onRestored, putText, run, sessionId, undone, writeThenRead]
    )

    const forget = React.useCallback(() => setUndone(null), [])
    const clearError = React.useCallback(() => setError(null), [])
    return { undo, putBack, undone, forget, isBusy, error, clearError }
}
