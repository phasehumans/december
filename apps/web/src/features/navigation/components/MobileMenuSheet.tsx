import { useQuery } from '@tanstack/react-query'
import {
    ArrowUpRight,
    CheckCheck,
    Inbox,
    Mail,
    MailOpen,
    MoreHorizontal,
    Settings,
    Trash2,
} from 'lucide-react'
import React from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'

import { SearchModal } from './SearchModal'

import type { InboxFilter, Notification } from '@/features/notification/api/notification'
import type { BackendSession } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { getViewForPath } from '@/app/types'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { notificationAPI } from '@/features/notification/api/notification'
import { useInbox } from '@/features/notification/hooks/useInbox'
import {
    KIND_ICON,
    actionLabel,
    groupByDay,
    notificationKind,
} from '@/features/notification/lib/notificationKind'
import { openLabelForLink, shortTime } from '@/features/notification/lib/notificationLinks'
import { profileAPI } from '@/features/profile/api/profile'
import {
    FROM_SETTINGS_SHEET,
    MobileSettingsLevel,
} from '@/features/profile/components/MobileSettingsLevel'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { LetterAvatar } from '@/features/profile/components/ProfileSettingsContent'
import { ListArt } from '@/features/sessions/components/ListParts'
import { SessionSheetItems } from '@/features/sessions/components/SessionMenu'
import { useCopySessionLink } from '@/features/sessions/hooks/useCopySessionLink'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'
import { useSessions } from '@/features/sessions/hooks/useSessions'
import { canStopSession } from '@/features/sessions/lib/stopSessions'
import {
    SUPER_CREW_SHEET_CLASS,
    SuperCrewSheetBody,
    SuperCrewSheetHeader,
    superCrewBack,
} from '@/features/supercrew/components/SuperCrewSheetLevel'
import { useSuperCrewIntro } from '@/features/supercrew/hooks/useSuperCrewIntro'
import {
    BottomSheet,
    SheetHeader,
    SheetRow,
    useBottomSheet,
} from '@/shared/components/ui/BottomSheet'
import { Icons } from '@/shared/components/ui/Icons'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// phones only: the menu sheet (M-C). nav rows, the last 5 sessions, then the account row
// with the inbox bell. settings, the inbox and one notification slide in as levels of the
// same sheet. holding a Recent row opens its options as a level too (P3-b).

type Level = 'menu' | 'settings' | 'inbox' | 'note' | 'session' | 'supercrew'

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

    const cancel = () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        start.current = null
    }
    React.useEffect(() => cancel, [])

    const starting = session.vmStatus === 'PROVISIONING'
    const running = session.vmStatus === 'RUNNING'
    return (
        <button
            type="button"
            onPointerDown={(e) => {
                held.current = false
                start.current = { x: e.clientX, y: e.clientY }
                if (timer.current) clearTimeout(timer.current)
                timer.current = setTimeout(() => {
                    held.current = true
                    timer.current = null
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
                'w-full flex items-center gap-2 h-9 px-2.5 rounded-[10px] text-left text-[13px] text-[#CBCACA] outline-none cursor-pointer select-none [-webkit-touch-callout:none]',
                isCurrent ? 'bg-[#262626]' : 'active:bg-[#242424]'
            )}
        >
            {(running || starting) && (
                <span
                    className={cn(
                        'w-1.5 h-1.5 rounded-full shrink-0',
                        starting ? 'bg-[#E5B567]' : 'bg-[#4ADE80]'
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
            <span className="text-[11.5px] text-[#7B7A79] shrink-0">
                {formatRelativeTime(session.updatedAt)}
            </span>
        </button>
    )
}

const MenuLevel: React.FC<
    MobileMenuSheetProps & {
        onOpenSearch: () => void
        onOpenInbox: () => void
        onOpenSettings: () => void
        onOpenSuperCrew: () => void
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
    onHoldSession,
    actions,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const path = useLocation().pathname
    const activeProjectId = useAppStore((s) => s.activeProjectId)
    const setIsSuperCrewOpen = useAppStore((s) => s.setIsSuperCrewOpen)
    const { data: sessionsData, isLoading, isError, refetch } = useSessions()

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
                className="h-9 px-2.5 flex items-center text-[13px] text-[#E5B567]"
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
                className="h-9 px-2.5 flex items-center justify-between text-[13px] text-[#8F8E8D]"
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
                    <span className="w-[19px] h-[19px] rounded-full bg-[#333333] flex items-center justify-center">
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
                trailing={
                    <span className="text-[10px] font-medium text-[#8F8E8D] border border-[#383735] rounded-full px-1.5 leading-4">
                        Soon
                    </span>
                }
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

            {isAuthenticated && (isLoading || isError || recent.length > 0 || actions.undo) && (
                <>
                    <div className="px-2.5 pt-3 pb-1 text-[11px] font-medium text-[#8F8E8D]">
                        Recent
                    </div>
                    {isLoading && !sessionsData ? (
                        // five rows at real height, so the sheet does not grow when they load (P5-b)
                        [70, 55, 62, 48, 66].map((w) => (
                            <div key={w} className="h-9 px-2.5 flex items-center">
                                <div
                                    className="h-2.5 rounded bg-[#262626]"
                                    style={{ width: `${w}%` }}
                                />
                            </div>
                        ))
                    ) : isError && !sessionsData ? (
                        <div className="h-9 px-2.5 flex items-center justify-between text-[13px] text-[#8F8E8D]">
                            Could not load sessions
                            <button
                                type="button"
                                onClick={() => void refetch()}
                                className="rounded-lg border border-[#383736] px-2.5 py-0.5 text-[12px] font-medium text-[#D6D5C9] active:bg-[#242323] outline-none cursor-pointer"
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

/** M4-B: the inbox header's ⋯ menu, the same items as the desktop popover */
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
    const items = [
        { label: 'Mark all read', icon: CheckCheck, run: onMarkAllRead },
        { label: 'Clear read', icon: Trash2, run: onClearRead },
        { label: 'Settings', icon: Settings, run: onSettings },
    ]
    return (
        <div ref={ref} className="relative">
            <button
                type="button"
                aria-label="Inbox options"
                aria-expanded={isOpen}
                onClick={() => setIsOpen((v) => !v)}
                className="w-7 h-7 -mr-1 flex items-center justify-center rounded-lg text-[#919191] active:text-[#D6D5D4] active:bg-[#262626] outline-none cursor-pointer"
            >
                <MoreHorizontal className="w-4 h-4" strokeWidth={2} />
            </button>
            {isOpen && (
                <div
                    role="menu"
                    className="absolute right-0 top-8 z-20 w-[200px] rounded-[14px] border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl p-1 flex flex-col animate-popover-in"
                >
                    {items.map(({ label, icon: ItemIcon, run }) => (
                        <button
                            key={label}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                setIsOpen(false)
                                run()
                            }}
                            className="flex items-center gap-2.5 px-2.5 py-2.5 rounded-[10px] text-left text-[13.5px] text-[#CBCACA] active:bg-[#262626] outline-none cursor-pointer"
                        >
                            <ItemIcon className="w-[15px] h-[15px]" strokeWidth={1.7} />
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
 * One inbox row on the phone (M1-B, M3-B, M6-B): the kind icon, two lines, the time and the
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
    const Icon = KIND_ICON[notificationKind(n)]
    const action = actionLabel(n)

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
                    'relative w-full flex items-start gap-2.5 px-2.5 py-2.5 rounded-[10px] text-left bg-[#1E1E1E] active:bg-[#242424] outline-none cursor-pointer',
                    !dx && 'transition-transform duration-150'
                )}
            >
                <Icon
                    aria-hidden="true"
                    className={cn(
                        'w-4 h-4 shrink-0 mt-[1px]',
                        n.isRead ? 'text-[#7B7A79]' : 'text-[#CBCACA]'
                    )}
                    strokeWidth={1.8}
                />
                <span className="flex-1 min-w-0">
                    <span className="flex items-center justify-between gap-2">
                        {/* read titles go grey so unread ones stand out (L2) */}
                        <span
                            className={cn(
                                'text-[13.5px] font-medium truncate',
                                n.isRead ? 'text-[#A3A2A1]' : 'text-[#EDEDED]'
                            )}
                        >
                            {n.title}
                        </span>
                        <span className="shrink-0 flex items-center gap-[5px]">
                            <span className="text-[11px] text-[#7B7A79]">
                                {shortTime(n.createdAt)}
                            </span>
                            {!n.isRead && (
                                <span
                                    aria-label="Unread"
                                    className="w-1.5 h-1.5 rounded-full bg-[#87B2F4]"
                                />
                            )}
                        </span>
                    </span>
                    {/* two lines of the message, most fit whole (L1) */}
                    <span className="block text-[12.5px] leading-[1.4] text-[#919191] line-clamp-2">
                        {n.message}
                    </span>
                    {action && (
                        <span className="block">
                            <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    onPick(n)
                                }}
                                className="mt-1.5 h-8 px-3 rounded-lg border border-[#2E2D2C] bg-[#252525] active:bg-[#2C2C2C] text-[12.5px] font-medium text-[#E8E8E8] outline-none cursor-pointer"
                            >
                                {action}
                            </button>
                        </span>
                    )}
                </span>
            </div>
        </div>
    )
}

const InboxList: React.FC<{
    emptyText?: string
    items: Notification[]
    isLoading: boolean
    hasMore: boolean
    onMore: () => void
    onPick: (n: Notification) => void
    onToggleRead: (n: Notification) => void
    onDelete: (n: Notification) => void
}> = ({
    emptyText = 'No notifications',
    items,
    isLoading,
    hasMore,
    onMore,
    onPick,
    onToggleRead,
    onDelete,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    if (isLoading)
        return (
            <div className="flex flex-col gap-3 px-3 py-2">
                {[80, 65, 72].map((w) => (
                    <div key={w} className="h-3 rounded bg-[#262626]" style={{ width: `${w}%` }} />
                ))}
            </div>
        )
    // D1: the inbox tray drawing (88 px, smaller than the list pages), then one title
    if (items.length === 0)
        return (
            <div className="flex flex-col items-center py-10 text-center">
                <div className="mb-3 h-[77px] w-[88px] max-w-full text-[#8A8987]">
                    <ListArt kind="inbox" strokePx={1.8} widthPx={88} />
                </div>
                <div className="text-[15px] font-medium text-[#D6D5C9]">{emptyText}</div>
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
        if (link.startsWith('/')) closeThen(() => navigate(link))
        else window.open(link, '_blank', 'noopener,noreferrer')
    }
    return (
        <div className="flex flex-col pb-2">
            {groupByDay<Notification>(items).map((group) => (
                <div key={group.label} className="flex flex-col">
                    {/* M7-B: Today, Yesterday, Earlier */}
                    <div className="px-2.5 pt-2.5 pb-0.5 text-[11.5px] font-medium text-[#8F8E8D]">
                        {group.label}
                    </div>
                    {group.items.map((n) => (
                        <InboxRow
                            key={n.id}
                            n={n}
                            onPick={open}
                            onToggleRead={onToggleRead}
                            onDelete={onDelete}
                        />
                    ))}
                </div>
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

/** exact time for the message view (M1-a): "Today, 2:14 PM", "Yesterday, 6:40 PM", "Nov 20, 9:02 AM" */
const exactTime = (iso?: string) => {
    if (!iso) return ''
    const date = new Date(iso)
    if (isNaN(date.getTime())) return ''
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    const days = Math.floor((startOfToday.getTime() - date.getTime()) / 86400000) + 1
    if (date >= startOfToday) return `Today, ${time}`
    if (days === 1) return `Yesterday, ${time}`
    const sameYear = date.getFullYear() === startOfToday.getFullYear()
    const day = date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        ...(sameYear ? {} : { year: 'numeric' }),
    })
    return `${day}, ${time}`
}

// the Open button's words, shared with the desktop popover
export { openLabelForLink }

const NoteDetail: React.FC<{ note: Notification }> = ({ note }) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const open = () => {
        const link = note.link
        if (!link) return
        if (link.startsWith('/')) closeThen(() => navigate(link))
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
                    className="mt-4 h-9 w-full rounded-[10px] bg-[#E8E8E8] text-[#141414] text-[13px] font-medium flex items-center justify-center gap-1 outline-none cursor-pointer active:bg-white"
                >
                    {openLabelForLink(note.link)}
                    {!note.link.startsWith('/') && <ArrowUpRight className="w-3.5 h-3.5" />}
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
                onFeedback={() => actions.openDialog('feedback', session.id)}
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
    const [level, setLevel] = React.useState<Level>(start)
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

    React.useEffect(() => {
        if (isOpen) {
            setLevel(start)
            setNote(null)
        }
    }, [isOpen, start])

    // a back swipe from a settings page that was opened from the Settings level opens that
    // level again, as the page's "‹ Back" does. the next back swipe closes it
    const location = useLocation()
    const navigationType = useNavigationType()
    const isPhone = useIsPhone()
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    const prevLocationRef = React.useRef(location)
    React.useEffect(() => {
        const prev = prevLocationRef.current
        prevLocationRef.current = location
        if (navigationType !== 'POP' || prev.key === location.key || !isPhone) return
        const cameFromSheet = Boolean(
            (prev.state as Record<string, unknown> | null)?.[FROM_SETTINGS_SHEET]
        )
        if (!cameFromSheet || getViewForPath(location.pathname) === 'profile') return
        openMobileSheet('settings')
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
        refetchInterval: 30 * 1000,
    })
    const unread = (unreadData?.count ?? 0) > 0

    const close = React.useCallback(() => setIsOpen(false), [setIsOpen])

    const goBack = React.useCallback(() => {
        // K1-A: one screen back, then the menu (or close, when it opened on Super Crew)
        if (level === 'supercrew') {
            return superCrewBack(superCrew, start === 'menu' ? () => setLevel('menu') : undefined)
        }
        if (level === 'note') {
            setLevel('inbox')
            return true
        }
        // opened from the bell or a settings page, back closes the sheet; from the menu it
        // goes back to the menu
        if ((level === 'inbox' || level === 'settings') && start === 'menu') {
            setLevel('menu')
            return true
        }
        return false
    }, [level, start, superCrew])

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
        header = <SheetHeader title="Settings" onBack={() => setLevel('menu')} />
        body = (
            <MobileSettingsLevel
                isAuthenticated={isAuthenticated}
                onOpenAuth={onOpenAuth}
                onSendFeedback={() => setIsFeedbackOpen(true)}
            />
        )
    } else if (level === 'supercrew') {
        header = (
            <SuperCrewSheetHeader
                intro={superCrew}
                onMenu={start === 'menu' ? () => setLevel('menu') : undefined}
            />
        )
        body = <SuperCrewSheetBody intro={superCrew} />
    } else if (level === 'inbox') {
        const unreadMentions = unreadData?.mentions ?? 0
        header = (
            <>
                <SheetHeader
                    title="Inbox"
                    onBack={start === 'menu' ? () => setLevel('menu') : undefined}
                    action={
                        <InboxMenu
                            onMarkAllRead={() => inbox.markAllAsRead.mutate()}
                            onClearRead={() => inbox.clearRead.mutate()}
                            onSettings={() => setLevel('settings')}
                        />
                    }
                />
                <div className="flex items-center gap-1 px-3.5 pb-1.5">
                    {(['all', 'mentions'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setInboxFilter(value)}
                            aria-pressed={inboxFilter === value}
                            className={cn(
                                'pr-2.5 py-0.5 text-[13px] font-medium outline-none cursor-pointer',
                                inboxFilter === value
                                    ? 'text-[#EDEDED]'
                                    : 'text-[#7B7A79] active:text-[#D6D5D4]'
                            )}
                        >
                            {value === 'all' ? 'All' : 'Mentions'}
                            {/* M5-C: unread mentions */}
                            {value === 'mentions' && unreadMentions > 0 && (
                                <span className="ml-1 text-[11.5px] text-[#87B2F4]">
                                    {unreadMentions > 99 ? '99+' : unreadMentions}
                                </span>
                            )}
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
                header={header}
                footer={footer}
                className={level === 'supercrew' ? SUPER_CREW_SHEET_CLASS : undefined}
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
