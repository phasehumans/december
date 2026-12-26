import { useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'

import { useAppStore } from '@/app/store'
import { getPathForView, type ViewState } from '@/app/types'
import { previewAPI } from '@/features/preview/api'
import { profileAPI } from '@/features/profile/api/profile'
import { turnOffBrowserPushOnSignOut } from '@/features/profile/hooks/useBrowserPush'
import { getWebUrl } from '@/shared/config/env'
import { isInstalledApp } from '@/shared/lib/installApp'
import { resetUserQueryCache } from '@/shared/lib/query-cache'
import { clearLoggedInCookie } from '@/shared/utils/logged-in-cookie'

export const useNavigationController = () => {
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    // one shallow selector: this re-renders when one of these changes, not on every store
    // write (each streamed frame wrote the store and re-rendered the whole app)
    const {
        activeProjectId,
        setActiveProjectId,
        setActiveProjectName,
        setActiveProjectVersionId,
        setMessages,
        setGeneratedFiles,
        setCurrentGenerationFilePaths,
        setGenerationPhase,
        setActiveOperation,
        setProjectVersions,
        setImportState,
        setIsAuthenticated,
        setIsAuthRestored,
        setShowAuthModal,
        isAuthenticated,
    } = useAppStore(
        useShallow((s) => ({
            activeProjectId: s.activeProjectId,
            setActiveProjectId: s.setActiveProjectId,
            setActiveProjectName: s.setActiveProjectName,
            setActiveProjectVersionId: s.setActiveProjectVersionId,
            setMessages: s.setMessages,
            setGeneratedFiles: s.setGeneratedFiles,
            setCurrentGenerationFilePaths: s.setCurrentGenerationFilePaths,
            setGenerationPhase: s.setGenerationPhase,
            setActiveOperation: s.setActiveOperation,
            setProjectVersions: s.setProjectVersions,
            setImportState: s.setImportState,
            setIsAuthenticated: s.setIsAuthenticated,
            setIsAuthRestored: s.setIsAuthRestored,
            setShowAuthModal: s.setShowAuthModal,
            isAuthenticated: s.isAuthenticated,
        }))
    )

    const clearOpenedProject = React.useCallback(() => {
        setActiveProjectId(null)
        setActiveProjectName(null)
        setActiveProjectVersionId(null)
        setProjectVersions([])
    }, [setActiveProjectId, setActiveProjectName, setActiveProjectVersionId, setProjectVersions])

    const resetGenerationFlow = React.useCallback(() => {
        setGeneratedFiles({})
        setCurrentGenerationFilePaths([])
        setGenerationPhase(null)
        setActiveOperation(null)
    }, [setGeneratedFiles, setCurrentGenerationFilePaths, setGenerationPhase, setActiveOperation])

    const requireAuthOr = React.useCallback(
        (action: () => void) => {
            if (isAuthenticated) {
                action()
            } else {
                setShowAuthModal(true)
            }
        },
        [isAuthenticated, setShowAuthModal]
    )

    const handleNewThread = React.useCallback(() => {
        if (activeProjectId) {
            void previewAPI.stopPreview(activeProjectId).catch((err) => {
                console.error('Failed to stop preview:', err)
            })
        }
        const state = useAppStore.getState()
        state.setIsGenerating(false)
        state.setMessages([])
        state.setActiveProjectId(null)
        state.setActiveProjectName(null)
        state.setActiveProjectVersionId(null)
        state.setProjectVersions([])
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
    }, [activeProjectId, navigate])

    const handleHomeClick = React.useCallback(() => {
        handleNewThread()
    }, [handleNewThread])

    const handleNavigate = React.useCallback(
        (target: ViewState) => {
            requireAuthOr(() => {
                navigate(getPathForView(target))
            })
        },
        [navigate, requireAuthOr]
    )

    const handleSignOut = React.useCallback(async () => {
        const landingUrl = getWebUrl()
        clearLoggedInCookie()
        // before the sign out: it needs the session. the next user here starts with push off
        await turnOffBrowserPushOnSignOut()
        try {
            await profileAPI.signout()
        } catch {
            // Intentionally swallowed: Proceed with client signout and redirect even if network fails
        }
        setIsAuthRestored(false)
        setIsAuthenticated(false)
        // also clears localStorage, so the next account never starts with this one's profile
        resetUserQueryCache(queryClient)
        if (typeof window !== 'undefined') {
            // the installed app has no site behind it: it opens its own Sign in page (S1-A)
            window.location.replace(isInstalledApp() ? '/login' : landingUrl)
        }
    }, [setIsAuthRestored, setIsAuthenticated, queryClient])

    const onOpenAuth = React.useCallback(() => {
        setShowAuthModal(true)
    }, [setShowAuthModal])

    return {
        handleNewThread,
        handleHomeClick,
        handleNavigate,
        handleSignOut,
        onOpenAuth,
        isAuthenticated,
        requireAuthOr,
    }
}
