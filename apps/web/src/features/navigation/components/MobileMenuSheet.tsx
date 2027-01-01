import { useQuery } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import {
    CheckCheck,
    Inbox,
    Mail,
    MailOpen,
    MoreHorizontal,
    Settings,
    Smartphone,
    Trash2,
} from 'lucide-react'
import React from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'

import { InstallSteps } from './InstallSteps'
import { SearchModal } from './SearchModal'

import type { MobileSheetStart } from '@/features/navigation/slice'
import type { InboxFilter, Notification } from '@/features/notification/api/notification'
import type { BackendSession } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { getViewForPath } from '@/app/types'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { notificationAPI } from '@/features/notification/api/notification'
import {
    InboxLoadError,
    InboxNotice,
    InboxSkeleton,
} from '@/features/notification/components/InboxParts'
import { useInbox } from '@/features/notification/hooks/useInbox'
import {
    exactTime,
    openLabelForLink,
    shortTime,
} from '@/features/notification/lib/notificationLinks'
import { openAppLink } from '@/features/notification/lib/openSession'
import { profileAPI } from '@/features/profile/api/profile'
import { MobileSettingsLevel } from '@/features/profile/components/MobileSettingsLevel'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { LetterAvatar } from '@/features/profile/components/ProfileSettingsContent'
import { ListArt } from '@/features/sessions/components/ListParts'
import { SessionSheetItems } from '@/features/sessions/components/SessionMenu'
import { useCopySessionLink } from '@/features/sessions/hooks/useCopySessionLink'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'
import { useSessions } from '@/features/sessions/hooks/useSessions'
import { sessionRunState } from '@/features/sessions/lib/runState'
import { prefetchSessionDetail } from '@/features/sessions/lib/sessionDetailCache'
import { canStopSession } from '@/features/sessions/lib/stopSessions'
import {
    SUPER_CREW_SHEET_CLASS,
    SuperCrewSheetBody,
    SuperCrewSheetHeader,
    superCrewBack,
} from '@/features/supercrew/components/SuperCrewSheetLevel'
import { WaitlistTag } from '@/features/supercrew/components/WaitlistParts'
import { useSuperCrewIntro } from '@/features/supercrew/hooks/useSuperCrewIntro'
import {
    BottomSheet,
    SheetHeader,
    SheetRow,
    useBottomSheet,
} from '@/shared/components/ui/BottomSheet'
import { Icons } from '@/shared/components/ui/Icons'
import { LinkArrow } from '@/shared/components/ui/LinkArrow'
import { openInstallPrompt, useInstallWay } from '@/shared/lib/installApp'
import { unreadRefetchInterval } from '@/shared/lib/liveSocket'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { readLandedLevels, useBackToClose } from '@/shared/lib/useBackToClose'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// phones only: the menu sheet (M-C). nav rows, the last 5 sessions, then the account row
// with the inbox bell. settings, the inbox and one notification slide in as levels of the
// same sheet. holding a Recent row opens its options as a level too (P3-b).

type Level = 'menu' | 'settings' | 'inbox' | 'note' | 'session' | 'supercrew' | 'install'

type SessionActions = ReturnType<typeof useSessionActions>

/** a session held in the Recent list, with its place for the undo line */
interface HeldSession {
    session: BackendSession
    index: number
}

interface MobileMenuSheetProps {
    onNewThread: () => void
    onHomeClick?: () => void
    onSessions: () => void
    onProfile: () => void
    onOpenProject: (projectId: string) => void
    isAuthenticated: boolean
    onOpenAuth: () => void
}

const RECENT_LIMIT = 5

const LONG_PRESS_MS = 500

/** the click of a lifted finger comes within this time */
const RELEASE_CLICK_MS = 350

// a hold opens another level under the finger, and the row that is there now would get the
// click when the finger lifts (B7-A). that one click is dropped; the next touch counts again
const dropReleaseClick = () => {
    const done = new AbortController()
    const options = { capture: true, signal: done.signal }
    const lifted = () => setTimeout(() => done.abort(), RELEASE_CLICK_MS)
    window.addEventListener(
        'click',
        (event) => {
            event.stopPropagation()
            event.preventDefault()
            done.abort()
        },
        options
    )
    window.addEventListener('pointerdown', () => done.abort(), options)
    window.addEventListener('pointerup', lifted, options)
    window.addEventListener('pointercancel', lifted, options)
}

/** one Recent row: a tap opens the session, holding it opens its options */
const RecentSheetRow: React.FC<{
    session: BackendSession
    isCurrent: boolean
    onOpen: () => void
    onHold: () => void
}> = ({ session, isCurrent, onOpen, onHold }) => {
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const start = React.useRef<{ x: number; y: number } | null>(null)
    const held = React.useRef(false)
    const queryClient = useQueryClient()

    const cancel = () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        start.current = null
    }
    React.useEffect(() => cancel, [])

    // the R1 rule: Needs answer wins over Running and Starting
    const runState = sessionRunState(session)
    return (
        <button
            type="button"
            onPointerDown={(e) => {
                // P1: the press comes about 100 ms before the tap opens the session
                prefetchSessionDetail(queryClient, session.id, session)
                held.current = false
                start.current = { x: e.clientX, y: e.clientY }
                if (timer.current) clearTimeout(timer.current)
                timer.current = setTimeout(() => {
                    held.current = true
                    timer.current = null
                    dropReleaseClick()
                    onHold()
                }, LONG_PRESS_MS)
            }}
            onPointerMove={(e) => {
                // a scroll or drag is not a hold
                if (
                    start.current &&
                    Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8
                )
                    cancel()
            }}
            onPointerUp={cancel}
            onPointerLeave={cancel}
            onPointerCancel={cancel}
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
                if (held.current) {
                    held.current = false
                    return
                }
                onOpen()
            }}
            className={cn(
                'w-full flex items-center gap-2 h-10 px-2.5 rounded-[10px] text-left text-[13px] text-[#CBCACA] outline-none cursor-pointer select-none [-webkit-touch-callout:none]',
                isCurrent ? 'bg-[#262626]' : 'active:bg-[#242424]'
            )}
        >
            {(runState === 'running' || runState === 'starting') && (
                <span
                    className={cn(
                        'w-1.5 h-1.5 rounded-full shrink-0',
                        runState === 'starting' ? 'bg-[#E5B567]' : 'bg-ok'
                    )}
                />
            )}
            {/* the pin sits after the title, as in the sidebar (P3-B, P4-A) */}
            <span className="flex-1 min-w-0 flex items-center gap-1">
                <span className="min-w-0 truncate">
                    {session.title || session.projectName || 'Untitled session'}
                </span>
                {session.isPinned && (
                    <Icons.Pin aria-label="Pinned" className="w-3 h-3 shrink-0 text-[#8F8E8D]" />
                )}
            </span>
            {runState === 'needs-answer' ? (
                <span className="text-[11.5px] text-[#E5B567] shrink-0">Needs answer</span>
            ) : (
                <span className="text-[11.5px] text-[#7B7A79] shrink-0">
                    {runState === 'computer'
                        ? 'Computer on'
                        : formatRelativeTime(session.updatedAt)}
                </span>
            )}
        </button>
    )
}

const MenuLevel: React.FC<
    MobileMenuSheetProps & {
        onOpenSearch: () => void
        onOpenInbox: () => void
        onOpenSettings: () => void
        onOpenSuperCrew: () => void
        onOpenInstall: () => void
        onHoldSession: (held: HeldSession) => void
        actions: SessionActions
    }
> = ({
    onNewThread,
    onHomeClick,
    onSessions,
    onOpenProject,
    isAuthenticated,
    onOpenAuth,
    onOpenSearch,
    onOpenSettings,
    onOpenSuperCrew,
    onOpenInstall,
    onHoldSession,
    actions,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const path = useLocation().pathname
    const activeProjectId = useAppStore((s) => s.activeProjectId)
    const setIsSuperCrewOpen = useAppStore((s) => s.setIsSuperCrewOpen)
    const { data: sessionsData, isLoading, isError, refetch } = useSessions()
    const installWay = useInstallWay()

    // session urls are /sessions/<slug>, so only the bare list page counts as Sessions
    const isSessionsActive =
        path === '/sessions' || path === '/all-projects' || path === '/projects'
    const isPullRequestsActive = getViewForPath(path) === 'pullrequests'
    const isSuperCrewActive = getViewForPath(path) === 'supercrew'
    const isSettingsActive = getViewForPath(path) === 'profile'
    const isOnSession =
        path !== '/' &&
        !isSessionsActive &&
        !isPullRequestsActive &&
        !isSuperCrewActive &&
        !isSettingsActive

    const recent = React.useMemo(
        () =>
            (sessionsData?.sessions || [])
                .filter((s) => !s.isArchived && s.type !== 'SEARCH')
                .sort(
                    (a, b) =>
                        (new Date(b.updatedAt).getTime() || 0) -
                        (new Date(a.updatedAt).getTime() || 0)
                )
                .slice(0, RECENT_LIMIT),
        [sessionsData?.sessions]
    )

    const focusTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (focusTimerRef.current) clearTimeout(focusTimerRef.current)
        },
        []
    )

    const startNew = () =>
        closeThen(() => {
            if (onNewThread) onNewThread()
            else if (onHomeClick) onHomeClick()
            else navigate('/')
            window.dispatchEvent(new CustomEvent('december:new-session'))
            if (focusTimerRef.current) clearTimeout(focusTimerRef.current)
            focusTimerRef.current = setTimeout(() => {
                focusTimerRef.current = null
                document.getElementById('home-prompt-textarea')?.focus()
            }, 50)
        })

    const requireAuth = (fn: () => void) => (isAuthenticated ? fn() : closeThen(onOpenAuth))

    const recentRows: React.ReactNode[] = recent.map((s, index) => (
        <RecentSheetRow
            key={s.id}
            session={s}
            isCurrent={isOnSession && s.id === activeProjectId}
            onOpen={() => closeThen(() => onOpenProject(s.id))}
            onHold={() => onHoldSession({ session: s, index })}
        />
    ))
    if (actions.notice) {
        recentRows.unshift(
            <div
                key="action-notice"
                role="status"
                className="h-10 px-2.5 flex items-center text-[13px] text-[#E5B567]"
            >
                {actions.notice}
            </div>
        )
    }
    const undo = actions.undo
    if (undo && !recent.some((s) => s.id === undo.session.id)) {
        recentRows.splice(
            Math.min(undo.index, recentRows.length),
            0,
            <div
                key="archived-undo"
                className="h-10 px-2.5 flex items-center justify-between text-[13px] text-[#8F8E8D]"
            >
                Archived
                <button
                    type="button"
                    onClick={actions.undoArchive}
                    className="font-medium text-[#E8E8E8] outline-none cursor-pointer"
                >
                    Undo
                </button>
            </div>
        )
    }

    return (
        <div className="flex flex-col pb-1">
            <SheetRow
                icon={
                    // A29: 19px wide in the 17px place of the other icons, so "New" starts on
                    // the edge of the labels below
                    <span className="-mx-px w-[19px] h-[19px] rounded-full bg-[#333333] flex items-center justify-center">
                        <Icons.Plus className="w-2.5 h-2.5 text-[#E8E8E8]" strokeWidth={2.5} />
                    </span>
                }
                label="New"
                onClick={startNew}
            />
            <SheetRow
                icon={<Icons.Search className="w-[17px] h-[17px]" />}
                label="Search"
                onClick={() => requireAuth(() => closeThen(onOpenSearch))}
            />
            <SheetRow
                icon={<Icons.CrewDots className="w-[17px] h-[17px]" />}
                label="Super Crew"
                trailing={<WaitlistTag />}
                active={isSuperCrewActive}
                // E1-A: Super Crew is a level of this sheet, like Settings
                onClick={() =>
                    requireAuth(() => {
                        setIsSuperCrewOpen(false)
                        onOpenSuperCrew()
                    })
                }
            />
            <SheetRow
                icon={<Icons.Folder className="w-[17px] h-[17px]" />}
                label="Sessions"
                active={isSessionsActive}
                onClick={() => closeThen(onSessions)}
            />
            <SheetRow
                icon={<Icons.GitPullRequest className="w-[17px] h-[17px]" />}
                label="Pull requests"
                active={isPullRequestsActive}
                onClick={() => requireAuth(() => closeThen(() => navigate('/pull-requests')))}
            />
            <SheetRow
                icon={<Icons.Settings className="w-[17px] h-[17px]" />}
                label="Settings"
                active={isSettingsActive}
                onClick={onOpenSettings}
            />
            {/* W2-A: gone once December is installed, or where the browser cannot install it */}
            {isAuthenticated && installWay && (
                <SheetRow
                    icon={<Smartphone className="w-[17px] h-[17px]" strokeWidth={1.8} />}
                    label="Install app"
                    onClick={() =>
                        installWay === 'steps' ? onOpenInstall() : void openInstallPrompt()
                    }
                />
            )}

            {isAuthenticated && (isLoading || isError || recent.length > 0 || actions.undo) && (
                <>
                    <div className="px-2.5 pt-3 pb-1 text-[11px] font-medium text-[#8F8E8D]">
                        Recent
                    </div>
                    {isLoading && !sessionsData ? (
                        // five rows at real height, so the sheet does not grow when they load (P5-b)
                        [70, 55, 62, 48, 66].map((w) => (
                            <div key={w} className="h-10 px-2.5 flex items-center">
                                <div
                                    className="h-2.5 rounded bg-[#262626]"
                                    style={{ width: `${w}%` }}
                                />
                            </div>
                        ))
                    ) : isError && !sessionsData ? (
                        <div className="h-10 px-2.5 flex items-center justify-between text-[13px] text-[#8F8E8D]">
                            Could not load sessions
                            <button
                                type="button"
                                onClick={() => void refetch()}
                                className="btn-press rounded-lg border border-[#383736] px-2.5 py-0.5 text-[12px] font-medium text-[#D6D5C9] active:bg-[#242323] outline-none cursor-pointer"
                            >
                                Try again
                            </button>
                        </div>
                    ) : (
                        recentRows
                    )}
                </>
            )}
        </div>
    )
}

const AccountRow: React.FC<{ onOpenInbox: () => void; unread: boolean }> = ({
    onOpenInbox,
    unread,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const { data: profile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: isAuthenticated,
    })
    const name = profile?.name || 'Account'
    return (
        <div className="flex items-center gap-2 pt-0.5">
            <button
                type="button"
                onClick={() => closeThen(() => navigate('/settings/account'))}
                className="flex-1 min-w-0 flex items-center gap-2 h-10 px-1.5 rounded-[10px] text-left active:bg-[#242424] outline-none cursor-pointer"
            >
                <LetterAvatar name={name} className="w-6 h-6 text-[10.5px]" />
                <span className="text-[13px] text-[#CBCACA] truncate">{name}</span>
            </button>
            <button
                type="button"
                onClick={onOpenInbox}
                aria-label="Inbox"
                className="relative w-[34px] h-[34px] flex items-center justify-center rounded-[10px] text-[#8F8E8D] active:bg-[#252525] outline-none cursor-pointer"
            >
                <Inbox className="w-[17px] h-[17px]" strokeWidth={1.8} />
                {unread && (
                    <span className="absolute top-[6px] right-[6px] w-[7px] h-[7px] rounded-full bg-[#87B2F4] border-[1.5px] border-[#1E1E1E]" />
                )}
            </button>
        </div>
    )
}

const inboxActionClass =
    'w-7 h-7 -mr-1 flex items-center justify-center rounded-lg text-[#919191] active:text-[#D6D5D4] active:bg-[#262626] outline-none cursor-pointer'

/** as tall as the empty inbox: the ⋯ menu always fits, and the first message moves nothing */
const INBOX_SHEET_CLASS = 'min-h-[calc(280px+max(10px,env(safe-area-inset-bottom)))]'

/** M4-B: the inbox header's ⋯ menu, the same items and colours as the Recent ⋯ menu */
const InboxMenu: React.FC<{
    onMarkAllRead: () => void
    onClearRead: () => void
    onSettings: () => void
}> = ({ onMarkAllRead, onClearRead, onSettings }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    const ref = React.useRef<HTMLDivElement | null>(null)
    React.useEffect(() => {
        if (!isOpen) return
        const onDown = (e: PointerEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) setIsOpen(false)
        }
        document.addEventListener('pointerdown', onDown)
        return () => document.removeEventListener('pointerdown', onDown)
    }, [isOpen])
    // back closes this menu first, then the inbox (B8-A)
    const { closeThen } = useBackToClose({ isOpen, onClose: () => setIsOpen(false) })
    const items = [
        { label: 'Mark all read', icon: CheckCheck, run: onMarkAllRead },
        { label: 'Delete all read', icon: Trash2, run: onClearRead },
        { label: 'Settings', icon: Settings, run: onSettings },
    ]
    return (
        <div ref={ref} className="relative">
            <button
                type="button"
                aria-label="Inbox options"
                aria-expanded={isOpen}
                onClick={() => setIsOpen((v) => !v)}
                className={inboxActionClass}
            >
                <MoreHorizontal className="w-4 h-4" strokeWidth={2} />
            </button>
            {isOpen && (
                <div
                    role="menu"
                    className="absolute right-0 top-8 z-20 w-[200px] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl p-1 flex flex-col animate-popover-in"
                >
                    {items.map(({ label, icon: ItemIcon, run }) => (
                        <button
                            key={label}
                            type="button"
                            role="menuitem"
                            onClick={() => closeThen(run)}
                            // A26: the sizes of a sheet row (SheetRow): 40px, 14px medium
                            className="flex items-center gap-2.5 h-10 px-2.5 rounded-[10px] text-left text-[14px] font-medium text-[#EDEDEF] active:bg-[#2A2A2A] outline-none cursor-pointer"
                        >
                            <ItemIcon className="w-4 h-4 text-[#8E8D8C]" />
                            {label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}

const SWIPE_PX = 80

/**
 * One inbox row on the phone (inbox S1-S5, P1): the title, one grey line, the time and the
 * unread dot. Swipe left deletes, swipe right marks read or unread; a short swipe snaps back.
 */
const InboxRow: React.FC<{
    n: Notification
    onPick: (n: Notification) => void
    onToggleRead: (n: Notification) => void
    onDelete: (n: Notification) => void
}> = ({ n, onPick, onToggleRead, onDelete }) => {
    const [dx, setDx] = React.useState(0)
    // the live offset: pointerup can run before the render that holds the last move
    const dxRef = React.useRef(0)
    const startRef = React.useRef<{ x: number; y: number; id: number } | null>(null)
    const swipingRef = React.useRef(false)
    // a swipe ends with a click on the row; this skips that click
    const skipClickRef = React.useRef(false)

    const end = () => {
        const moved = dxRef.current
        dxRef.current = 0
        startRef.current = null
        if (swipingRef.current) {
            skipClickRef.current = true
            if (moved <= -SWIPE_PX) onDelete(n)
            else if (moved >= SWIPE_PX) onToggleRead(n)
        }
        swipingRef.current = false
        setDx(0)
    }

    return (
        <div className="relative overflow-hidden rounded-[10px]">
            {dx < 0 && (
                <div className="absolute inset-0 flex items-center justify-end pr-4 bg-[#3A2321] text-[#F2B8B3] text-[12.5px] font-medium gap-1.5">
                    <Trash2 className="w-[15px] h-[15px]" strokeWidth={1.8} />
                    Delete
                </div>
            )}
            {dx > 0 && (
                <div className="absolute inset-0 flex items-center pl-4 bg-[#1E2A3A] text-[#B5CFF8] text-[12.5px] font-medium gap-1.5">
                    {n.isRead ? (
                        <Mail className="w-[15px] h-[15px]" strokeWidth={1.8} />
                    ) : (
                        <MailOpen className="w-[15px] h-[15px]" strokeWidth={1.8} />
                    )}
                    {n.isRead ? 'Unread' : 'Read'}
                </div>
            )}
            <div
                role="button"
                tabIndex={0}
                data-testid="inbox-row"
                onPointerDown={(e) => {
                    if (e.pointerType === 'mouse') return
                    startRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
                    swipingRef.current = false
                }}
                onPointerMove={(e) => {
                    const start = startRef.current
                    if (!start) return
                    const x = e.clientX - start.x
                    const y = e.clientY - start.y
                    if (!swipingRef.current) {
                        if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(y)) return
                        swipingRef.current = true
                        try {
                            e.currentTarget.setPointerCapture(start.id)
                        } catch {
                            // Intentionally swallowed: the pointer is already gone; the swipe still ends on pointerup
                        }
                    }
                    dxRef.current = Math.max(-140, Math.min(140, x))
                    setDx(dxRef.current)
                }}
                onPointerUp={end}
                onPointerCancel={end}
                onClick={() => {
                    if (skipClickRef.current) {
                        skipClickRef.current = false
                        return
                    }
                    onPick(n)
                }}
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onPick(n)
                    }
                }}
                style={{
                    transform: dx ? `translateX(${dx}px)` : undefined,
                    touchAction: 'pan-y',
                }}
                className={cn(
                    'relative w-full flex flex-col gap-0.5 px-2.5 py-2.5 rounded-[10px] text-left bg-[#1E1E1E] active:bg-[#2A2A2A] outline-none cursor-pointer',
                    !dx && 'transition-transform duration-150'
                )}
            >
                <span className="flex items-center justify-between gap-2">
                    {/* read titles go grey so unread ones stand out (L2) */}
                    <span
                        className={cn(
                            'text-[13.5px] font-medium truncate',
                            n.isRead ? 'text-[#A3A2A1]' : 'text-[#EDEDEF]'
                        )}
                    >
                        {n.title}
                    </span>
                    <span className="shrink-0 flex items-center gap-[5px]">
                        <span className="text-[11px] text-[#7B7A79]">{shortTime(n.createdAt)}</span>
                        {!n.isRead && (
                            <span
                                aria-label="Unread"
                                className="w-1.5 h-1.5 rounded-full bg-[#87B2F4]"
                            />
                        )}
                    </span>
                </span>
                {/* S3-B: one line of the message */}
                <span className="block text-[12.5px] leading-[1.4] text-[#919191] truncate">
                    {n.message}
                </span>
            </div>
        </div>
    )
}

const InboxList: React.FC<{
    emptyText?: string
    items: Notification[]
    isLoading: boolean
    /** N1: the load failed and there is nothing to show */
    isError?: boolean
    onRetry?: () => void
    /** N4: why an action failed, at the top of the list */
    notice?: string | null
    hasMore: boolean
    onMore: () => void
    onPick: (n: Notification) => void
    onToggleRead: (n: Notification) => void
    onDelete: (n: Notification) => void
}> = ({
    emptyText = 'No notifications',
    items,
    isLoading,
    isError = false,
    onRetry,
    notice,
    hasMore,
    onMore,
    onPick,
    onToggleRead,
    onDelete,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    // N5: the grey rows of the desktop inbox, on the edge of the real rows
    if (isLoading) return <InboxSkeleton className="py-2.5" />
    if (isError && onRetry) return <InboxLoadError size="phone" onRetry={onRetry} />
    const noticeLine = notice ? (
        <InboxNotice text={notice} className="h-10 px-2.5 flex items-center text-[13px]" />
    ) : null
    // D1: the inbox tray drawing (88 px, smaller than the list pages), then one title
    if (items.length === 0)
        return (
            <div className="flex flex-col">
                {noticeLine}
                <div className="flex flex-col items-center py-10 text-center">
                    <div className="mb-3 h-[77px] w-[88px] max-w-full text-[#8A8987]">
                        <ListArt kind="inbox" strokePx={1.8} widthPx={88} />
                    </div>
                    <div className="text-[15px] font-medium text-[#D6D5C9]">{emptyText}</div>
                </div>
            </div>
        )
    // M2-B: a row with a link opens it; the message view is for rows with no link
    const open = (n: Notification) => {
        const link = n.link
        if (!link) {
            onPick(n)
            return
        }
        if (!n.isRead) onToggleRead(n)
        if (link.startsWith('/')) closeThen(() => openAppLink(link, navigate))
        else window.open(link, '_blank', 'noopener,noreferrer')
    }
    return (
        <div className="flex flex-col pb-2">
            {noticeLine}
            {items.map((n) => (
                <InboxRow
                    key={n.id}
                    n={n}
                    onPick={open}
                    onToggleRead={onToggleRead}
                    onDelete={onDelete}
                />
            ))}
            {hasMore && (
                <button
                    type="button"
                    onClick={onMore}
                    className="h-9 text-[12.5px] text-[#919191] active:text-[#D6D5D4] outline-none cursor-pointer"
                >
                    Show more
                </button>
            )}
        </div>
    )
}

// the Open button's words, shared with the desktop popover
export { openLabelForLink }

const NoteDetail: React.FC<{ note: Notification }> = ({ note }) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const open = () => {
        const link = note.link
        if (!link) return
        if (link.startsWith('/')) closeThen(() => openAppLink(link, navigate))
        else window.open(link, '_blank', 'noopener,noreferrer')
    }
    return (
        <div className="flex flex-col px-3.5 pb-3">
            <span className="text-[15px] font-semibold text-[#EDEDED]">{note.title}</span>
            <span className="mt-0.5 text-[11.5px] text-[#7B7A79]">{exactTime(note.createdAt)}</span>
            <p className="mt-2.5 text-[14px] leading-[1.5] text-[#B9B8B7] whitespace-pre-wrap">
                {note.message}
            </p>
            {note.link && (
                <button
                    type="button"
                    onClick={open}
                    className="btn-press mt-4 h-10 w-full rounded-[10px] bg-[#E8E8E8] text-[#141414] text-[13px] font-medium flex items-center justify-center gap-1 outline-none cursor-pointer active:bg-white"
                >
                    {openLabelForLink(note.link)}
                    {!note.link.startsWith('/') && <LinkArrow />}
                </button>
            )}
        </div>
    )
}

/** options for a held Recent row: the Sessions page items, Delete asks with a second tap */
const SessionLevel: React.FC<{
    held: HeldSession
    actions: SessionActions
    onDone: () => void
}> = ({ held, actions, onDone }) => {
    const { closeThen } = useBottomSheet()
    const { session, index } = held
    const links = useSessionLinks()(session)
    // "Link copied" shows for a moment, then the sheet goes back like after the other rows
    const { isLinkCopied, copyLink } = useCopySessionLink(onDone)
    return (
        <div className="flex flex-col pb-1">
            <SessionSheetItems
                isArchived={Boolean(session.isArchived)}
                isPinned={Boolean(session.isPinned)}
                onTogglePin={() => {
                    actions.togglePin(session)
                    onDone()
                }}
                canStop={canStopSession(session)}
                onOpenPullRequest={links.onOpenPullRequest}
                onNewInRepo={links.onNewInRepo}
                onCopyLink={() => copyLink(session.id)}
                isLinkCopied={isLinkCopied}
                onInsights={() => actions.openDialog('insights', session.id, session)}
                onReport={() => actions.openDialog('report', session.id)}
                onRename={() => closeThen(() => actions.openRename(session))}
                onTags={() => closeThen(() => actions.openTags(session))}
                onToggleArchive={() => {
                    actions.toggleArchive(session, index)
                    onDone()
                }}
                onStop={() => {
                    actions.stop(session.id)
                    onDone()
                }}
                onDelete={() => {
                    actions.deleteNow(session.id)
                    onDone()
                }}
                confirmDelete
            />
        </div>
    )
}

export const MobileMenuSheet: React.FC<MobileMenuSheetProps> = (props) => {
    const { isAuthenticated, onNewThread, onHomeClick, onOpenProject, onOpenAuth } = props
    const navigate = useNavigate()
    const isOpen = useAppStore((s) => s.isMobileSidebarOpen)
    const setIsOpen = useAppStore((s) => s.setIsMobileSidebarOpen)
    const start = useAppStore((s) => s.mobileSheetStart)
    const landedLevels = useAppStore((s) => s.mobileSheetLevels)
    // the open levels, first one at the bottom: each is one back step (B1-A)
    const [levels, setLevels] = React.useState<Level[]>([start])
    const level = levels[levels.length - 1] ?? start
    /** opens a level on top, or goes back to it when it is open under this one */
    const setLevel = React.useCallback((next: Level) => {
        setLevels((open) => {
            const index = open.indexOf(next)
            return index === -1 ? [...open, next] : open.slice(0, index + 1)
        })
    }, [])
    const goUp = React.useCallback(
        () => setLevels((open) => (open.length > 1 ? open.slice(0, -1) : open)),
        []
    )
    const onUp = levels.length > 1 ? goUp : undefined
    const [note, setNote] = React.useState<Notification | null>(null)
    const [held, setHeld] = React.useState<HeldSession | null>(null)
    const [isSearchOpen, setIsSearchOpen] = React.useState(false)
    const [isFeedbackOpen, setIsFeedbackOpen] = React.useState(false)
    // the Super Crew level's screens; they start again each time the level opens
    const superCrew = useSuperCrewIntro(isOpen && level === 'supercrew')

    // archiving or deleting the session on screen closes the sheet and lands on home (M4-a)
    const actions = useSessionActions(() => {
        setIsOpen(false)
        if (onNewThread) onNewThread()
        else if (onHomeClick) onHomeClick()
        else navigate('/')
    })

    // set while it renders, not in an effect: the sheet counts its levels when it opens
    const openedOn = isOpen ? start : null
    const [lastOpenedOn, setLastOpenedOn] = React.useState<Level | null>(null)
    if (openedOn !== lastOpenedOn) {
        setLastOpenedOn(openedOn)
        if (openedOn) {
            setLevels((landedLevels as Level[] | null) ?? [openedOn])
            setNote(null)
        }
    }

    // back from a page that was opened from the sheet (a settings page) lands on the sheet's
    // history entry: the sheet opens again on the levels it had
    const location = useLocation()
    const navigationType = useNavigationType()
    const isPhone = useIsPhone()
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    const prevLocationRef = React.useRef(location)
    React.useEffect(() => {
        const prev = prevLocationRef.current
        prevLocationRef.current = location
        if (navigationType !== 'POP' || prev.key === location.key || !isPhone) return
        if (useAppStore.getState().isMobileSidebarOpen) return
        const landed = readLandedLevels()
        // a held session or a notification is not in the entry: up to the level before it
        const gone = landed?.findIndex((name) => name === 'session' || name === 'note') ?? -1
        const open = gone === -1 ? landed : landed?.slice(0, gone)
        if (open?.length) openMobileSheet(open[0] as MobileSheetStart, open)
    }, [location, navigationType, isPhone, openMobileSheet])

    // All or Mentions (K3-B), same filter as the desktop popover
    const [inboxFilter, setInboxFilter] = React.useState<InboxFilter>('all')
    const inbox = useInbox(
        isOpen && (level === 'inbox' || level === 'note') && isAuthenticated,
        inboxFilter
    )
    const { data: unreadData } = useQuery({
        queryKey: ['notifications-unread-count'],
        queryFn: notificationAPI.getUnreadCount,
        enabled: isAuthenticated,
        // the socket pushes new items (useNotificationLive); this poll is the fallback
        refetchInterval: unreadRefetchInterval,
    })
    const unread = (unreadData?.count ?? 0) > 0

    const close = React.useCallback(() => setIsOpen(false), [setIsOpen])

    const goBack = React.useCallback(() => {
        // K1-A: one screen back, then the menu (or close, when it opened on Super Crew)
        if (level === 'supercrew') {
            return superCrewBack(superCrew, onUp)
        }
        // on the level the sheet opened on, back closes it
        if (!onUp) return false
        onUp()
        return true
    }, [level, onUp, superCrew])
    // the screens of the Super Crew intro are back steps too
    const depth =
        levels.length + (level === 'supercrew' && superCrew.canBack ? superCrew.current : 0)

    const pickNote = (n: Notification) => {
        if (!n.isRead) inbox.markAsRead.mutate(n.id)
        setNote({ ...n, isRead: true })
        setLevel('note')
    }

    let header: React.ReactNode = null
    let body: React.ReactNode
    let footer: React.ReactNode = null
    if (level === 'menu') {
        body = (
            <MenuLevel
                {...props}
                onOpenSearch={() => {
                    useAppStore.getState().setIsSuperCrewOpen(false)
                    setIsSearchOpen(true)
                }}
                onOpenInbox={() => setLevel('inbox')}
                onOpenSettings={() => setLevel('settings')}
                onOpenSuperCrew={() => setLevel('supercrew')}
                onOpenInstall={() => setLevel('install')}
                onHoldSession={(next) => {
                    setHeld(next)
                    setLevel('session')
                }}
                actions={actions}
            />
        )
        footer = isAuthenticated ? (
            <AccountRow unread={unread} onOpenInbox={() => setLevel('inbox')} />
        ) : null
    } else if (level === 'session' && held) {
        header = (
            <SheetHeader
                title={held.session.title || held.session.projectName || 'Untitled session'}
                onBack={() => setLevel('menu')}
            />
        )
        body = (
            <SessionLevel
                key={held.session.id}
                held={held}
                actions={actions}
                onDone={() => setLevel('menu')}
            />
        )
    } else if (level === 'settings') {
        // opened over a settings page there is nothing under it: ‹ goes to the menu
        header = <SheetHeader title="Settings" onBack={onUp ?? (() => setLevels(['menu']))} />
        body = (
            <MobileSettingsLevel
                isAuthenticated={isAuthenticated}
                onOpenAuth={onOpenAuth}
                onSendFeedback={() => setIsFeedbackOpen(true)}
            />
        )
    } else if (level === 'install') {
        header = <SheetHeader title="Install app" onBack={onUp} />
        body = <InstallSteps />
    } else if (level === 'supercrew') {
        header = <SuperCrewSheetHeader intro={superCrew} onMenu={onUp} />
        body = <SuperCrewSheetBody intro={superCrew} />
    } else if (level === 'inbox') {
        header = (
            <>
                <SheetHeader
                    title="Inbox"
                    rows
                    onBack={onUp}
                    action={
                        inbox.isInboxEmpty ? (
                            // nothing to mark or delete: one tap to the only thing left
                            <button
                                type="button"
                                aria-label="Settings"
                                onClick={() => setLevel('settings')}
                                className={inboxActionClass}
                            >
                                <Settings className="w-4 h-4" strokeWidth={2} />
                            </button>
                        ) : (
                            <InboxMenu
                                onMarkAllRead={() => inbox.markAllAsRead.mutate()}
                                onClearRead={() => inbox.clearRead.mutate()}
                                onSettings={() => setLevel('settings')}
                            />
                        )
                    }
                />
                {/* A19: the tabs start on the edge of the rows, 20px */}
                <div className="flex items-center gap-1 pl-5 pr-3.5 pb-1.5">
                    {(['all', 'mentions'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setInboxFilter(value)}
                            aria-pressed={inboxFilter === value}
                            className={cn(
                                'pr-2.5 py-0.5 text-[13px] font-medium outline-none cursor-pointer',
                                inboxFilter === value
                                    ? 'text-[#EDEDEF]'
                                    : 'text-[#8E8D8C] active:text-[#EDEDEF]'
                            )}
                        >
                            {value === 'all' ? 'All' : 'Mentions'}
                        </button>
                    ))}
                </div>
            </>
        )
        body = (
            <PanelErrorBoundary title="Inbox could not load" size="small" className="py-16">
                <InboxList
                    emptyText={inboxFilter === 'mentions' ? 'No mentions' : 'No notifications'}
                    items={inbox.notifications}
                    isLoading={inbox.isLoading}
                    isError={inbox.isError}
                    onRetry={() => void inbox.refetch()}
                    notice={inbox.notice}
                    hasMore={!!inbox.hasNextPage}
                    onMore={() => inbox.fetchNextPage()}
                    onPick={pickNote}
                    onToggleRead={(n) =>
                        n.isRead ? inbox.markAsUnread.mutate(n.id) : inbox.markAsRead.mutate(n.id)
                    }
                    onDelete={(n) => inbox.remove.mutate(n.id)}
                />
            </PanelErrorBoundary>
        )
    } else {
        // delete is a quiet icon in the header (D1), no confirm: it is one notification
        header = (
            <SheetHeader
                title="Inbox"
                onBack={() => setLevel('inbox')}
                action={
                    note ? (
                        <button
                            type="button"
                            aria-label="Delete notification"
                            onClick={() => {
                                inbox.remove.mutate(note.id)
                                setLevel('inbox')
                            }}
                            className="w-7 h-7 -mr-1 flex items-center justify-center rounded-lg text-[#919191] active:text-[#D6D5D4] active:bg-[#262626] outline-none cursor-pointer"
                        >
                            <Trash2 className="w-[15px] h-[15px]" strokeWidth={1.8} />
                        </button>
                    ) : null
                }
            />
        )
        body = note ? <NoteDetail note={note} /> : null
    }

    return (
        <>
            <BottomSheet
                isOpen={isOpen}
                onClose={close}
                onBack={goBack}
                depth={depth}
                levels={levels}
                header={header}
                footer={footer}
                className={
                    level === 'supercrew'
                        ? SUPER_CREW_SHEET_CLASS
                        : level === 'inbox'
                          ? INBOX_SHEET_CLASS
                          : undefined
                }
                ariaLabel={
                    level === 'menu'
                        ? 'Menu'
                        : level === 'settings'
                          ? 'Settings'
                          : level === 'session'
                            ? 'Session options'
                            : level === 'supercrew'
                              ? 'Super Crew'
                              : 'Inbox'
                }
            >
                {body}
            </BottomSheet>
            <SearchModal
                isOpen={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
                onNewThread={isAuthenticated ? onNewThread : onOpenAuth}
                onOpenSession={(sessionId) => onOpenProject(sessionId)}
                onHome={onHomeClick}
                isAuthenticated={isAuthenticated}
            />
            {actions.modals}
            <ProfileFeedbackModal
                isOpen={isFeedbackOpen}
                onClose={() => setIsFeedbackOpen(false)}
            />
        </>
    )
}
