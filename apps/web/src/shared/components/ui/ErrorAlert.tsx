import { AlertCircle, X } from 'lucide-react'
import React, { useEffect, useState } from 'react'

import { iconButtonClass } from './buttonStyles'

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

    if (!message || isDismissed) return null

    const handleDismiss = () => {
        setIsDismissed(true)
        if (onClear) {
            onClear()
        }
    }

    // the same flat card as the notification toasts (C2): red only on the icon
    return (
        <div
            role="alert"
            className={cn(
                'fixed top-6 right-6 z-[9999] flex items-center gap-2 rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-lg pl-3 pr-1.5 py-2 font-sans animate-popover-in',
                className
            )}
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
