import { useQuery } from '@tanstack/react-query'
import {
    Trash2,
    ArrowLeft,
    ArrowUpRight,
    MoreHorizontal,
    Settings,
    CheckCheck,
    Mail,
    MailOpen,
} from 'lucide-react'
import React, { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import type { InboxFilter, Notification } from '@/features/notification/api/notification'

import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { notificationAPI } from '@/features/notification/api/notification'
import { useInbox } from '@/features/notification/hooks/useInbox'
import {
    KIND_ICON,
    actionLabel,
    groupByDay,
    notificationKind,
} from '@/features/notification/lib/notificationKind'
import {
    isAppLink,
    openLabelForLink,
    shortTime,
} from '@/features/notification/lib/notificationLinks'
import { ListArt } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'

interface NotificationsPopoverProps {
    isOpen: boolean
    anchorRef: React.RefObject<HTMLElement | null>
    onClose: () => void
    onSettings?: () => void
}

// D1-B: 320 x 400, lower when the window is short
const POPOVER_WIDTH = 320
const POPOVER_HEIGHT = 400

const menuItemClass =
    'flex items-center gap-2.5 w-full px-2 py-1 rounded-lg hover:bg-[#252525] text-[#CBCACA] hover:text-white transition-colors text-left text-[12px] cursor-pointer outline-none group'

const iconButtonClass =
    'flex items-center justify-center w-6 h-6 rounded-md hover:bg-[#252525] text-[#8F8E8D] hover:text-[#CBCACA] transition-colors outline-none cursor-pointer'

/** the small grey tooltip used across the sidebar, to the right of the button */
const Tip: React.FC<{ label: string; side?: 'right' | 'below' }> = ({ label, side = 'below' }) => (
    <span
        className={`absolute z-50 hidden group-hover/tip:flex items-center bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-md whitespace-nowrap animate-popover-in pointer-events-none ${
            side === 'right'
                ? 'top-1/2 -translate-y-1/2 left-[calc(100%+8px)]'
                : 'top-[calc(100%+6px)] right-0'
        }`}
    >
        <span className="text-[10.5px] font-medium text-[#EDEDEF]">{label}</span>
    </span>
)

const InboxRow: React.FC<{
    notification: Notification
    onOpen: (n: Notification) => void
    onAction: (n: Notification) => void
    onToggleRead: (n: Notification) => void
    onDelete: (n: Notification) => void
}> = ({ notification, onOpen, onAction, onToggleRead, onDelete }) => {
    const Icon = KIND_ICON[notificationKind(notification)]
    const action = actionLabel(notification)
    const unread = !notification.isRead
    return (
        <div
            role="button"
            tabIndex={0}
            data-testid="inbox-row"
            onClick={() => onOpen(notification)}
            onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpen(notification)
                }
            }}
            className="relative group/notif flex gap-[9px] px-2 py-[7px] rounded-lg cursor-pointer transition-colors hover:bg-[#252525] focus-visible:bg-[#252525] outline-none"
        >
            {/* D2-B: what the item is about, brighter while unread */}
            <Icon
                aria-hidden="true"
                className={`w-[15px] h-[15px] shrink-0 mt-[1px] ${
                    unread ? 'text-[#CBCACA]' : 'text-[#7B7A79]'
                }`}
                strokeWidth={1.8}
            />
            <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-1.5 h-[18px]">
                    <span
                        className={`text-[13px] font-medium truncate ${
                            unread ? 'text-white' : 'text-[#A3A2A1] group-hover/notif:text-white'
                        }`}
                    >
                        {notification.title}
                    </span>
                    <span
                        className="shrink-0 flex items-center gap-[5px] group-hover/notif:hidden group-focus-within/notif:hidden"
                        title={new Date(notification.createdAt).toLocaleString()}
                    >
                        <span className="text-[11px] text-[#7B7A79]">
                            {shortTime(notification.createdAt)}
                        </span>
                        {unread && (
                            <span
                                aria-label="Unread"
                                className="w-1.5 h-1.5 rounded-full bg-[#87B2F4]"
                            />
                        )}
                    </span>
                    {/* D4-B: read or unread, then delete, in place of the time */}
                    <span className="shrink-0 hidden group-hover/notif:flex group-focus-within/notif:flex items-center gap-0.5 -my-1 -mr-1">
                        <button
                            type="button"
                            aria-label={unread ? 'Mark read' : 'Mark unread'}
                            title={unread ? 'Mark read' : 'Mark unread'}
                            onClick={(e) => {
                                e.stopPropagation()
                                onToggleRead(notification)
                            }}
                            className="w-[22px] h-5 flex items-center justify-center rounded-[5px] text-[#8F8E8D] hover:text-white hover:bg-white/[0.08] outline-none cursor-pointer"
                        >
                            {unread ? (
                                <MailOpen className="w-[13px] h-[13px]" strokeWidth={1.8} />
                            ) : (
                                <Mail className="w-[13px] h-[13px]" strokeWidth={1.8} />
                            )}
                        </button>
                        <button
                            type="button"
                            aria-label="Delete notification"
                            title="Delete"
                            onClick={(e) => {
                                e.stopPropagation()
                                onDelete(notification)
                            }}
                            className="w-[22px] h-5 flex items-center justify-center rounded-[5px] text-[#8F8E8D] hover:text-white hover:bg-white/[0.08] outline-none cursor-pointer"
                        >
                            <Trash2 className="w-[13px] h-[13px]" strokeWidth={1.8} />
                        </button>
                    </span>
                </div>
                <p className="text-[12px] text-[#8F8E8D] group-hover/notif:text-[#A3A2A1] line-clamp-2 leading-[1.4]">
                    {notification.message}
                </p>
                {/* D8-B: one button on items that wait: Answer, Continue, Add credits */}
                {action && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation()
                            onAction(notification)
                        }}
                        className="mt-[5px] self-start px-[9px] py-[3px] rounded-[7px] border border-[#2E2D2C] bg-[#252525] hover:bg-[#2C2C2C] text-[11.5px] font-medium text-[#E8E8E8] hover:text-white transition-colors outline-none cursor-pointer"
                    >
                        {action}
                    </button>
                )}
            </div>
        </div>
    )
}

export const NotificationsPopover: React.FC<NotificationsPopoverProps> = ({
    isOpen,
    anchorRef,
    onClose,
    onSettings,
}) => {
    const popoverRef = useRef<HTMLDivElement | null>(null)
    const navigate = useNavigate()
    const [position, setPosition] = useState<{
        bottom: number
        left: number
        width: number
        height: number
    } | null>(null)

    const [selectedNotification, setSelectedNotification] = useState<Notification | null>(null)

    // All or Mentions (K3-B); the shared hook keeps the unread badge in the right shape
    const [filter, setFilter] = useState<InboxFilter>('all')
    const inbox = useInbox(isOpen, filter)
    const { notifications, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = inbox

    // D6-C: the unread mentions count beside the Mentions filter (same cache as the bell)
    const { data: unreadData } = useQuery({
        queryKey: ['notifications-unread-count'],
        queryFn: notificationAPI.getUnreadCount,
        enabled: isOpen,
    })
    const unreadMentions = unreadData?.mentions ?? 0

    const [isMenuOpen, setIsMenuOpen] = useState(false)
    const menuRef = useRef<HTMLDivElement | null>(null)
    const menuTriggerRef = useRef<HTMLButtonElement | null>(null)

    React.useLayoutEffect(() => {
        if (!isOpen || !anchorRef.current || typeof window === 'undefined') {
            return
        }

        const updatePosition = () => {
            const anchor = anchorRef.current
            if (!anchor) return

            const rect = cssRect(anchor)
            const viewport = viewportSize()
            const popoverWidth = Math.min(POPOVER_WIDTH, viewport.width - 20)
            const left = Math.max(10, Math.min(rect.left, viewport.width - popoverWidth - 10))

            setPosition({
                bottom: viewport.height - rect.top + 12,
                left,
                width: popoverWidth,
                // keep 10px free above it on a short window
                height: Math.max(240, Math.min(POPOVER_HEIGHT, rect.top - 22)),
            })
        }

        updatePosition()
        window.addEventListener('resize', updatePosition)

        return () => {
            window.removeEventListener('resize', updatePosition)
        }
    }, [anchorRef, isOpen])

    // reset selected notification and menu when popover closes
    useEffect(() => {
        if (!isOpen) {
            setSelectedNotification(null)
            setIsMenuOpen(false)
        }
    }, [isOpen])

    useEffect(() => {
        if (!isMenuOpen) return

        const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
            const target = e.target as Node | null
            if (
                menuRef.current &&
                !menuRef.current.contains(target) &&
                menuTriggerRef.current &&
                !menuTriggerRef.current.contains(target)
            ) {
                setIsMenuOpen(false)
            }
        }

        document.addEventListener('mousedown', handleOutsideClick)
        document.addEventListener('touchstart', handleOutsideClick)
        return () => {
            document.removeEventListener('mousedown', handleOutsideClick)
            document.removeEventListener('touchstart', handleOutsideClick)
        }
    }, [isMenuOpen])

    React.useEffect(() => {
        if (!isOpen) return

        const handlePointerDown = (event: MouseEvent | TouchEvent) => {
            const target = event.target as Node | null
            if (
                (target && popoverRef.current?.contains(target)) ||
                (target && anchorRef.current?.contains(target))
            ) {
                return
            }
            onClose()
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                if (selectedNotification) {
                    setSelectedNotification(null)
                } else {
                    onClose()
                }
            }
        }

        document.addEventListener('mousedown', handlePointerDown)
        document.addEventListener('touchstart', handlePointerDown)
        document.addEventListener('keydown', handleKeyDown)

        return () => {
            document.removeEventListener('mousedown', handlePointerDown)
            document.removeEventListener('touchstart', handlePointerDown)
            document.removeEventListener('keydown', handleKeyDown)
        }
    }, [anchorRef, isOpen, onClose, selectedNotification])

    if (!isOpen || !position || typeof document === 'undefined') {
        return null
    }

    // I1: an app path opens in this tab and closes the inbox; another site opens a new tab
    const openLink = (link: string) => {
        if (isAppLink(link)) {
            onClose()
            navigate(link)
        } else {
            window.open(link, '_blank', 'noopener,noreferrer')
        }
    }

    // D3-B: a row with a link opens it at once; the detail view is for rows with no link
    const handleOpen = (notification: Notification) => {
        if (!notification.isRead) {
            inbox.markAsRead.mutate(notification.id)
        }
        if (notification.link) {
            openLink(notification.link)
            return
        }
        setSelectedNotification({ ...notification, isRead: true })
    }

    const toggleRead = (notification: Notification) => {
        if (notification.isRead) inbox.markAsUnread.mutate(notification.id)
        else inbox.markAsRead.mutate(notification.id)
    }

    const shellStyle: React.CSSProperties = {
        bottom: position.bottom,
        left: Math.max(10, position.left),
        width: position.width,
        height: position.height,
    }
    const shellClass =
        'fixed z-[100] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-lg p-1 pointer-events-auto animate-popover-in flex flex-col font-sans'

    // --- detail view (D12-B) ---
    if (selectedNotification) {
        const note = selectedNotification
        return createPortal(
            <div ref={popoverRef} className={shellClass} style={shellStyle}>
                <div className="flex items-center justify-between gap-1 px-1 py-0.5 shrink-0">
                    <button
                        onClick={() => setSelectedNotification(null)}
                        className="text-[#CBCACA] hover:text-white transition-colors p-1 rounded-md hover:bg-[#252525] outline-none cursor-pointer"
                        aria-label="Back"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex items-center gap-0.5">
                        <button
                            type="button"
                            aria-label="Mark unread"
                            title="Mark unread"
                            onClick={() => {
                                inbox.markAsUnread.mutate(note.id)
                                setSelectedNotification(null)
                            }}
                            className={iconButtonClass}
                        >
                            <Mail className="w-3.5 h-3.5" strokeWidth={1.8} />
                        </button>
                        <button
                            type="button"
                            aria-label="Delete notification"
                            title="Delete"
                            onClick={() => {
                                inbox.remove.mutate(note.id)
                                setSelectedNotification(null)
                            }}
                            className={iconButtonClass}
                        >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.8} />
                        </button>
                    </div>
                </div>

                <div className="h-[1px] bg-[#2B2A29] mx-1 my-0.5 shrink-0" />

                <div
                    className="px-2.5 py-2 flex flex-col gap-2 overflow-y-auto"
                    style={{ scrollbarWidth: 'none' }}
                >
                    <div>
                        <h3 className="text-[13px] font-medium text-white leading-snug">
                            {note.title}
                        </h3>
                        <span className="block text-[11px] text-[#7B7A79] mt-0.5">
                            {new Date(note.createdAt).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                            })}
                        </span>
                    </div>
                    <p className="text-[12px] text-[#CBCACA] leading-[1.45] whitespace-pre-wrap">
                        {note.message}
                    </p>
                    {note.link && (
                        <button
                            type="button"
                            onClick={() => openLink(note.link as string)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#2E2D2C] bg-[#252525]/50 hover:bg-[#252525] rounded-lg text-[11.5px] font-medium text-[#CBCACA] hover:text-white transition-colors w-fit shadow-sm mt-1 cursor-pointer outline-none"
                        >
                            {openLabelForLink(note.link)}
                            {!isAppLink(note.link) && <ArrowUpRight className="w-3 h-3" />}
                        </button>
                    )}
                </div>
            </div>,
            document.body
        )
    }

    const groups = groupByDay<Notification>(notifications)

    // --- list view ---
    return createPortal(
        <div ref={popoverRef} className={shellClass} style={shellStyle}>
            <div className="flex items-center justify-between px-1.5 py-0.5 shrink-0 relative">
                <div className="flex items-center -ml-1.5">
                    {(['all', 'mentions'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setFilter(value)}
                            aria-pressed={filter === value}
                            className={`px-2 py-0.5 rounded-md text-[13px] font-medium transition-colors outline-none cursor-pointer ${
                                filter === value
                                    ? 'text-white'
                                    : 'text-[#8F8E8D] hover:text-[#CBCACA]'
                            }`}
                        >
                            {value === 'all' ? 'All' : 'Mentions'}
                            {value === 'mentions' && unreadMentions > 0 && (
                                <span className="ml-1 text-[11px] text-[#87B2F4]">
                                    {unreadMentions > 99 ? '99+' : unreadMentions}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
                <div className="flex items-center gap-0.5 -mr-1">
                    {/* D7-B: one click, no menu */}
                    <button
                        type="button"
                        aria-label="Mark all read"
                        onClick={() => inbox.markAllAsRead.mutate()}
                        className={`relative group/tip ${iconButtonClass}`}
                    >
                        <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.8} />
                        <Tip label="Mark all read" />
                    </button>
                    <div className="relative">
                        <button
                            ref={menuTriggerRef}
                            type="button"
                            aria-label="More options"
                            onClick={(e) => {
                                e.stopPropagation()
                                setIsMenuOpen(!isMenuOpen)
                            }}
                            className={`relative group/tip ${iconButtonClass}`}
                        >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                            {!isMenuOpen && <Tip label="More options" />}
                        </button>
                        {isMenuOpen && (
                            <div
                                ref={menuRef}
                                className="absolute right-0 top-7 z-[110] w-[150px] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl p-1 flex flex-col animate-popover-in"
                            >
                                <button
                                    type="button"
                                    onClick={() => {
                                        onSettings?.()
                                        onClose()
                                        setIsMenuOpen(false)
                                    }}
                                    className={menuItemClass}
                                >
                                    <Settings
                                        className="w-3.5 h-3.5 text-[#CBCACA] group-hover:text-white transition-colors"
                                        strokeWidth={1.5}
                                    />
                                    <span>Settings</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        inbox.clearRead.mutate()
                                        setIsMenuOpen(false)
                                    }}
                                    className={menuItemClass}
                                >
                                    <Trash2
                                        className="w-3.5 h-3.5 text-[#CBCACA] group-hover:text-white transition-colors"
                                        strokeWidth={1.5}
                                    />
                                    <span>Delete all read</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <div className="h-[1px] bg-[#2B2A29] mx-1 mb-0.5 shrink-0" />

            <div
                className="flex-1 overflow-y-auto"
                style={{ scrollbarWidth: 'none' }}
                onScroll={(e) => {
                    const target = e.currentTarget
                    if (
                        target.scrollHeight - target.scrollTop - target.clientHeight < 50 &&
                        hasNextPage &&
                        !isFetchingNextPage
                    ) {
                        fetchNextPage()
                    }
                }}
            >
                {/* P4: a bad notification breaks only this list, not the app */}
                <PanelErrorBoundary
                    title="Inbox could not load"
                    size="small"
                    className="h-full"
                    render={() =>
                        isLoading || isSkeletonPreviewActive() ? (
                            <div className="flex flex-col gap-2 px-2 py-1.5">
                                {[
                                    { titleW: 'w-[140px]', descW: 'w-[200px]', timeW: 'w-[24px]' },
                                    { titleW: 'w-[170px]', descW: 'w-[220px]', timeW: 'w-[20px]' },
                                    { titleW: 'w-[120px]', descW: 'w-[180px]', timeW: 'w-[22px]' },
                                ].map((item, i) => (
                                    <div key={i} className="flex items-start gap-[9px] py-1">
                                        <Skeleton className="h-[15px] w-[15px] rounded-full bg-white/[0.05] shrink-0" />
                                        <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                                            <div className="flex items-center justify-between">
                                                <Skeleton
                                                    className={`h-3 ${item.titleW} bg-white/[0.04] rounded`}
                                                />
                                                <Skeleton
                                                    className={`h-2.5 ${item.timeW} bg-white/[0.03] rounded`}
                                                />
                                            </div>
                                            <Skeleton
                                                className={`h-2.5 ${item.descW} bg-white/[0.025] rounded`}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : notifications.length === 0 ? (
                            // D1 + DM-A: the inbox tray drawing, small (72 px), one title, no helper text
                            <div className="flex flex-col items-center justify-center h-full min-h-[200px] px-4 text-center">
                                <div className="mb-2 h-[63px] w-[72px] text-[#8A8987]">
                                    <ListArt kind="inbox" strokePx={1.6} widthPx={72} />
                                </div>
                                <h3 className="text-[12px] font-medium text-[#D6D5C9]">
                                    {filter === 'mentions' ? 'No mentions' : 'No notifications'}
                                </h3>
                            </div>
                        ) : (
                            <div className="flex flex-col px-0.5 pb-0.5">
                                {groups.map((group) => (
                                    <div key={group.label} className="flex flex-col">
                                        {/* D5-B: Today, Yesterday, Earlier */}
                                        <div className="px-2 pt-2 pb-0.5 text-[11px] font-medium text-[#8F8E8D]">
                                            {group.label}
                                        </div>
                                        {group.items.map((notification) => (
                                            <InboxRow
                                                key={notification.id}
                                                notification={notification}
                                                onOpen={handleOpen}
                                                onAction={handleOpen}
                                                onToggleRead={toggleRead}
                                                onDelete={(n) => inbox.remove.mutate(n.id)}
                                            />
                                        ))}
                                    </div>
                                ))}
                                {isFetchingNextPage && (
                                    <div className="flex items-center justify-center py-1.5">
                                        <span className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                                    </div>
                                )}
                            </div>
                        )
                    }
                />
            </div>
        </div>,
        document.body
    )
}
