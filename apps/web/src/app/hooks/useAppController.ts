import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'

import type { PreviewSessionStatus } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import {
    getPathForView,
    getViewForPath,
    isAppPath,
    toProjectSlug,
    type ViewState,
} from '@/app/types'
import { githubOAuth } from '@/features/auth/githubOAuth'
import { useChatController } from '@/features/chat/hooks/useChatController'
import { useNavigationController } from '@/features/navigation/hooks/useNavigationController'
import { ONBOARDING_PATH } from '@/features/onboarding/constants'
import { getOnboardingRedirect } from '@/features/onboarding/gate'
import { previewAPI } from '@/features/preview/api'
import { profileAPI } from '@/features/profile/api/profile'
import { useAccountPreferencesSync } from '@/features/profile/hooks/useAccountPreferencesSync'
import { sessionAPI } from '@/features/sessions/api/session'
import { useSessionController } from '@/features/sessions/hooks/useSessionController'
import { sessionDetailKey } from '@/features/sessions/lib/sessionDetailCache'
import { ApiError } from '@/shared/api/client'
import { getWebUrl } from '@/shared/config/env'
import { NEW_SESSION_REQUEST_EVENT, OPEN_SESSION_EVENT } from '@/shared/lib/appEvents'
import { isInstalledApp } from '@/shared/lib/installApp'
import { closePageSocket } from '@/shared/lib/pageSocket'
import { resetUserQueryCache } from '@/shared/lib/query-cache'
import { rememberOpenSession } from '@/shared/lib/resumeSession'
import {
    clearLoggedInCookie,
    hasLoggedInCookie,
    setLoggedInCookie,
} from '@/shared/utils/logged-in-cookie'
import { cameFromSiteRedirect } from '@/shared/utils/site-redirect'

/** true when a polled preview status shows nothing new (the time it was read aside) */
export const isSamePreviewStatus = (
    current: PreviewSessionStatus | null,
    next: PreviewSessionStatus
): boolean => {
    if (!current) return false
    return (
        current.previewId === next.previewId &&
        current.projectId === next.projectId &&
        current.state === next.state &&
        current.backendStatus === next.backendStatus &&
        current.currentVersion === next.currentVersion &&
        current.healthyVersion === next.healthyVersion &&
        current.previewUrl === next.previewUrl &&
        JSON.stringify(current.lastError ?? null) === JSON.stringify(next.lastError ?? null)
    )
}

/** a session id: the link is read directly; anything else is a title slug */
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const useAppController = () => {
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const location = useLocation()

    const view = getViewForPath(location.pathname)

    const hasMessages = useAppStore((s) => s.messages.length > 0)
    const activeProjectId = useAppStore((s) => s.activeProjectId)
    const activeProjectName = useAppStore((s) => s.activeProjectName)
    const activeProjectVersionId = useAppStore((s) => s.activeProjectVersionId)
    const isGenerating = useAppStore((s) => s.isGenerating)
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const setIsAuthenticated = useAppStore((s) => s.setIsAuthenticated)
    const showAuthModal = useAppStore((s) => s.showAuthModal)
    const setShowAuthModal = useAppStore((s) => s.setShowAuthModal)
    const isMobileSidebarOpen = useAppStore((s) => s.isMobileSidebarOpen)
    const setIsMobileSidebarOpen = useAppStore((s) => s.setIsMobileSidebarOpen)
    const isProjectOpening = useAppStore((s) => s.isProjectOpening)
    const projectLoadError = useAppStore((s) => s.projectLoadError)
    const setProjectLoadError = useAppStore((s) => s.setProjectLoadError)
    const previewSession = useAppStore((s) => s.previewSession)
    const setPreviewSession = useAppStore((s) => s.setPreviewSession)
    const previewSessionError = useAppStore((s) => s.previewSessionError)
    const setPreviewSessionError = useAppStore((s) => s.setPreviewSessionError)
    const importState = useAppStore((s) => s.importState)
    const setActiveGeneratedFilePath = useAppStore((s) => s.setActiveGeneratedFilePath)

    const generationAbortControllerRef = React.useRef<AbortController | null>(null)
    const activeAssistantMessageIdRef = React.useRef<string | null>(null)
    const outputOriginViewRef = React.useRef<ViewState>('chat')

    const isAuthRestored = useAppStore((s) => s.isAuthRestored)
    const setIsAuthRestored = useAppStore((s) => s.setIsAuthRestored)

    React.useEffect(() => {
        let isMounted = true

        // P3: a browser that was signed in, with this account's saved profile, shows the app
        // at once from the saved cache; the check below still runs, and a 401 signs it out
        const isOptimistic =
            hasLoggedInCookie() && queryClient.getQueryData(['profile']) !== undefined
        if (isOptimistic) {
            setIsAuthenticated(true)
            setIsAuthRestored(true)
        }

        const restoreSession = async () => {
            try {
                // the answer is the sidebar's ['quickinfo'] too: keep it, so it is not asked again
                queryClient.setQueryData(['quickinfo'], await profileAPI.getQuickInfo())
                if (!isMounted) return

                setLoggedInCookie()
                setIsAuthenticated(true)
                // shown optimistically, the lists and profile are already being read
                if (!isOptimistic) {
                    queryClient.invalidateQueries({ queryKey: ['sessions'] })
                    queryClient.invalidateQueries({ queryKey: ['profile'] })
                }
            } catch (error: any) {
                // If 401 Unauthorized, visitor has no session or is unauthenticated
                if (error instanceof ApiError && error.status === 401) {
                    clearLoggedInCookie()
                    // the site sent this visitor here on a cookie that outlived the session:
                    // back to the site, which now shows its page (not /signup)
                    if (cameFromSiteRedirect()) {
                        window.location.replace(getWebUrl())
                        return
                    }
                    // the saved copies were the signed-out account's: they go too
                    if (isOptimistic) resetUserQueryCache(queryClient)
                    if (isMounted) setIsAuthenticated(false)
                    return
                }

                // If transient 429 rate limit or network/server error occurs on refresh, retry once after backoff
                if (!isMounted) return
                try {
                    await new Promise((resolve) => setTimeout(resolve, 1500))
                    if (!isMounted) return
                    queryClient.setQueryData(['quickinfo'], await profileAPI.getQuickInfo())
                    if (!isMounted) return

                    setLoggedInCookie()
                    setIsAuthenticated(true)
                    if (!isOptimistic) {
                        queryClient.invalidateQueries({ queryKey: ['sessions'] })
                        queryClient.invalidateQueries({ queryKey: ['profile'] })
                    }
                } catch {
                    // still no answer: a browser shown optimistically stays signed in (the
                    // server may be down), as the next request that needs it will tell
                    if (isMounted && !isOptimistic) setIsAuthenticated(false)
                }
            } finally {
                if (isMounted) {
                    setIsAuthRestored(true)
                }
            }
        }

        void restoreSession()
        return () => {
            isMounted = false
        }
    }, [queryClient, setIsAuthenticated, setIsAuthRestored])

    // signed out (here, or the server said so): the socket of the page closes, so the next
    // sign in opens one with its own sign-in
    React.useEffect(() => {
        if (!isAuthenticated) closePageSocket()
    }, [isAuthenticated])

    // Handle /login or /signup route behavior
    React.useEffect(() => {
        if (location.pathname === '/login' || location.pathname === '/signup') {
            if (isAuthenticated) {
                const searchParams = new URLSearchParams(location.search)
                const redirectTarget = searchParams.get('redirect')
                if (githubOAuth.isSafeReturnPath(redirectTarget)) {
                    navigate(redirectTarget, { replace: true })
                } else {
                    navigate('/', { replace: true })
                }
            } else {
                setShowAuthModal(true)
            }
        }
    }, [location.pathname, location.search, isAuthenticated, navigate, setShowAuthModal])

    // Redirect unauthenticated visitors attempting to access protected routes or root on app domain
    React.useEffect(() => {
        if (!isAuthRestored || isAuthenticated) return
        // a path the app does not know shows "Page not found", signed in or not
        if (!isAppPath(location.pathname)) return

        if (location.pathname !== '/login' && location.pathname !== '/signup') {
            const redirectTarget = encodeURIComponent(location.pathname + location.search)
            // a person in the installed app has an account: it opens on Sign in (S2-A)
            const authPath = isInstalledApp() ? '/login' : '/signup'
            navigate(`${authPath}?redirect=${redirectTarget}`, { replace: true })
        }
    }, [isAuthRestored, isAuthenticated, location.pathname, location.search, navigate])

    const { data: profile, isError: isProfileError } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: isAuthenticated,
    })
    // preferences saved on the account replace the ones in this browser (#636)
    useAccountPreferencesSync(isAuthenticated ? profile : undefined)

    // every user goes through /onboarding once. A profile that fails to load does not
    // block the app: the gate only acts on a loaded profile with no completion date.
    const needsOnboarding = Boolean(profile) && !profile?.onboardingCompletedAt
    const isOnboardingRoute = location.pathname === ONBOARDING_PATH
    const isCheckingOnboarding = isAuthenticated && !profile && !isProfileError
    const onboardingRedirect = getOnboardingRedirect({
        isAuthenticated,
        profile,
        pathname: location.pathname,
        search: location.search,
    })

    React.useEffect(() => {
        if (onboardingRedirect) {
            navigate(onboardingRedirect, { replace: true })
        }
    }, [onboardingRedirect, navigate])

    const isNavigatingHomeRef = React.useRef(false)

    React.useEffect(() => {
        if (location.pathname === '/') {
            isNavigatingHomeRef.current = false
        }
    }, [location.pathname])

    const isHome = view === 'chat' && !activeProjectId && !hasMessages
    const showSidebar = view !== 'profile'
    const { handleNavigate, handleSignOut } = useNavigationController()

    const { openProject, handleOpenProject, handleSelectVersion, lastAutoFixSignatureRef } =
        useSessionController(
            view,
            () => {
                generationAbortControllerRef.current?.abort()
                generationAbortControllerRef.current = null
            },
            () => {
                activeAssistantMessageIdRef.current = null
                useAppStore.getState().setGenerationPhase(null)
                useAppStore.getState().setActiveOperation(null)
                useAppStore.getState().setCurrentGenerationFilePaths([])
            },
            outputOriginViewRef
        )

    const {
        handlePromptSubmit,
        handleOutputPromptSubmit,
        handlePreviewRuntimeError,
        resetGenerationRefs,
    } = useChatController(
        view,
        openProject,
        generationAbortControllerRef,
        activeAssistantMessageIdRef,
        outputOriginViewRef,
        lastAutoFixSignatureRef
    )

    const handleNewThread = React.useCallback(() => {
        isNavigatingHomeRef.current = true
        generationAbortControllerRef.current?.abort()
        generationAbortControllerRef.current = null
        resetGenerationRefs()
        if (activeProjectId) {
            void previewAPI.stopPreview(activeProjectId).catch((err) => {
                console.error('Failed to stop preview on new session:', err)
            })
        }
        const state = useAppStore.getState()
        state.setIsGenerating(false)
        state.setActiveProjectId(null)
        state.setActiveProjectName(null)
        state.setActiveProjectVersionId(null)
        state.setProjectVersions([])
        state.setMessages([])
        state.setGeneratedFiles({})
        state.setActiveGeneratedFilePath(null)
        state.setCurrentGenerationFilePaths([])
        state.setGenerationPhase(null)
        state.setActiveOperation(null)
        state.setImportState({ status: 'idle', message: null })
        state.setPreviewSession(null)
        state.setPreviewSessionError(null)
        state.setProjectLoadError(null)
        state.setSessionLoadError(null)
        state.setIsProjectOpening(false)
        state.setIsSessionOpening(false)
        state.setIsMobileSidebarOpen(false)

        navigate('/')

        const el = document.getElementById('main-scroll-container')
        el?.scrollTo({ top: 0, behavior: 'smooth' })
        window.dispatchEvent(new CustomEvent('december:new-session'))
        setTimeout(() => {
            document.getElementById('home-prompt-textarea')?.focus()
        }, 50)
    }, [activeProjectId, navigate, resetGenerationRefs])

    const handleHomeClick = React.useCallback(() => {
        handleNewThread()
    }, [handleNewThread])

    // /rewind reloads the session, /fork opens the copy (detail: { sessionId })
    React.useEffect(() => {
        const onOpenSession = (event: Event) => {
            const sessionId = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId
            if (!sessionId) return
            navigate(getPathForView('project', { projectSlug: sessionId }))
            void openProject({ projectId: sessionId, abortActiveGeneration: true })
        }
        window.addEventListener(OPEN_SESSION_EVENT, onOpenSession)
        return () => window.removeEventListener(OPEN_SESSION_EVENT, onOpenSession)
    }, [navigate, openProject])

    // the /new command starts a new session from the prompt box
    React.useEffect(() => {
        window.addEventListener(NEW_SESSION_REQUEST_EVENT, handleNewThread)
        return () => window.removeEventListener(NEW_SESSION_REQUEST_EVENT, handleNewThread)
    }, [handleNewThread])

    const handleResetImportState = React.useCallback(() => {
        useAppStore.getState().setImportState({ status: 'idle', message: null })
    }, [])

    // closes the open session and leaves the url as it is
    const closeOpenSession = React.useCallback(() => {
        resetGenerationRefs()
        const state = useAppStore.getState()
        if (state.activeProjectId) {
            void previewAPI.stopPreview(state.activeProjectId).catch((err) => {
                console.error('Failed to stop preview on exit:', err)
            })
        }
        state.setActiveProjectId(null)
        state.setActiveProjectName(null)
        state.setActiveProjectVersionId(null)
        state.setProjectVersions([])
        state.setMessages([])
        state.setGeneratedFiles({})
        state.setImportState({ status: 'idle', message: null })
        state.setPreviewSession(null)
        state.setProjectLoadError(null)
    }, [resetGenerationRefs])

    // replace: the session entry gives way to /sessions (a back swipe from a session that was
    // the first page, so the next back swipe does not land on it again)
    // where the back button is taking the user from a session. the router moves to the new
    // url in a transition, after the store change that closed the session: until it gets
    // there, location still names a session link, and the deep-link code must not open it
    // again
    const leaveTargetRef = React.useRef<string | null>(null)
    React.useEffect(() => {
        const target = leaveTargetRef.current
        if (!target) return
        if (location.pathname === target || getViewForPath(location.pathname) !== 'project') {
            leaveTargetRef.current = null
        }
    }, [location.pathname])
    const handleBackFromOutput = React.useCallback(
        (options?: { replace?: boolean }) => {
            leaveTargetRef.current = '/sessions'
            closeOpenSession()
            navigate('/sessions', { replace: options?.replace })
        },
        [closeOpenSession, navigate]
    )

    // the browser back and forward (a back swipe on a phone): when the page it lands on is
    // not the open session, the session closes, so that page shows. a link to another
    // session then opens it through the deep-link code below.
    const navigationType = useNavigationType()
    // a ref, so the effect runs once per history entry and not when the callback changes
    const closeOpenSessionRef = React.useRef(closeOpenSession)
    React.useEffect(() => {
        closeOpenSessionRef.current = closeOpenSession
    }, [closeOpenSession])
    // every link name the open session had: a rename (the phone sheet) closes with a back
    // step, which lands on the entry with the old name. that entry is still this session
    const openSessionSlugsRef = React.useRef<{ id: string | null; slugs: Set<string> }>({
        id: null,
        slugs: new Set(),
    })
    React.useEffect(() => {
        const known = openSessionSlugsRef.current
        if (known.id !== activeProjectId) {
            openSessionSlugsRef.current = { id: activeProjectId, slugs: new Set() }
        }
        if (activeProjectId && activeProjectName) {
            openSessionSlugsRef.current.slugs.add(toProjectSlug(activeProjectName))
        }
    }, [activeProjectId, activeProjectName])
    React.useEffect(() => {
        if (navigationType !== 'POP') return
        const state = useAppStore.getState()
        if (!state.activeProjectId) return
        if (getViewForPath(location.pathname) === 'project') {
            const slug = location.pathname.split('/').filter(Boolean).pop() ?? ''
            const currentSlug = toProjectSlug(state.activeProjectName || '')
            if (slug === state.activeProjectId || slug === currentSlug) return
            const known = openSessionSlugsRef.current
            if (known.id === state.activeProjectId && known.slugs.has(slug)) {
                // an old name: the session stays open, and the link gets its new name, so a
                // reload still finds it
                navigate(getPathForView('project', { projectSlug: currentSlug }), {
                    replace: true,
                })
                return
            }
        }
        closeOpenSessionRef.current()
    }, [location.key, location.pathname, navigationType, navigate])

    // the installed app: the open session is saved when the app goes to the background (V2-A)
    React.useEffect(() => {
        const onHide = () => {
            if (document.visibilityState !== 'hidden') return
            const { activeProjectId: openId } = useAppStore.getState()
            const isOnSession = getViewForPath(window.location.pathname) === 'project'
            rememberOpenSession(isOnSession ? openId : null)
        }
        document.addEventListener('visibilitychange', onHide)
        return () => document.removeEventListener('visibilitychange', onHide)
    }, [])

    // a new session started on home gets its own history entry once it has an id, so a
    // back swipe from it returns to home
    const prevActiveProjectIdRef = React.useRef(activeProjectId)
    React.useEffect(() => {
        const prev = prevActiveProjectIdRef.current
        prevActiveProjectIdRef.current = activeProjectId
        if (!activeProjectId || prev || window.location.pathname !== '/') return
        navigate(getPathForView('project', { projectSlug: activeProjectId }))
    }, [activeProjectId, navigate])

    // a session link that did not match any session of this user: the path it was for, so
    // the page shows "Session not found" until the path changes
    const [sessionNotFoundPath, setSessionNotFoundPath] = React.useState<string | null>(null)
    const isSessionNotFound =
        sessionNotFoundPath !== null && sessionNotFoundPath === location.pathname

    // deep-link resolution
    React.useEffect(() => {
        if (!isAuthenticated || activeProjectId || isProjectOpening || isNavigatingHomeRef.current)
            return
        if (sessionNotFoundPath === location.pathname) return
        if (leaveTargetRef.current) return

        if (
            location.pathname.startsWith('/sessions/') ||
            location.pathname.startsWith('/session/') ||
            location.pathname.startsWith('/project/')
        ) {
            const parts = location.pathname.split('/')
            const slug = parts[parts.length - 1]
            if (slug && slug !== 'untitled') {
                let isMounted = true

                const resolveSession = async () => {
                    // 1. Try finding in any cached queries
                    const matchingQueries = queryClient.getQueriesData<any>({
                        queryKey: ['sessions'],
                    })
                    for (const [, sessionsData] of matchingQueries) {
                        const sessions = Array.isArray(sessionsData)
                            ? sessionsData
                            : Array.isArray(sessionsData?.sessions)
                              ? sessionsData.sessions
                              : Array.isArray(sessionsData?.data)
                                ? sessionsData.data
                                : Array.isArray(sessionsData?.pages)
                                  ? sessionsData.pages.flatMap((p: any) => p?.sessions || [])
                                  : []

                        const matchingItem = sessions.find(
                            (s: any) =>
                                s &&
                                (s.id === slug ||
                                    toProjectSlug(s.title || s.projectName || '') === slug)
                        )
                        if (matchingItem && isMounted) {
                            void openProject({
                                projectId: matchingItem.id,
                                originView: 'all-projects',
                            })
                            return
                        }
                    }

                    // 2. Direct API resolution fallback (either direct ID or slug match via getSessions)
                    // a failed lookup only means "not found" when the server said so; a
                    // network or server error keeps today's empty screen
                    let isDefinitelyMissing = true
                    try {
                        // an id: read it once into the open cache, so openProject does not
                        // read it again. a title slug is never an id (the server says 400)
                        if (SESSION_ID_PATTERN.test(slug)) {
                            try {
                                const detail = await queryClient.fetchQuery({
                                    queryKey: sessionDetailKey(slug),
                                    queryFn: () => sessionAPI.getSessionDetail(slug),
                                })
                                const sessionOrProject = (detail as any).session || detail.project
                                if (sessionOrProject?.id && isMounted) {
                                    void openProject({
                                        projectId: sessionOrProject.id,
                                        originView: 'all-projects',
                                    })
                                    return
                                }
                            } catch (detailError) {
                                isDefinitelyMissing =
                                    detailError instanceof ApiError &&
                                    [400, 403, 404].includes(detailError.status)
                            }
                        }

                        const matchesSlug = (s: any) =>
                            s &&
                            (s.id === slug ||
                                toProjectSlug(s.title || s.projectName || '') === slug)
                        const listOf = (res: any): any[] =>
                            Array.isArray(res)
                                ? res
                                : Array.isArray(res?.sessions)
                                  ? res.sessions
                                  : []
                        // the title's words first, so an older session is found too (the
                        // newest 50 alone missed it), then the newest 50 for a lossy slug
                        const byTitle = await sessionAPI
                            .getSessions({
                                search: slug.replace(/-/g, ' '),
                                searchIn: 'title',
                                limit: 50,
                            })
                            .catch(() => null)
                        if (!isMounted) return
                        // a failed search is no answer: it never makes the page "not found"
                        if (byTitle === null) isDefinitelyMissing = false
                        let found = listOf(byTitle).find(matchesSlug)
                        if (!found) {
                            const sessionsRes = await sessionAPI.getSessions()
                            if (!isMounted) return
                            found = listOf(sessionsRes).find(matchesSlug)
                        }
                        if (found && isMounted) {
                            void openProject({
                                projectId: found.id,
                                originView: 'all-projects',
                            })
                        } else if (isMounted && isDefinitelyMissing) {
                            // deleted, mistyped, or another person's: the same page for each
                            setSessionNotFoundPath(location.pathname)
                        }
                    } catch (err) {
                        console.error('[deep-link] failed to resolve session:', err)
                    }
                }

                void resolveSession()
                return () => {
                    isMounted = false
                }
            }
        }
    }, [
        isAuthenticated,
        activeProjectId,
        isProjectOpening,
        location.pathname,
        openProject,
        queryClient,
        sessionNotFoundPath,
    ])

    // the poll reads the run state when it schedules its next read: a run that starts or
    // ends does not restart it (a restart asked the server to start the preview again)
    const isGeneratingRef = React.useRef(isGenerating)
    isGeneratingRef.current = isGenerating

    // poll preview session
    React.useEffect(() => {
        if (!isAuthenticated || !activeProjectId || !activeProjectVersionId) {
            setPreviewSession(null)
            setPreviewSessionError(null)
            return
        }

        let isCancelled = false
        let timeoutHandle: number | null = null

        const schedulePoll = (delay: number) => {
            timeoutHandle = window.setTimeout(() => {
                void pollStatus()
            }, delay)
        }

        const pollStatus = async () => {
            try {
                const nextStatus = await previewAPI.getPreviewStatus(activeProjectId)
                if (isCancelled) return
                // the same status again changes nothing: no new object, so no render of
                // the whole screen every few seconds
                if (!isSamePreviewStatus(useAppStore.getState().previewSession, nextStatus)) {
                    setPreviewSession(nextStatus)
                }
                if (useAppStore.getState().previewSessionError !== null) {
                    setPreviewSessionError(null)
                }
                schedulePoll(
                    nextStatus.backendStatus === 'ready' && !isGeneratingRef.current ? 4000 : 1500
                )
            } catch (error) {
                if (isCancelled) return
                setPreviewSessionError(
                    error instanceof Error ? error.message : 'Could not refresh the preview'
                )
                schedulePoll(3000)
            }
        }

        void (async () => {
            try {
                const nextStatus = await previewAPI.startPreview(
                    activeProjectId,
                    activeProjectVersionId
                )
                if (isCancelled) return
                setPreviewSession(nextStatus)
                setPreviewSessionError(null)
            } catch (error) {
                if (isCancelled) return
                setPreviewSessionError(
                    error instanceof Error ? error.message : 'Could not start the preview'
                )
            } finally {
                schedulePoll(1500)
            }
        })()

        return () => {
            isCancelled = true
            if (timeoutHandle) clearTimeout(timeoutHandle)
        }
    }, [
        activeProjectId,
        activeProjectVersionId,
        isAuthenticated,
        setPreviewSession,
        setPreviewSessionError,
    ])

    return {
        queryClient,
        view,
        isAuthRestored,
        isGenerating,
        setIsAuthenticated,
        showAuthModal,
        setShowAuthModal,
        isMobileSidebarOpen,
        setIsMobileSidebarOpen,
        isAuthenticated,
        isHome,
        showSidebar,
        activeProjectId,
        activeProjectName,
        activeProjectVersionId,
        isProjectOpening,
        projectLoadError,
        previewSession,
        previewSessionError,
        importState,
        handleNewThread,
        handleHomeClick,
        handleNavigate,
        handleSignOut,
        handlePromptSubmit,
        handleOutputPromptSubmit,
        handlePreviewRuntimeError,
        handleBackFromOutput,
        handleOpenProject,
        handleSelectVersion,
        handleOpenFile: setActiveGeneratedFilePath,
        resetImportState: handleResetImportState,
        needsOnboarding,
        isOnboardingRoute,
        isCheckingOnboarding,
        isSessionNotFound,
    }
}
