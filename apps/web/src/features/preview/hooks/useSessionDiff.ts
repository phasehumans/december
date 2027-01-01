import React from 'react'

import { useAppStore } from '@/app/store'
import { sessionAPI } from '@/features/sessions/api/session'

// after a write the worker reads the diff again: it takes a second or two. every wait is
// used: the first new diff can be the one of a write just before this one
const READ_AGAIN_WAITS_MS = [700, 1200, 2000, 4000]

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The session's diff for the Editor: read once when nothing read it yet, and again after
 * the Editor wrote a file. `isRead` is true once the first read ended, also when it failed.
 */
export const useSessionDiff = (data: { sessionId?: string; isVisible: boolean }) => {
    const { sessionId, isVisible } = data
    const isMissing = useAppStore((state) => state.gitDiff === null)
    const [isDone, setIsDone] = React.useState(false)
    // each write starts a new wait: an older one stops
    const roundRef = React.useRef(0)
    React.useEffect(
        () => () => {
            roundRef.current += 1
        },
        []
    )

    React.useEffect(() => {
        if (!sessionId || !isVisible || !isMissing || isDone) return
        let isMounted = true
        sessionAPI
            .getSessionDiff(sessionId)
            .then((res) => {
                if (!isMounted) return
                const { gitDiff, setGitDiff } = useAppStore.getState()
                if (gitDiff === null && (res.gitDiff || res.updatedAt)) setGitDiff(res.gitDiff)
            })
            .catch((error: unknown) => {
                // the chat's own edits list the files until a run sends the diff
                console.warn('[Editor] could not read the diff', error)
            })
            .finally(() => {
                if (isMounted) setIsDone(true)
            })
        return () => {
            isMounted = false
        }
    }, [sessionId, isVisible, isMissing, isDone])

    /** runs a write of a file, then waits for the diff that has it */
    const writeThenRead = React.useCallback(
        async <T>(write: () => Promise<T>): Promise<T> => {
            if (!sessionId) return write()
            roundRef.current += 1
            const round = roundRef.current
            const before = sessionAPI.getSessionDiff(sessionId).then(
                (res) => res.updatedAt ?? null,
                () => null
            )
            const result = await write()
            void (async () => {
                let readAt = await before
                for (const ms of READ_AGAIN_WAITS_MS) {
                    await wait(ms)
                    if (roundRef.current !== round) return
                    try {
                        const res = await sessionAPI.getSessionDiff(sessionId)
                        if (roundRef.current !== round) return
                        if (!res.updatedAt || res.updatedAt === readAt) continue
                        readAt = res.updatedAt
                        useAppStore.getState().setGitDiff(res.gitDiff)
                    } catch (error) {
                        console.warn('[Editor] could not read the diff after a write', error)
                    }
                }
            })()
            return result
        },
        [sessionId]
    )

    return { isRead: !isMissing || isDone, writeThenRead }
}
