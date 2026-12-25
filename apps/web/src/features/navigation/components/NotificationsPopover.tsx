import {
    Trash2,
    ArrowLeft,
    ArrowUpRight,
    MoreHorizontal,
    Settings,
    CheckCheck,
    X,
} from 'lucide-react'
import React, { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import type { InboxFilter, Notification } from '@/features/notification/api/notification'

import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { useInbox } from '@/features/notification/hooks/useInbox'
import {
    isAppLink,
    openLabelForLink,
    shortTime,
} from '@/features/notification/lib/notificationLinks'
import { openAppLink } from '@/features/notification/lib/openSession'
import { ListArt } from '@/features/sessions/components/ListParts'
import {
    MenuRow,
    SESSION_MENU_WIDTH,
    menuIconClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'
import { cn } from '@/shared/lib/utils'

interface NotificationsPopoverProps {
    isOpen: boolean
    anchorRef: React.RefObject<HTMLElement | null>
    onClose: () => void
    onSettings?: () => void
}

// D1-B: 320 x 400, lower when the window is short
const POPOVER_WIDTH = 320
const POPOVER_HEIGHT = 400

// the colours of the Recent ⋯ menu (SessionMenu): #2A2A2A hover, #EDEDEF text, grey icons
const iconButtonClass =
    'flex items-center justify-center w-6 h-6 rounded-md hover:bg-[#2A2A2A] text-[#8E8D8C] hover:text-[#EDEDEF] transition-colors outline-none cursor-pointer'

/** the small grey tooltip used across the sidebar, below the button */
const Tip: React.FC<{ label: string }> = ({ label }) => (
    <span className="absolute z-50 hidden group-hover/tip:flex items-center bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-md whitespace-nowrap animate-popover-in pointer-events-none top-[calc(100%+6px)] right-0">
        <span className="text-[10.5px] font-medium text-[#EDEDEF]">{label}</span>
    </span>
)

/**
 * one inbox row (inbox S1-S7): the title, one grey line, the time and the unread dot. no
 * icon, no button: the row opens its link. on hover the time gives way to one ×
 */
const InboxRow: React.FC<{
    notification: Notification
    onOpen: (n: Notification) => void
    onDelete: (n: Notification) => void
}> = ({ notification, onOpen, onDelete }) => {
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
            className="group/notif flex flex-col gap-px px-2 py-1.5 rounded-md cursor-pointer transition-colors hover:bg-[#2A2A2A] focus-visible:bg-[#2A2A2A] outline-none"
        >
            <div className="flex items-center justify-between gap-2 h-[18px]">
                <span
                    className={cn(
                        'text-[13px] font-medium truncate',
                        unread
                            ? 'text-[#EDEDEF]'
                            : 'text-[#A3A2A1] group-hover/notif:text-[#EDEDEF]'
                    )}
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
                {/* S7-B: one × in place of the time */}
                <button
                    type="button"
                    aria-label="Delete notification"
                    title="Delete"
                    onClick={(e) => {
                        e.stopPropagation()
                        onDelete(notification)
                    }}
                    className="shrink-0 hidden group-hover/notif:flex group-focus-within/notif:flex w-[22px] h-5 -my-1 -mr-1 items-center justify-center rounded-[5px] text-[#8E8D8C] hover:text-[#EDEDEF] hover:bg-white/[0.08] outline-none cursor-pointer"
                >
                    <X className="w-3 h-3" strokeWidth={2} />
                </button>
            </div>
            <p className="text-[12px] leading-[1.4] text-[#8F8E8D] truncate">
                {notification.message}
            </p>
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

    // the ⋯ menu opens like the Recent ⋯ menu: its left edge at the ⋯, so it comes out of the
    // inbox over the page. it sits in the body, so the inbox does not hold it inside
    const [menuPlace, setMenuPlace] = useState<{ top: number; left: number } | null>(null)
    const isMenuOpen = menuPlace !== null
    const closeMenu = React.useCallback(() => setMenuPlace(null), [])
    const menuRef = useRef<HTMLDivElement | null>(null)
    const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
    useMenuKeys(isMenuOpen, menuRef, menuTriggerRef, closeMenu)

    const toggleMenu = (button: HTMLButtonElement) => {
        if (isMenuOpen) {
            closeMenu()
            return
        }
        const rect = cssRect(button)
        setMenuPlace({
            top: rect.bottom + 6,
            left: Math.max(10, Math.min(rect.left, viewportSize().width - SESSION_MENU_WIDTH - 10)),
        })
    }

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
            setMenuPlace(null)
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
                setMenuPlace(null)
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
                (target && menuRef.current?.contains(target)) ||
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
            openAppLink(link, navigate)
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

    const shellStyle: React.CSSProperties = {
        bottom: position.bottom,
        left: Math.max(10, position.left),
        width: position.width,
        height: position.height,
    }
    // the Recent ⋯ menu's panel: same border, fill and shadow
    const shellClass =
        'fixed z-[100] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl p-1 pointer-events-auto animate-popover-in flex flex-col font-sans'

    // --- detail view (S8-B: back and delete) ---
    if (selectedNotification) {
        const note = selectedNotification
        return createPortal(
            <div ref={popoverRef} className={shellClass} style={shellStyle}>
                <div className="flex items-center justify-between gap-1 px-1 py-0.5 shrink-0">
                    <button
                        onClick={() => setSelectedNotification(null)}
                        className={iconButtonClass}
                        aria-label="Back"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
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

                <div className="h-[1px] bg-[#2B2A29] mx-1 my-0.5 shrink-0" />

                <div
                    className="px-2.5 py-2 flex flex-col gap-2 overflow-y-auto"
                    style={{ scrollbarWidth: 'none' }}
                >
                    <div>
                        <h3 className="text-[13px] font-medium text-[#EDEDEF] leading-snug">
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
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#2E2D2C] hover:bg-[#2A2A2A] rounded-lg text-[11.5px] font-medium text-[#EDEDEF] transition-colors w-fit mt-1 cursor-pointer outline-none"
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
                            className={cn(
                                'px-2 py-0.5 rounded-md text-[13px] font-medium transition-colors outline-none cursor-pointer',
                                filter === value
                                    ? 'text-[#EDEDEF]'
                                    : 'text-[#8E8D8C] hover:text-[#EDEDEF]'
                            )}
                        >
                            {value === 'all' ? 'All' : 'Mentions'}
                        </button>
                    ))}
                </div>
                {/* S6-B: one ⋯ menu, in the Recent ⋯ menu's look */}
                <div className="relative -mr-1">
                    <button
                        ref={menuTriggerRef}
                        type="button"
                        aria-label="More options"
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={(e) => {
                            e.stopPropagation()
                            toggleMenu(e.currentTarget)
                        }}
                        className={cn('relative group/tip', iconButtonClass)}
                    >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                        {!isMenuOpen && <Tip label="More options" />}
                    </button>
                    {menuPlace &&
                        createPortal(
                            <div
                                ref={menuRef}
                                role="menu"
                                aria-label="Inbox options"
                                className={cn('fixed', sessionMenuPanelClass)}
                                style={menuPlace}
                            >
                                {[
                                    {
                                        id: 'read-all',
                                        label: 'Mark all read',
                                        icon: <CheckCheck className={menuIconClass} />,
                                        onClick: () => {
                                            inbox.markAllAsRead.mutate()
                                            closeMenu()
                                        },
                                    },
                                    {
                                        id: 'clear-read',
                                        label: 'Delete all read',
                                        icon: <Trash2 className={menuIconClass} />,
                                        onClick: () => {
                                            inbox.clearRead.mutate()
                                            closeMenu()
                                        },
                                    },
                                    {
                                        id: 'settings',
                                        label: 'Settings',
                                        icon: <Settings className={menuIconClass} />,
                                        onClick: () => {
                                            closeMenu()
                                            onSettings?.()
                                            onClose()
                                        },
                                    },
                                ].map((row) => (
                                    <MenuRow key={row.id} row={row} />
                                ))}
                            </div>,
                            document.body
                        )}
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
                                    <div key={i} className="flex items-start py-1">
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
                            <div className="flex flex-col px-0.5 py-0.5">
                                {notifications.map((notification) => (
                                    <InboxRow
                                        key={notification.id}
                                        notification={notification}
                                        onOpen={handleOpen}
                                        onDelete={(n) => inbox.remove.mutate(n.id)}
                                    />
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
