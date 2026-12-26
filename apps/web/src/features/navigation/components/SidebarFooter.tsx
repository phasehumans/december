import { useQuery } from '@tanstack/react-query'
import { Inbox, Copy, Check } from 'lucide-react'
import React, { useState, useRef } from 'react'

import cliCardDither from '../../../../assets/cli-card-dither.png'

import { NotificationsPopover } from './NotificationsPopover'

import type { SidebarFooterProps } from '@/features/navigation/types'

import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { notificationAPI } from '@/features/notification/api/notification'
import { profileAPI } from '@/features/profile/api/profile'
import { LetterAvatar } from '@/features/profile/components/ProfileSettingsContent'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { OPEN_INBOX_EVENT } from '@/shared/lib/appEvents'
import { CLI_INSTALL_COMMAND } from '@/shared/lib/cliInstallCommand'
import { unreadRefetchInterval } from '@/shared/lib/liveSocket'
import { cn } from '@/shared/lib/utils'

// the recording loads when the card first opens
const CliCardTerminal = React.lazy(() =>
    import('./CliCardTerminal').then((m) => ({ default: m.CliCardTerminal }))
)

export const SidebarFooter: React.FC<
    SidebarFooterProps & { user?: { name?: string }; onSignOut?: () => void }
> = ({ isAuthenticated, isCollapsed, onProfile, onOpenAuth, user, onSignOut }) => {
    const [isNotifPopoverOpen, setIsNotifPopoverOpen] = useState(false)
    const [showCliCard, setShowCliCard] = useState(false)
    const [isCopied, setIsCopied] = useState(false)
    const anchorRef = useRef<HTMLButtonElement>(null)
    const notifAnchorRef = useRef<HTMLButtonElement>(null)
    const hideTimeoutRef = useRef<any>(null)

    // "Open inbox" in the search modal
    React.useEffect(() => {
        const openInbox = () => setIsNotifPopoverOpen(true)
        window.addEventListener(OPEN_INBOX_EVENT, openInbox)
        return () => window.removeEventListener(OPEN_INBOX_EVENT, openInbox)
    }, [])

    React.useEffect(() => {
        const handler = () => setShowCliCard((prev) => !prev)
        window.addEventListener('open-cli-card', handler)
        return () => window.removeEventListener('open-cli-card', handler)
    }, [])

    React.useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            const el = document.getElementById('cli-popover-card')
            const btn = document.getElementById('try-cli-btn')
            if (el && !el.contains(e.target as Node) && btn && !btn.contains(e.target as Node)) {
                setShowCliCard(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    const { data: quickInfo } = useQuery({
        queryKey: ['quickinfo'],
        queryFn: profileAPI.getQuickInfo,
        enabled: isAuthenticated,
    })

    const { data: profile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: isAuthenticated,
    })

    const { data: unreadData } = useQuery({
        queryKey: ['notifications-unread-count'],
        queryFn: notificationAPI.getUnreadCount,
        enabled: isAuthenticated,
        // the socket pushes new items (useNotificationLive); this poll is the fallback
        refetchInterval: unreadRefetchInterval,
    })

    // only the plan is read here, which rarely changes: no read on every tab return (D10)
    const { data: overview } = useBillingOverview(isAuthenticated, { staleTime: 5 * 60 * 1000 })
    const isPro = (overview as any)?.plan === 'PRO'
    const hasUnread = (unreadData?.count ?? 0) > 0
    // D10-B: questions and mentions show as a number; other unread items keep the dot
    const waitingCount = (unreadData?.questions ?? 0) + (unreadData?.mentions ?? 0)

    const handleMouseEnter = () => {
        if (hideTimeoutRef.current) {
            clearTimeout(hideTimeoutRef.current)
            hideTimeoutRef.current = null
        }
        setShowCliCard(true)
    }

    const handleMouseLeave = () => {
        hideTimeoutRef.current = setTimeout(() => {
            setShowCliCard(false)
            hideTimeoutRef.current = null
        }, 300)
    }

    // the profile button shows its name in a tooltip only when the sidebar is closed
    const wrapProfileTooltip = (button: React.ReactElement) =>
        isCollapsed ? (
            <Tooltip content="Profile" position="right" usePortal>
                {button}
            </Tooltip>
        ) : (
            button
        )

    const handleCopy = (e: React.MouseEvent) => {
        e.stopPropagation()
        navigator.clipboard.writeText(CLI_INSTALL_COMMAND)
        setIsCopied(true)
        setTimeout(() => setIsCopied(false), 1500)
    }

    return (
        <div className="mt-auto flex flex-col w-full relative">
            <div
                className={cn(
                    'flex justify-center relative',
                    isCollapsed ? 'px-2 py-0 mb-0' : 'px-3 py-1.5 mb-2'
                )}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
            >
                <button
                    id="try-cli-btn"
                    onClick={() => setShowCliCard(!showCliCard)}
                    className={cn(
                        'upgrade-plan-btn flex items-center justify-center gap-1 rounded-full bg-transparent hover:bg-white/5 active:bg-white/5 transition-colors duration-300 text-[#CBCACA] hover:text-white font-medium outline-none mx-auto cursor-pointer overflow-hidden whitespace-nowrap',
                        // closed: no gap before the hidden label, so the star is on the centre
                        // line of the nav icons
                        isCollapsed
                            ? 'w-[32px] h-[32px] px-0 gap-0'
                            : 'px-2.5 py-[3px] w-fit text-[11px]'
                    )}
                    style={{
                        border: isCollapsed ? 'none' : '1px solid #383735',
                    }}
                >
                    <span className={isCollapsed ? 'text-[18px]' : 'text-[12px]'}>✱</span>
                    <span
                        className={cn(
                            'transition-[max-width,opacity] duration-200 ease-out overflow-hidden whitespace-nowrap',
                            isCollapsed
                                ? 'max-w-0 opacity-0 ml-0'
                                : 'max-w-[120px] opacity-100 ml-1'
                        )}
                    >
                        Try December CLI
                    </span>
                </button>

                {showCliCard && (
                    // framed picture like the announcement cards, then one 28px control. no title or
                    // text. 370px is the width at which the whole install command fits on one line
                    <div
                        id="cli-popover-card"
                        className="absolute bottom-11 left-3 w-[370px] p-[5px] z-[100] bg-[#1E1E1E] border border-[#2A2928] rounded-2xl shadow-lg shadow-black/40 flex flex-col animate-popover-in"
                    >
                        <a
                            href="https://www.npmjs.com/package/@trydecember/cli"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="December CLI on npm"
                            className="@container relative block w-full h-[218px] rounded-[11px] overflow-hidden cursor-pointer bg-white"
                        >
                            {/* the blue dither of the landing pictures (DitherPanel.astro, seed 4241):
                                one image pixel is one 2px dot */}
                            <img
                                src={cliCardDither}
                                alt=""
                                draggable={false}
                                className="absolute left-0 top-0 w-[358px] h-[218px] max-w-none [image-rendering:pixelated]"
                            />
                            <React.Suspense fallback={null}>
                                <CliCardTerminal />
                            </React.Suspense>
                        </a>
                        <div className="flex flex-col px-[3px] pt-[7px] pb-[3px]">
                            {/* Command box with copy button */}
                            <div className="flex items-center justify-between h-[28px] pl-2 pr-[3px] border border-[#2A2928] rounded-[8px]">
                                <div className="flex items-center truncate">
                                    <span className="text-[#7B7A79] mr-1.5 text-[10px] font-mono select-none">
                                        $
                                    </span>
                                    <span className="text-[#D6D5C9] text-[10px] font-mono truncate tracking-tight">
                                        {CLI_INSTALL_COMMAND}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    className={cn(
                                        iconButtonClass,
                                        'w-[22px] h-[22px] text-[#7B7A79] hover:text-[#D6D5C9] outline-none shrink-0'
                                    )}
                                    title="Copy command"
                                >
                                    {isCopied ? (
                                        <Check className="w-3.5 h-3.5 text-[#EDEDED]" />
                                    ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {isAuthenticated && !isCollapsed && (
                <div className="w-full border-t border-white/[0.04]"></div>
            )}
            <div
                className={cn(
                    'pb-1.5',
                    // closed: the same side padding as the nav icons above, so the inbox and
                    // the avatar are on their centre line
                    isCollapsed ? 'px-2 pt-[2px]' : 'px-[6px] pt-1'
                )}
            >
                {isAuthenticated && (
                    <>
                        <div
                            className={cn(
                                'flex items-center w-full',
                                isCollapsed ? 'flex-col-reverse gap-[2px]' : 'gap-0 justify-between'
                            )}
                        >
                            {wrapProfileTooltip(
                                <button
                                    ref={anchorRef}
                                    aria-label={isCollapsed ? 'Profile' : undefined}
                                    onClick={() => {
                                        if (onProfile) onProfile()
                                    }}
                                    className={cn(
                                        'flex items-center justify-center rounded-[10px] hover:bg-[#252525] active:bg-[#252525] transition-colors group outline-none min-w-0 relative',
                                        isCollapsed ? 'w-[32px] h-[32px]' : 'gap-2 px-1.5 py-[7px]'
                                    )}
                                    style={isCollapsed ? {} : { maxWidth: 'calc(100% - 28px)' }}
                                >
                                    {/* the letter avatar, the same as Account and the phone menu */}
                                    <LetterAvatar
                                        name={
                                            user?.name ||
                                            profile?.name ||
                                            quickInfo?.fullName ||
                                            'A'
                                        }
                                        className={
                                            isCollapsed
                                                ? 'w-[26px] h-[26px] text-[11px]'
                                                : 'w-[24px] h-[24px] text-[10.5px]'
                                        }
                                    />
                                    {!isCollapsed && (
                                        <span className="font-medium text-[13px] text-[#8F8E8D] group-hover:text-[#CBCACA] transition-colors truncate tracking-tight text-left">
                                            {user?.name ||
                                                profile?.name ||
                                                quickInfo?.fullName ||
                                                'Profile'}
                                        </span>
                                    )}
                                </button>
                            )}
                            <Tooltip
                                content="Inbox"
                                position={isCollapsed ? 'right' : 'top'}
                                usePortal
                                disabled={isNotifPopoverOpen}
                            >
                                <button
                                    ref={notifAnchorRef}
                                    onClick={() => setIsNotifPopoverOpen(!isNotifPopoverOpen)}
                                    aria-label={
                                        waitingCount > 0
                                            ? `Inbox, ${waitingCount} waiting`
                                            : 'Inbox'
                                    }
                                    className={cn(
                                        iconButtonClass,
                                        'text-[#E8E8E8] shrink-0 outline-none relative',
                                        isCollapsed ? 'w-[32px] h-[32px]' : 'w-7 h-7 -ml-1'
                                    )}
                                >
                                    {/* 15px in the open and the closed sidebar: not smaller
                                    than its 14px count */}
                                    <Inbox className="w-[15px] h-[15px]" strokeWidth={2} />
                                    {waitingCount > 0 ? (
                                        <span
                                            data-testid="inbox-count"
                                            className={cn(
                                                'absolute min-w-[14px] h-[14px] px-[3px] rounded-full bg-[#87B2F4] border-[1.5px] border-[#141414] text-[#101010] text-[9px] font-semibold leading-none flex items-center justify-center',
                                                isCollapsed
                                                    ? 'top-0.5 right-0'
                                                    : '-top-0.5 -right-1'
                                            )}
                                        >
                                            {waitingCount > 9 ? '9+' : waitingCount}
                                        </span>
                                    ) : (
                                        hasUnread && (
                                            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 bg-[#87B2F4] rounded-full border border-[#141414]" />
                                        )
                                    )}
                                </button>
                            </Tooltip>
                        </div>

                        <NotificationsPopover
                            isOpen={isNotifPopoverOpen}
                            anchorRef={notifAnchorRef}
                            onClose={() => setIsNotifPopoverOpen(false)}
                            onSettings={onProfile}
                        />
                    </>
                )}
            </div>
        </div>
    )
}
