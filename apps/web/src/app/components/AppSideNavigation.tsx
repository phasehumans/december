import React, { useState, useEffect, useRef } from 'react'

import type { ViewState } from '@/app/types'

import { ShortcutRows } from '@/features/home/slash/shortcuts'
import { MobileMenuSheet } from '@/features/navigation/components/MobileMenuSheet'
import Sidebar from '@/features/navigation/components/Sidebar'
import { useAppShortcuts } from '@/features/navigation/hooks/useAppShortcuts'
import { NotificationToast } from '@/features/notification/components/NotificationToast'
import { useSessionStatusLive } from '@/features/sessions/hooks/useSessionStatusLive'
import { Modal } from '@/shared/components/ui/Modal'
import { OPEN_SHORTCUTS_EVENT } from '@/shared/lib/appEvents'
import { useIsPhone } from '@/shared/lib/useIsPhone'

interface AppSideNavigationProps {
    showSidebar: boolean
    currentView?: ViewState
    isMobileSidebarOpen: boolean
    setIsMobileSidebarOpen: (isOpen: boolean) => void
    onNewThread: () => void
    onNavigate: (target: ViewState) => void
    onOpenProject: (projectId: string) => void
    isAuthenticated: boolean
    onOpenAuth: () => void
    onSignOut?: () => void
    onHomeClick?: () => void
    /** a session is open: the sidebar starts closed there, and stays as it is on leaving */
    isWorkspaceScreen?: boolean
}

const AppSideNavigationView: React.FC<AppSideNavigationProps> = ({
    showSidebar,
    currentView,
    isMobileSidebarOpen,
    setIsMobileSidebarOpen,
    onNewThread,
    onNavigate,
    onOpenProject,
    isAuthenticated,
    onOpenAuth,
    onSignOut,
    onHomeClick,
    isWorkspaceScreen = false,
}) => {
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(isWorkspaceScreen)
    const prevIsWorkspaceRef = useRef(isWorkspaceScreen)
    // R2: every list and the open session hear run starts, ends and questions at once.
    // this part is always mounted, so the app listens once
    useSessionStatusLive(isAuthenticated)

    // entering a session closes the sidebar; leaving it keeps the sidebar as it is
    // (a closed sidebar stays closed on the next page)
    useEffect(() => {
        if (isWorkspaceScreen && !prevIsWorkspaceRef.current) {
            setIsSidebarCollapsed(true)
        }
        prevIsWorkspaceRef.current = isWorkspaceScreen
    }, [isWorkspaceScreen])

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey && e.key === '.') {
                e.preventDefault()
                setIsSidebarCollapsed((prev) => !prev)
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [])

    // the app's keys (desktop, signed in): new session, settings, go to, the shortcut list
    const isPhone = useIsPhone()
    const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)
    const newSessionFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(
        () => () => {
            if (newSessionFocusTimerRef.current) clearTimeout(newSessionFocusTimerRef.current)
        },
        []
    )
    // the same as New in the sidebar: home with an empty prompt box, focused
    const startNewSession = React.useCallback(() => {
        onNewThread()
        window.dispatchEvent(new CustomEvent('december:new-session'))
        if (newSessionFocusTimerRef.current) clearTimeout(newSessionFocusTimerRef.current)
        newSessionFocusTimerRef.current = setTimeout(() => {
            newSessionFocusTimerRef.current = null
            document.getElementById('home-prompt-textarea')?.focus()
        }, 50)
    }, [onNewThread])
    const goHome = React.useCallback(() => {
        if (onHomeClick) onHomeClick()
        else onNewThread()
    }, [onHomeClick, onNewThread])
    const openShortcuts = React.useCallback(() => setIsShortcutsOpen(true), [])
    // "Keyboard shortcuts" in the search modal
    useEffect(() => {
        window.addEventListener(OPEN_SHORTCUTS_EVENT, openShortcuts)
        return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, openShortcuts)
    }, [openShortcuts])
    useAppShortcuts({
        enabled: isAuthenticated && !isPhone,
        onNewSession: startNewSession,
        onGoHome: goHome,
        onNavigate,
        onOpenShortcuts: openShortcuts,
    })

    // the phone menu sheet stays mounted on settings (no sidebar there): its pages reopen
    // the sheet on the Settings level
    // the toast for new mentions and questions rides along: this part is always mounted
    const mobileMenuSheet = (
        <>
            <MobileMenuSheet
                onNewThread={onNewThread}
                onHomeClick={onHomeClick}
                onSessions={() => onNavigate('sessions')}
                onProfile={() => onNavigate('profile')}
                onOpenProject={onOpenProject}
                isAuthenticated={isAuthenticated}
                onOpenAuth={onOpenAuth}
            />
            <NotificationToast isAuthenticated={isAuthenticated} />
            <Modal
                isOpen={isShortcutsOpen}
                onClose={() => setIsShortcutsOpen(false)}
                title="Keyboard shortcuts"
                description="Keys for the prompt box and the app."
                variant="premium"
                showLogo={false}
                sheetOnPhone
            >
                <div className="flex flex-col">
                    <ShortcutRows />
                </div>
            </Modal>
        </>
    )

    // the sheet keeps its place in the tree with or without the sidebar, so it is not mounted
    // again on the way into or out of settings
    return (
        <>
            {showSidebar && (
                <Sidebar
                    onNewThread={onNewThread}
                    onSessions={() => onNavigate('sessions')}
                    onProfile={() => onNavigate('profile')}
                    onOpenProject={onOpenProject}
                    isAuthenticated={isAuthenticated}
                    onOpenAuth={onOpenAuth}
                    onSignOut={onSignOut}
                    onHomeClick={onHomeClick}
                    onCollapse={() => setIsSidebarCollapsed(true)}
                    isCollapsed={isSidebarCollapsed}
                    onExpand={() => setIsSidebarCollapsed(false)}
                />
            )}

            {mobileMenuSheet}
        </>
    )
}

// App re-renders on its own store reads; this part only when its props change
export const AppSideNavigation = React.memo(AppSideNavigationView)
