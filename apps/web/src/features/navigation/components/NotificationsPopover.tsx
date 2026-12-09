import { Trash2, ArrowLeft, ArrowUpRight, MoreHorizontal, Settings, CheckCheck } from 'lucide-react'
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
    } | null>(null)

    const [selectedNotification, setSelectedNotification] = useState<Notification | null>(null)

    // All or Mentions (K3-B); the shared hook keeps the unread badge in the right shape
    const [filter, setFilter] = useState<InboxFilter>('all')
    const inbox = useInbox(isOpen, filter)
    const { notifications, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = inbox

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
            const popoverWidth = Math.min(260, viewport.width - 20)
            const left = Math.max(10, Math.min(rect.left, viewport.width - popoverWidth - 10))

            setPosition({
                bottom: viewport.height - rect.top + 12,
                left,
                width: popoverWidth,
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

    const handleNotificationClick = (notification: Notification) => {
        if (!notification.isRead) {
            inbox.markAsRead.mutate(notification.id)
        }
        setSelectedNotification(notification)
    }

    // --- detail view ---
    if (selectedNotification) {
        return createPortal(
            <div
                ref={popoverRef}
                className="fixed z-[100] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-lg p-1 pointer-events-auto animate-in fade-in zoom-in-95 duration-200 flex flex-col font-sans"
                style={{
                    bottom: position.bottom,
                    left: Math.max(10, position.left),
                    width: position.width,
                    height: 290,
                }}
            >
                <div className="flex items-center gap-1 px-1 py-0.5 shrink-0">
                    <button
                        onClick={() => setSelectedNotification(null)}
                        className="text-[#CBCACA] hover:text-white transition-colors p-1 rounded-md hover:bg-[#252525] outline-none cursor-pointer"
                        aria-label="Back"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                </div>

                <div className="h-[1px] bg-[#2B2A29] mx-1 my-0.5 shrink-0" />

                <div
                    className="px-2 py-1.5 flex flex-col gap-2 overflow-y-auto"
                    style={{ scrollbarWidth: 'none' }}
                >
                    <div>
                        <h3 className="text-[12px] font-medium text-white leading-snug">
                            {selectedNotification.title}
                        </h3>
                        <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[9.5px] text-[#8F8E8D]">
                                {new Date(selectedNotification.createdAt).toLocaleString(
                                    undefined,
                                    {
                                        month: 'short',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                    }
                                )}
                            </span>
                        </div>
                    </div>
                    <p className="text-[11px] text-[#CBCACA] leading-snug whitespace-pre-wrap mt-0.5">
                        {selectedNotification.message}
                    </p>
                    {selectedNotification.link && (
                        <button
                            type="button"
                            onClick={() => openLink(selectedNotification.link as string)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#2E2D2C] bg-[#252525]/50 hover:bg-[#252525] rounded-lg text-[10.5px] font-medium text-[#CBCACA] hover:text-white transition-colors w-fit shadow-sm mt-1 cursor-pointer outline-none"
                        >
                            {openLabelForLink(selectedNotification.link)}
                            {!isAppLink(selectedNotification.link) && (
                                <ArrowUpRight className="w-3 h-3" />
                            )}
                        </button>
                    )}
                </div>
            </div>,
            document.body
        )
    }

    // --- list view ---
    return createPortal(
        <div
            ref={popoverRef}
            className="fixed z-[100] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-lg p-1 pointer-events-auto animate-in fade-in zoom-in-95 duration-200 flex flex-col font-sans"
            style={{
                bottom: position.bottom,
                left: Math.max(10, position.left),
                width: position.width,
                height: 290,
            }}
        >
            <div className="flex items-center justify-between px-1.5 py-0.5 shrink-0 relative">
                <div className="flex items-center -ml-1.5">
                    {(['all', 'mentions'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setFilter(value)}
                            aria-pressed={filter === value}
                            className={`px-1.5 py-0.5 rounded-md text-[12px] font-medium transition-colors outline-none cursor-pointer ${
                                filter === value
                                    ? 'text-white'
                                    : 'text-[#8F8E8D] hover:text-[#CBCACA]'
                            }`}
                        >
                            {value === 'all' ? 'All' : 'Mentions'}
                        </button>
                    ))}
                </div>
                {/* 3 dots menu button */}
                <div className="relative">
                    <button
                        ref={menuTriggerRef}
                        onClick={(e) => {
                            e.stopPropagation()
                            setIsMenuOpen(!isMenuOpen)
                        }}
                        className="flex items-center justify-center w-6 h-6 rounded-md hover:bg-[#252525] text-[#8F8E8D] hover:text-[#CBCACA] transition-colors outline-none cursor-pointer group/dots"
                    >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                        <div className="absolute top-1/2 -translate-y-1/2 left-[calc(100%+8px)] z-50 hidden group-hover/dots:flex items-center gap-1.5 bg-[#1F1F1F] border border-[#282828] px-2 py-0.5 rounded-md shadow-none whitespace-nowrap animate-in fade-in zoom-in-95 duration-150 pointer-events-none">
                            <span className="text-[10.5px] font-medium text-[#EDEDEF]">
                                More options
                            </span>
                        </div>
                    </button>
                    {isMenuOpen && (
                        <div
                            ref={menuRef}
                            className="absolute right-0 top-7 z-[110] w-[145px] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl p-1 flex flex-col gap-0.5 animate-in fade-in zoom-in-95 duration-100"
                        >
                            <button
                                onClick={() => {
                                    onSettings?.()
                                    onClose()
                                    setIsMenuOpen(false)
                                }}
                                className="flex items-center gap-2.5 w-full px-2 py-1 rounded-lg hover:bg-[#252525] text-[#CBCACA] hover:text-white transition-colors text-left text-[11.5px] cursor-pointer outline-none group"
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
                                    inbox.markAllAsRead.mutate()
                                    setIsMenuOpen(false)
                                }}
                                className="flex items-center gap-2.5 w-full px-2 py-1 rounded-lg hover:bg-[#252525] text-[#CBCACA] hover:text-white transition-colors text-left text-[11.5px] cursor-pointer outline-none group"
                            >
                                <CheckCheck
                                    className="w-3.5 h-3.5 text-[#CBCACA] group-hover:text-white transition-colors"
                                    strokeWidth={1.5}
                                />
                                <span>Mark all read</span>
                            </button>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    inbox.clearRead.mutate()
                                    setIsMenuOpen(false)
                                }}
                                className="flex items-center gap-2.5 w-full px-2 py-1 rounded-lg hover:bg-[#252525] text-[#CBCACA] hover:text-white transition-colors text-left text-[11.5px] cursor-pointer outline-none group"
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

            <div className="h-[1px] bg-[#2B2A29] mx-1 mb-0.5 shrink-0" />

            <div
                className="flex-1 overflow-y-auto animate-in fade-in duration-300"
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
                    className="h-[230px]"
                    render={() =>
                        isLoading || isSkeletonPreviewActive() ? (
                            <div className="flex flex-col gap-2 px-2 py-1.5 animate-in fade-in duration-150">
                                {[
                                    {
                                        titleW: 'w-[110px]',
                                        descW: 'w-[140px]',
                                        timeW: 'w-[44px]',
                                        isUnread: true,
                                    },
                                    {
                                        titleW: 'w-[130px]',
                                        descW: 'w-[160px]',
                                        timeW: 'w-[36px]',
                                        isUnread: false,
                                    },
                                    {
                                        titleW: 'w-[95px]',
                                        descW: 'w-[120px]',
                                        timeW: 'w-[40px]',
                                        isUnread: false,
                                    },
                                ].map((item, i) => (
                                    <div key={i} className="flex items-start gap-2 py-1 px-0.5">
                                        <Skeleton className="h-3 w-3 rounded-full bg-white/[0.05] shrink-0 mt-0.5" />
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center justify-between">
                                                <Skeleton
                                                    className={`h-3 ${item.titleW} bg-white/[0.04] rounded`}
                                                />
                                                {item.isUnread && (
                                                    <Skeleton className="h-1.5 w-1.5 rounded-full bg-white/20 shrink-0" />
                                                )}
                                            </div>
                                            <Skeleton
                                                className={`h-2.5 ${item.descW} bg-white/[0.025] rounded`}
                                            />
                                            <Skeleton
                                                className={`h-2 ${item.timeW} bg-white/[0.02] rounded`}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : notifications.length === 0 ? (
                            // D1 + DM-A: the inbox tray drawing, small (72 px), one title, no helper text
                            <div className="flex flex-col items-center justify-center h-[230px] px-4 text-center animate-in fade-in duration-300">
                                <div className="mb-2 h-[63px] w-[72px] text-[#8A8987]">
                                    <ListArt kind="inbox" strokePx={1.6} widthPx={72} />
                                </div>
                                <h3 className="text-[12px] font-medium text-[#D6D5C9]">
                                    {filter === 'mentions' ? 'No mentions' : 'No notifications'}
                                </h3>
                            </div>
                        ) : (
                            <div className="flex flex-col gap-0.5 px-0.5 pb-0.5">
                                {notifications.map((notification) => (
                                    <div
                                        key={notification.id}
                                        onClick={() => handleNotificationClick(notification)}
                                        className={`relative group/notif flex flex-col gap-0.5 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                                            notification.isRead
                                                ? 'text-[#8F8E8D] hover:bg-[#252525]'
                                                : 'bg-transparent hover:bg-[#252525] text-white'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                                {!notification.isRead && (
                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#87B2F4] shrink-0" />
                                                )}
                                                <span
                                                    className={`text-[12px] font-medium truncate ${
                                                        notification.isRead
                                                            ? 'text-[#CBCACA] group-hover/notif:text-white'
                                                            : 'text-white'
                                                    }`}
                                                >
                                                    {notification.title}
                                                </span>
                                            </div>
                                            <span
                                                className="shrink-0 text-[10px] text-[#6F6E6D] group-hover/notif:opacity-0 transition-opacity"
                                                title={new Date(
                                                    notification.createdAt
                                                ).toLocaleString()}
                                            >
                                                {shortTime(notification.createdAt)}
                                            </span>
                                        </div>
                                        <p className="text-[10.5px] text-[#8F8E8D] group-hover/notif:text-[#CBCACA] line-clamp-2 mt-[1px] leading-snug pr-3">
                                            {notification.message}
                                        </p>

                                        {/* hover delete button */}
                                        <button
                                            type="button"
                                            aria-label="Delete notification"
                                            title="Delete notification"
                                            onClick={(e) => {
                                                e.preventDefault()
                                                e.stopPropagation()
                                                inbox.remove.mutate(notification.id)
                                            }}
                                            className="absolute top-1.5 right-1.5 p-1 rounded-md text-[#8F8E8D] hover:text-white hover:bg-white/[0.08] opacity-0 group-hover/notif:opacity-100 transition-all duration-150 outline-none cursor-pointer"
                                        >
                                            <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                                        </button>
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
