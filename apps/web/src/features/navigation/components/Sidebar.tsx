import React from 'react'
import { useNavigate, useLocation } from 'react-router-dom'

import { RecentSessions } from './RecentSessions'
import { SearchModal } from './SearchModal'
import { SidebarFooter } from './SidebarFooter'

import type { SidebarProps } from '@/features/navigation/types'

import { useAppStore } from '@/app/store'
import { getViewForPath } from '@/app/types'
import { useRunningSessions } from '@/features/sessions/hooks/useSessions'
import { WaitlistTag } from '@/features/supercrew/components/WaitlistParts'
import { openSuperCrew } from '@/features/supercrew/lib/open'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { OPEN_SEARCH_EVENT } from '@/shared/lib/appEvents'
import { cn } from '@/shared/lib/utils'

export { SidebarSessionsSkeleton } from './RecentSessions'

/** K3: the keys a tooltip shows, the same as the shortcut list (useAppShortcuts, Ctrl K below) */
const NAV_SHORTCUTS: Record<string, string | undefined> = {
    new: 'Ctrl Shift O',
    search: 'Ctrl K',
}

const Sidebar: React.FC<
    SidebarProps & {
        user?: any
        onSignOut?: () => void
        onHomeClick?: () => void
        onCollapse?: () => void
        isCollapsed?: boolean
        onExpand?: () => void
    }
> = ({
    onNewThread,
    onAllProjects,
    onSessions,
    onProfile,
    onOpenProject,
    isAuthenticated,
    onOpenAuth,
    user,
    onSignOut,
    onHomeClick,
    onCollapse,
    isCollapsed,
    onExpand,
}) => {
    // web sessions whose agent works, not archived: the same as the phone menu dot (R6). a
    // computer that is only on makes no dot
    const { working: runningSessions } = useRunningSessions()
    const navigate = useNavigate()
    const location = useLocation()
    const path = location.pathname

    const [isSearchOpen, setIsSearchOpen] = React.useState(false)
    const isSuperCrewOpen = useAppStore((s) => s.isSuperCrewOpen)
    const setIsSuperCrewOpen = useAppStore((s) => s.setIsSuperCrewOpen)
    const newSessionFocusTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

    React.useEffect(() => {
        return () => {
            if (newSessionFocusTimerRef.current) clearTimeout(newSessionFocusTimerRef.current)
        }
    }, [])

    React.useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault()
                setIsSearchOpen((prev) => {
                    const next = !prev
                    if (next) setIsSuperCrewOpen(false)
                    return next
                })
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [setIsSuperCrewOpen])

    // another part of the app asks for search
    React.useEffect(() => {
        const openSearch = () => {
            setIsSuperCrewOpen(false)
            setIsSearchOpen(true)
        }
        window.addEventListener(OPEN_SEARCH_EVENT, openSearch)
        return () => window.removeEventListener(OPEN_SEARCH_EVENT, openSearch)
    }, [setIsSuperCrewOpen])

    React.useEffect(() => {
        if (isSuperCrewOpen) {
            setIsSearchOpen(false)
        }
    }, [isSuperCrewOpen])

    const isHomeActive = path === '/'
    const isProjectsActive =
        path.startsWith('/projects') ||
        path.startsWith('/all-projects') ||
        path.startsWith('/sessions')
    const isPullRequestsActive = getViewForPath(path) === 'pullrequests'
    const isSuperCrewActive = useAppStore((s) => s.isSuperCrewModalOpen)
    // connections is a page of settings, so its urls count as settings too
    const isSettingsActive = getViewForPath(path) === 'profile'

    let activeIndex = 0
    if (isSearchOpen) {
        activeIndex = 1
    } else if (isSuperCrewActive) {
        activeIndex = 2
    } else if (!isHomeActive) {
        if (isProjectsActive) activeIndex = 3
        else if (isPullRequestsActive) activeIndex = 4
        else if (isSettingsActive) activeIndex = 5
        else activeIndex = -1
    } else {
        activeIndex = 0
    }

    const hasActiveRunningSessions = runningSessions.length > 0

    // archiving or deleting the session on screen lands on home (M4-a)
    const goHome = () => {
        if (onNewThread) onNewThread()
        else if (onHomeClick) onHomeClick()
        else navigate('/')
    }

    const navItems = [
        {
            id: 'new',
            label: 'New',
            icon: (
                <div className="w-[19px] h-[19px] rounded-full bg-[#333333] flex items-center justify-center shrink-0">
                    <Icons.Plus className="w-2.5 h-2.5 text-[#E8E8E8]" strokeWidth={2.5} />
                </div>
            ),
            onClick: () => {
                if (onNewThread) {
                    onNewThread()
                } else if (onHomeClick) {
                    onHomeClick()
                } else {
                    navigate('/')
                }
                const el = document.getElementById('main-scroll-container')
                el?.scrollTo({ top: 0, behavior: 'smooth' })
                window.dispatchEvent(new CustomEvent('december:new-session'))
                if (newSessionFocusTimerRef.current) clearTimeout(newSessionFocusTimerRef.current)
                newSessionFocusTimerRef.current = setTimeout(() => {
                    newSessionFocusTimerRef.current = null
                    document.getElementById('home-prompt-textarea')?.focus()
                }, 50)
            },
        },
        {
            id: 'search',
            label: 'Search',
            icon: <Icons.Search className="w-[17px] h-[17px]" />,
            onClick: () => {
                if (isAuthenticated) {
                    setIsSuperCrewOpen(false)
                    setIsSearchOpen(true)
                } else {
                    if (onOpenAuth) onOpenAuth()
                }
            },
        },
        {
            id: 'supercrew',
            label: 'Super Crew',
            icon: <Icons.CrewDots className="w-[17px] h-[17px]" />,
            // the row opens Super Crew over the page you are on; the corner card only pops by itself
            onClick: () => {
                if (isAuthenticated) openSuperCrew()
                else if (onOpenAuth) onOpenAuth()
            },
        },
        {
            id: 'sessions',
            label: 'Sessions',
            icon: (
                <div className="relative flex items-center justify-center">
                    <Icons.Folder className="w-[17px] h-[17px]" />
                    {hasActiveRunningSessions && (
                        <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#4ADE80] border border-[#191919]" />
                    )}
                </div>
            ),
            onClick: onSessions,
        },
        {
            id: 'pullrequests',
            label: 'Pull requests',
            icon: <Icons.GitPullRequest className="w-[17px] h-[17px]" />,
            onClick: () => {
                if (isAuthenticated) navigate('/pull-requests')
                else if (onOpenAuth) onOpenAuth()
            },
        },
        {
            id: 'settings',
            label: 'Settings',
            icon: <Icons.Settings className="w-[17px] h-[17px]" />,
            onClick: onProfile,
        },
    ]

    return (
        <div
            className={cn(
                'hidden md:flex flex-col h-screen min-[1800px]:h-full bg-sidebar border-r border-white/5 pt-0 pb-0 z-[60] font-sans transition-[width] duration-200 ease-out',
                isCollapsed ? 'w-[56px] items-center' : 'w-[200px]'
            )}
        >
            {isCollapsed ? (
                <div className="px-2 mb-2 mt-0 z-30 relative">
                    <div className="flex items-center justify-center w-full h-11 mb-2 mt-0">
                        <Tooltip
                            content="Open sidebar"
                            shortcut="Ctrl ."
                            position="right"
                            usePortal
                        >
                            <button
                                type="button"
                                aria-label="Open sidebar"
                                className={cn(
                                    iconButtonClass,
                                    'w-7 h-7 text-[#8F8E8D] hover:text-[#E1E1E1] outline-none'
                                )}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    onExpand?.()
                                }}
                            >
                                <Icons.SidebarToggle className="w-4 h-4 rotate-180" />
                            </button>
                        </Tooltip>
                    </div>
                    <div className="flex flex-col gap-[2px] relative items-center">
                        {navItems.map((item, idx) => {
                            const isNew = item.id === 'new'
                            const accessibleLabel =
                                item.id === 'new' ? 'Create new session' : item.label
                            return (
                                <Tooltip
                                    key={item.id}
                                    content={accessibleLabel}
                                    shortcut={NAV_SHORTCUTS[item.id]}
                                    position="right"
                                    usePortal
                                >
                                    <button
                                        type="button"
                                        aria-label={accessibleLabel}
                                        onClick={item.onClick}
                                        className={cn(
                                            'relative flex items-center justify-center w-[32px] h-[32px] rounded-[9px] transition-colors group outline-none cursor-pointer',
                                            activeIndex === idx
                                                ? 'bg-[#1F1F1F]'
                                                : 'hover:bg-[#1C1C1C] active:bg-[#1C1C1C]'
                                        )}
                                    >
                                        <div
                                            className={cn(
                                                'transition-colors flex items-center justify-center',
                                                isNew
                                                    ? ''
                                                    : activeIndex === idx
                                                      ? 'text-[#D6D5D4]'
                                                      : 'text-[#8F8E8D] group-hover:text-[#D6D5D4]'
                                            )}
                                        >
                                            {item.icon}
                                        </div>
                                    </button>
                                </Tooltip>
                            )
                        })}
                    </div>
                </div>
            ) : (
                <div className="px-3 mb-2 mt-0 z-30 relative">
                    <div className="flex items-center justify-between px-2 h-11 mb-2 mt-0">
                        <Icons.DecemberLogo className="w-6 h-6 text-[#D6D5D4]" />
                        {onCollapse && (
                            <Tooltip
                                content="Close sidebar"
                                shortcut="Ctrl ."
                                position="right"
                                usePortal
                            >
                                <button
                                    type="button"
                                    aria-label="Close sidebar"
                                    className={cn(
                                        iconButtonClass,
                                        'w-6 h-6 text-[#8F8E8D] hover:text-[#E1E1E1] outline-none'
                                    )}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        onCollapse()
                                    }}
                                >
                                    <Icons.SidebarToggle className="w-4 h-4" />
                                </button>
                            </Tooltip>
                        )}
                    </div>
                    <div className="flex flex-col gap-[1px] relative">
                        {navItems.map((item, idx) => {
                            const row = (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={item.onClick}
                                    className={cn(
                                        'relative flex items-center justify-between w-full px-2.5 h-[30px] rounded-[9px] transition-colors group outline-none cursor-pointer',
                                        activeIndex === idx
                                            ? 'bg-[#1F1F1F]'
                                            : 'hover:bg-[#1C1C1C] active:bg-[#1C1C1C]'
                                    )}
                                >
                                    {/* the round icon of New is 19px wide, the others are 17px: a
                                    gap of 8px, not 10px, starts its label on the same edge */}
                                    <div
                                        className={cn(
                                            'flex items-center min-w-0',
                                            item.id === 'new' ? 'gap-2' : 'gap-2.5'
                                        )}
                                    >
                                        <div
                                            className={cn(
                                                'transition-colors flex items-center justify-center shrink-0',
                                                activeIndex === idx
                                                    ? 'text-[#D6D5D4]'
                                                    : 'text-[#8F8E8D] group-hover:text-[#D6D5D4]'
                                            )}
                                        >
                                            {item.icon}
                                        </div>
                                        <span
                                            className={cn(
                                                'font-medium text-[13.5px] tracking-tight transition-colors truncate',
                                                activeIndex === idx
                                                    ? 'text-[#D6D5D4]'
                                                    : 'text-[#8F8E8D] group-hover:text-[#D6D5D4]'
                                            )}
                                        >
                                            {item.label}
                                        </span>
                                    </div>
                                    {item.id === 'supercrew' && <WaitlistTag label="Waitlist" />}
                                </button>
                            )
                            if (item.id !== 'new') return row
                            return (
                                <Tooltip
                                    key={item.id}
                                    content="Create new session"
                                    shortcut={NAV_SHORTCUTS.new}
                                    position="right"
                                    usePortal
                                    className="w-full"
                                >
                                    {row}
                                </Tooltip>
                            )
                        })}
                    </div>
                </div>
            )}

            <div
                className={cn(
                    'flex-1 flex flex-col mt-0 mb-2 font-sans px-3 min-h-0',
                    isCollapsed ? 'hidden' : 'flex'
                )}
            >
                <RecentSessions
                    isAuthenticated={isAuthenticated}
                    onOpenAuth={onOpenAuth}
                    onOpenProject={onOpenProject}
                    onSessions={onSessions}
                    onLeaveCurrent={goHome}
                />
            </div>

            <SidebarFooter
                isAuthenticated={isAuthenticated}
                isCollapsed={isCollapsed || false}
                onProfile={onProfile}
                onOpenAuth={onOpenAuth}
                user={user}
                onSignOut={onSignOut}
            />

            <SearchModal
                isOpen={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
                onNewThread={isAuthenticated ? onNewThread : onOpenAuth}
                onOpenSession={(sessionId) => onOpenProject?.(sessionId)}
                onHome={onHomeClick}
                onToggleSidebar={isCollapsed ? onExpand : onCollapse}
                isAuthenticated={isAuthenticated}
                isSidebarCollapsed={isCollapsed}
            />
        </div>
    )
}

export default Sidebar
