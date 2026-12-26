import { X } from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import { useAppBadge } from '../hooks/useAppBadge'
import { useInbox } from '../hooks/useInbox'
import { useMarkSessionRead } from '../hooks/useMarkSessionRead'
import { useNotificationClicks } from '../hooks/useNotificationClicks'
import { useNotificationLive } from '../hooks/useNotificationLive'
import { openAppLink } from '../lib/openSession'

import { useAppStore } from '@/app/store'
import { useExitGhost } from '@/shared/lib/exitGhost'
import { useIsPhone } from '@/shared/lib/useIsPhone'

const SHOW_MS = 6000

// toast for a new mention, reply or agent question (K4): bottom right on desktop, top on
// phones, in the inbox popover's style. clicking it marks it read and opens its link.
export const NotificationToast: React.FC<{ isAuthenticated: boolean }> = ({ isAuthenticated }) => {
    const { toast, dismiss } = useNotificationLive(isAuthenticated)
    useMarkSessionRead(isAuthenticated)
    useNotificationClicks()
    useAppBadge(isAuthenticated)
    const { markAsRead } = useInbox(false)
    const isPhone = useIsPhone()
    // X1-A: above the announcement or Super Crew card when one is open, 8px apart
    const cornerCardHeight = useAppStore((s) => s.cornerCardHeight)
    const navigate = useNavigate()

    React.useEffect(() => {
        if (!toast) return
        const timer = window.setTimeout(dismiss, SHOW_MS)
        return () => window.clearTimeout(timer)
    }, [toast, dismiss])

    const isShown = Boolean(toast) && typeof document !== 'undefined'
    // A4: the toast fades out in 120 ms
    const exitRef = useExitGhost(isShown)

    if (!toast || !isShown) return null

    const open = () => {
        if (!toast.isRead) markAsRead.mutate(toast.id)
        const link = toast.link
        dismiss()
        if (!link) return
        if (link.startsWith('/')) openAppLink(link, navigate)
        else window.open(link, '_blank', 'noopener,noreferrer')
    }

    return createPortal(
        <div
            ref={exitRef}
            role="status"
            aria-live="polite"
            data-exit="animate-toast-out"
            className={
                isPhone
                    ? 'fixed z-[120] left-2 right-2 top-[calc(env(safe-area-inset-top,0px)+8px)] animate-toast-in'
                    : 'fixed z-[210] right-4 bottom-4 w-[300px] animate-toast-in'
            }
            style={
                !isPhone && cornerCardHeight > 0 ? { bottom: 16 + cornerCardHeight + 8 } : undefined
            }
        >
            {/* T1: the inbox row's look (no icon, one line) in the Recent ⋯ menu's panel */}
            <div className="flex items-start gap-2 rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl pl-3 pr-1.5 py-2.5 font-sans">
                <button
                    type="button"
                    onClick={open}
                    className="flex-1 min-w-0 text-left outline-none cursor-pointer"
                >
                    <span className="block text-[12.5px] font-medium text-[#EDEDEF] truncate">
                        {toast.title}
                    </span>
                    <span className="block text-[11.5px] text-[#8F8E8D] truncate mt-0.5">
                        {toast.message}
                    </span>
                </button>
                <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={dismiss}
                    className="p-1 rounded-md text-[#8E8D8C] hover:text-[#EDEDEF] hover:bg-[#2A2A2A] active:bg-[#2A2A2A] outline-none cursor-pointer"
                >
                    <X className="w-3 h-3" strokeWidth={2} />
                </button>
            </div>
        </div>,
        document.body
    )
}
