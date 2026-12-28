import { useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'

import { useAppStore } from '@/app/store'
import { getViewForPath, toProjectSlug, type ViewState } from '@/app/types'
import { lastStreamSeq } from '@/features/chat/lib/runReplay'
import { mapBackendMessageToUIMessage } from '@/features/chat/utils'
import { generationAPI, getSharedSocket } from '@/features/generation/api/generation'
import { sessionAPI } from '@/features/sessions/api/session'
import { isSessionWorking } from '@/features/sessions/lib/runState'
import { takeSessionDetail } from '@/features/sessions/lib/sessionDetailCache'
import { FOLLOW_RUN_EVENT, type FollowRunDetail } from '@/shared/lib/appEvents'
import { joinSessionRoom } from '@/shared/lib/pageSocket'

/**
 * a tapped session that opens faster than this keeps the page and its address until it is
 * ready, so the screen does not blink. after it the loader shows, and the address is the
 * session's
 */
export const OPEN_LOADER_DELAY_MS = 300

export const useSessionController = (
    view: ViewState,
    abortGenerationRequest: () => void,
    resetGenerationRefs: () => void,
    outputOriginViewRef: React.MutableRefObject<ViewState>
) => {
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const location = useLocation()

    // one shallow selector: this re-renders when one of these changes, not on every store

    // write (each streamed frame wrote the store and re-rendered the whole app)

    const {
        activeProjectId,

        activeProjectName,

        activeProjectVersionId,

        setActiveProjectId,

        setActiveProjectName,

        setProjectVersions,

        setActiveProjectVersionId,

        setProjectLoadError,

        setMessages,

        replaceGeneratedOutput,

        setGenerationPhase,

        setActiveOperation,

        setIsMobileSidebarOpen,

        setIsProjectOpening,

        isGenerating,

        setIsGenerating,

        isAuthenticated,

        setShowAuthModal,

        setImportState,

        resetGeneratedOutput,

        setPreviewSession,

        setPreviewSessionError,
    } = useAppStore(
        useShallow((s) => ({
            activeProjectId: s.activeProjectId,

            activeProjectName: s.activeProjectName,

            activeProjectVersionId: s.activeProjectVersionId,

            setActiveProjectId: s.setActiveProjectId,

            setActiveProjectName: s.setActiveProjectName,

            setProjectVersions: s.setProjectVersions,

            setActiveProjectVersionId: s.setActiveProjectVersionId,

            setProjectLoadError: s.setProjectLoadError,

            setMessages: s.setMessages,

            replaceGeneratedOutput: s.replaceGeneratedOutput,

            setGenerationPhase: s.setGenerationPhase,

            setActiveOperation: s.setActiveOperation,

            setIsMobileSidebarOpen: s.setIsMobileSidebarOpen,

            setIsProjectOpening: s.setIsProjectOpening,

            isGenerating: s.isGenerating,

            setIsGenerating: s.setIsGenerating,

            isAuthenticated: s.isAuthenticated,

            setShowAuthModal: s.setShowAuthModal,

            setImportState: s.setImportState,

            resetGeneratedOutput: s.resetGeneratedOutput,

            setPreviewSession: s.setPreviewSession,

            setPreviewSessionError: s.setPreviewSessionError,
        }))
    )

    const lastAutoFixSignatureRef = React.useRef<string | null>(null)
    // the listener that follows a run already working when its session opens: dropped
    // when another session (or this one again) opens, so listeners do not pile up
    const followRunAbortRef = React.useRef<AbortController | null>(null)

    // the session on its way, and the address it opens from. leaving that address (back, New)
    // drops it: without this a slow session opened by itself later (B2-A)
    const openingRef = React.useRef<{ path: string } | null>(null)
    React.useEffect(() => {
        const opening = openingRef.current
        // the real address: the router's one can still be on its way
        if (!opening || window.location.pathname === opening.path) return
        openingRef.current = null
        setIsProjectOpening(false)
    }, [location, setIsProjectOpening])

    const requireAuthOr = React.useCallback(
        (action: () => void) => {
            if (!isAuthenticated) {
                setShowAuthModal(true)
                return
            }
            action()
        },
        [isAuthenticated, setShowAuthModal]
    )

    const hydrateProjectDetail = React.useCallback(
        (detail: any) => {
            const projectOrSession = detail.project || detail.session
            const projectId = projectOrSession?.id
            const projectName = projectOrSession?.name || projectOrSession?.title || 'Session'
            const versions = detail.versions || []
            const selectedVersionId = detail.selectedVersionId || null

            if (!projectId) {
                console.error('[Session] Invalid session or project detail structure:', detail)
                return
            }

            // read before the store changes: true when this session is the one already open
            const wasOpen = useAppStore.getState().activeProjectId === projectId
            if (!wasOpen) {
                // the diff, the files, the screen and the preview in the store belong to the
                // session open before: dropped, so the tabs read the ones of this session
                resetGeneratedOutput()
                setPreviewSession(null)
                setPreviewSessionError(null)
            }
            setActiveProjectId(projectId)
            setActiveProjectName(projectName)
            setProjectVersions(versions)
            setActiveProjectVersionId(selectedVersionId)
            setProjectLoadError(null)

            const rawMessages = detail.chatMessages || []
            const uiMessages = rawMessages.map(mapBackendMessageToUIMessage)
            const activeVersionSummary = detail.activeVersion?.summary
            if (activeVersionSummary) {
                const lastAssistantIdx = [...uiMessages]
                    .reverse()
                    .findIndex((m) => m.role === 'assistant')
                if (lastAssistantIdx !== -1) {
                    const idx = uiMessages.length - 1 - lastAssistantIdx
                    if (uiMessages[idx]) {
                        uiMessages[idx].summary = activeVersionSummary
                    }
                }
            }
            setMessages(uiMessages)

            replaceGeneratedOutput(detail.generatedFiles || {})
            const vmStatus =
                projectOrSession?.vmStatus ||
                detail.session?.vmStatus ||
                (detail.project as any)?.vmStatus

            // R5: the run mark says a run is queued or works, also before the worker saved
            // a status (a reload while the run waits in the queue)
            const isRunActive =
                projectOrSession?.isRunActive === true || detail.session?.isRunActive === true

            followRunAbortRef.current?.abort()
            followRunAbortRef.current = null
            if (isSessionWorking({ vmStatus }) || isRunActive) {
                setIsGenerating(true)
                setGenerationPhase('building')
                setActiveOperation('build')
                // S1-A: the chat follows the run the way it shows a run it started: every
                // step, line and plan change, starting with the turn in progress (S2-A)
                const followed = !window.dispatchEvent(
                    new CustomEvent<FollowRunDetail>(FOLLOW_RUN_EVENT, {
                        detail: { sessionId: projectId, replayAfter: lastStreamSeq(uiMessages) },
                        cancelable: true,
                    })
                )
                // no chat on screen to follow it: only the end of the run is watched
                if (!followed) {
                    const followRun = new AbortController()
                    followRunAbortRef.current = followRun
                    // the run state in the store is the one of the session on screen
                    const isOnScreen = () => useAppStore.getState().activeProjectId === projectId
                    void generationAPI
                        .listenToSessionStream(
                            projectId,
                            (event) => {
                                if (event.type === 'AgentEnd') {
                                    void queryClient.invalidateQueries({ queryKey: ['sessions'] })
                                    void queryClient.invalidateQueries({
                                        queryKey: ['session', projectId],
                                    })
                                    if (!isOnScreen()) return
                                    setIsGenerating(false)
                                    setGenerationPhase('done')
                                    setActiveOperation(null)
                                } else if (event.type === 'AgentError') {
                                    void queryClient.invalidateQueries({ queryKey: ['sessions'] })
                                    if (!isOnScreen()) return
                                    setIsGenerating(false)
                                    setGenerationPhase(null)
                                    setActiveOperation(null)
                                }
                            },
                            followRun.signal
                        )
                        .catch(() => {
                            // Intentionally swallowed: background stream listener fallback
                        })
                }
            } else {
                setGenerationPhase(null)
                setIsGenerating(false)
                setActiveOperation(null)
            }

            lastAutoFixSignatureRef.current = null
            // a session opened from another page, or from another session, gets its own
            // history entry, so a back swipe returns there. on this session's own link (a
            // deep link by id, a rename, a refresh) the url is only renamed
            const slug = toProjectSlug(projectName)
            const pathname = window.location.pathname
            const pathSlug = pathname.split('/').filter(Boolean).pop() ?? ''
            const isOnOwnPath =
                getViewForPath(pathname) === 'project' &&
                (wasOpen || pathSlug === projectId || pathSlug === slug)
            navigate(`/sessions/${slug}`, { replace: isOnOwnPath })
        },
        [
            navigate,
            queryClient,
            replaceGeneratedOutput,
            resetGeneratedOutput,
            setPreviewSession,
            setPreviewSessionError,
            setActiveProjectId,
            setActiveProjectName,
            setProjectVersions,
            setActiveProjectVersionId,
            setProjectLoadError,
            setMessages,
            setGenerationPhase,
            setIsGenerating,
            setActiveOperation,
        ]
    )

    // the page is in the room of the open session, with a run or without: the events that
    // come after the stream of a run (RunClosed, a pull request), and the parts of the page
    // that only listen (the computer's state, the title, artifacts) need it
    React.useEffect(() => {
        if (!activeProjectId) return
        return joinSessionRoom(activeProjectId)
    }, [activeProjectId])

    React.useEffect(() => {
        if (!activeProjectId) return

        const socket = getSharedSocket()
        const handleReconnect = async () => {
            // another session is opening: this one is on its way out
            if (openingRef.current) return
            try {
                const refreshedDetail = await sessionAPI.getSessionDetail(activeProjectId)
                if (refreshedDetail && !openingRef.current) {
                    hydrateProjectDetail(refreshedDetail)
                }
            } catch {
                // Intentionally swallowed: Reconnect sync fallback
            }
        }

        socket.io.on('reconnect', handleReconnect)
        return () => {
            socket.io.off('reconnect', handleReconnect)
        }
    }, [activeProjectId, hydrateProjectDetail])

    const openProject = React.useCallback(
        async ({
            projectId,
            versionId,
            originView,
            abortActiveGeneration = false,
            isTap = false,
        }: {
            projectId: string
            versionId?: string | null
            originView?: ViewState
            abortActiveGeneration?: boolean
            /** opened from a row: a slow open sets the address before the session is here */
            isTap?: boolean
        }) => {
            const isOtherSession = useAppStore.getState().activeProjectId !== projectId
            const stopGeneration = () => {
                abortGenerationRequest()
                setIsGenerating(false)
                resetGenerationRefs()
            }
            if (abortActiveGeneration) stopGeneration()

            setIsMobileSidebarOpen(false)
            setIsProjectOpening(true)
            setProjectLoadError(null)

            const opening = { path: window.location.pathname }
            openingRef.current = opening
            /** true when the user left, or another session opens: this one must not show */
            const isDropped = () => {
                if (openingRef.current !== opening) return true
                if (window.location.pathname === opening.path) return false
                openingRef.current = null
                setIsProjectOpening(false)
                return true
            }
            let hasOwnEntry = false
            const addressTimer =
                isTap && isOtherSession
                    ? setTimeout(() => {
                          if (isDropped()) return
                          hasOwnEntry = true
                          navigate(`/sessions/${projectId}`)
                          opening.path = window.location.pathname
                      }, OPEN_LOADER_DELAY_MS)
                    : undefined

            try {
                // a row prefetched it on hover or press (P1): then it opens without a wait
                const detail = await takeSessionDetail(queryClient, projectId, versionId)
                // ['session', id] holds the session itself (what getSession returns), not the
                // whole detail: the header, the pull request load and the + menu read it
                const openedSession = detail.project || detail.session
                if (isDropped()) return
                // the chat follows the run of the session open before: another session stops
                // following it (the run goes on, and is followed again when it opens)
                if (isOtherSession && !abortActiveGeneration) stopGeneration()
                if (originView) {
                    outputOriginViewRef.current = originView
                }
                // the pull request in the store belongs to the session open before: dropped,
                // so the pull request view reads the one of this session
                useAppStore.getState().setPullRequest(null)
                if (openedSession) queryClient.setQueryData(['session', projectId], openedSession)
                hydrateProjectDetail(detail)
            } catch (error) {
                if (isDropped()) return
                setProjectLoadError(
                    error instanceof Error ? error.message : 'Could not open the session'
                )
                if (hasOwnEntry) {
                    // back to the page of the row; leaving the address ends the open
                    navigate(-1)
                    return
                }
            } finally {
                clearTimeout(addressTimer)
            }
            openingRef.current = null
            setIsProjectOpening(false)
        },
        [
            abortGenerationRequest,
            hydrateProjectDetail,
            navigate,
            queryClient,
            resetGenerationRefs,
            setIsGenerating,
            outputOriginViewRef,
            setIsMobileSidebarOpen,
            setIsProjectOpening,
            setProjectLoadError,
        ]
    )

    const handleOpenProject = React.useCallback(
        (projectId: string, versionId?: string | null) => {
            requireAuthOr(() => {
                void openProject({
                    projectId,
                    versionId,
                    originView: view,
                    isTap: true,
                })
            })
        },
        [openProject, view, requireAuthOr]
    )

    const handleSelectVersion = React.useCallback(
        (versionId: string) => {
            if (
                !activeProjectId ||
                !versionId ||
                versionId === activeProjectVersionId ||
                isGenerating
            ) {
                return
            }

            void openProject({
                projectId: activeProjectId,
                versionId,
                originView: outputOriginViewRef.current,
            })
        },
        [activeProjectId, activeProjectVersionId, isGenerating, openProject, outputOriginViewRef]
    )

    return {
        openProject,
        handleOpenProject,
        handleSelectVersion,
        lastAutoFixSignatureRef,
    }
}
