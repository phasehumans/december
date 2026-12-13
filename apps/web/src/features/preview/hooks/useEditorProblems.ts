import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { sessionFilesAPI, type SessionCheckProblem } from '@/features/preview/api/sessionFiles'

/** a save starts a check this long after the last save (LS2-A) */
export const CHECK_DELAY_MS = 1500

/** the last check of a session, kept while the session's page is open */
export interface EditorCheckResult {
    problems: SessionCheckProblem[]
    /** the checks that ran; empty when the project has none */
    ran: string[]
    truncated: boolean
    /** the route failed: one grey line in the panel */
    error: string | null
    /** a new number on each finished check */
    checkedAt: number
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

const checkKey = (sessionId?: string) => ['session-check', sessionId] as const

/**
 * LS2-A: the project's own checks (typecheck, lint) in the machine. A save asks for one
 * 1.5 s later; one runs at a time, and a save during a run makes one more run after it.
 * The result is kept per session.
 */
export const useEditorProblems = (data: { sessionId?: string; isReady: boolean }) => {
    const { sessionId, isReady } = data
    const queryClient = useQueryClient()
    const [isRunning, setIsRunning] = React.useState(false)
    const runningRef = React.useRef(false)
    const pendingRef = React.useRef(false)
    const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const isReadyRef = React.useRef(isReady)
    isReadyRef.current = isReady

    // the result lives in the query cache: it is only ever set here, never read from the server
    const resultQuery = useQuery<EditorCheckResult | null>({
        queryKey: checkKey(sessionId),
        queryFn: () => null,
        enabled: false,
        staleTime: Infinity,
        gcTime: Infinity,
    })
    const result = resultQuery.data ?? null

    const runCheck = React.useCallback(async () => {
        if (!sessionId || !isReadyRef.current) return
        if (runningRef.current) {
            pendingRef.current = true
            return
        }
        runningRef.current = true
        setIsRunning(true)
        try {
            const check = await sessionFilesAPI.checkSession(sessionId)
            queryClient.setQueryData<EditorCheckResult>(checkKey(sessionId), {
                problems: check.problems,
                ran: check.ran,
                truncated: check.truncated,
                error: null,
                checkedAt: Date.now(),
            })
        } catch (error) {
            queryClient.setQueryData<EditorCheckResult>(checkKey(sessionId), (prev) => ({
                problems: prev?.problems ?? [],
                ran: prev?.ran ?? [],
                truncated: prev?.truncated ?? false,
                error: errorText(error, 'Could not run the check.'),
                checkedAt: Date.now(),
            }))
        } finally {
            runningRef.current = false
            setIsRunning(false)
            if (pendingRef.current) {
                pendingRef.current = false
                void runCheck()
            }
        }
    }, [queryClient, sessionId])

    /** after a save: a check 1.5 s after the last save */
    const scheduleCheck = React.useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
            timerRef.current = null
            void runCheck()
        }, CHECK_DELAY_MS)
    }, [runCheck])

    React.useEffect(
        () => () => {
            if (timerRef.current) clearTimeout(timerRef.current)
        },
        []
    )

    return { result, isRunning, runCheck, scheduleCheck }
}
