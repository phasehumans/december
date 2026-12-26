import { AlertCircle, X } from 'lucide-react'
import React, { useEffect, useState } from 'react'

import { iconButtonClass } from './buttonStyles'

import { useAppStore } from '@/app/store'
import { useExitGhost } from '@/shared/lib/exitGhost'
import { cn } from '@/shared/lib/utils'

interface ErrorAlertProps {
    message: string | null | undefined
    className?: string
    onClear?: () => void
}

export const ErrorAlert: React.FC<ErrorAlertProps> = ({ message, className, onClear }) => {
    const [isDismissed, setIsDismissed] = useState(false)

    // a dismissed alert must not hide the next error
    useEffect(() => {
        setIsDismissed(false)
    }, [message])

    // on desktop: above the announcement or Super Crew card when one is open, 8px apart,
    // like the notification toast
    const cornerCardHeight = useAppStore((s) => s.cornerCardHeight)
    const isShown = Boolean(message) && !isDismissed
    // A4: the toast fades out in 120 ms
    const exitRef = useExitGhost(isShown)

    if (!message || isDismissed) return null

    const handleDismiss = () => {
        setIsDismissed(true)
        if (onClear) {
            onClear()
        }
    }

    // the same flat card as the notification toasts (C2): red only on the icon. desktop: the
    // bottom right corner, the place of every other toast (A4). phones keep it at the top
    return (
        <div
            ref={exitRef}
            role="alert"
            data-exit="animate-toast-out"
            className={cn(
                'fixed top-6 right-6 md:top-auto md:right-4 md:bottom-[calc(16px+var(--corner-card,0px))] z-[9999] flex items-center gap-2 rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-lg pl-3 pr-1.5 py-2 font-sans animate-toast-in',
                className
            )}
            style={
                cornerCardHeight > 0
                    ? ({ '--corner-card': `${cornerCardHeight + 8}px` } as React.CSSProperties)
                    : undefined
            }
        >
            <AlertCircle
                aria-hidden="true"
                className="w-[15px] h-[15px] shrink-0 text-[#F87171]"
                strokeWidth={1.8}
            />
            <span className="truncate max-w-[280px] text-[12.5px] text-[#E1E1E1]">{message}</span>
            <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss"
                title="Dismiss"
                className={cn(iconButtonClass, 'shrink-0 w-6 h-6 text-[#8E8D8C] hover:text-white')}
            >
                <X className="h-3.5 w-3.5" />
            </button>
        </div>
    )
}
