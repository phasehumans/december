import { X } from 'lucide-react'
import React from 'react'

import { iconButtonClass } from './buttonStyles'

import { cn } from '@/shared/lib/utils'

interface CloseButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
    /** the accessible name. default: "Close" */
    label?: string
}

/** the one close (X) button: 28px, #8E8D8C, white on a white/6 hover, 16px X (K4) */
export const CloseButton: React.FC<CloseButtonProps> = ({
    label = 'Close',
    className,
    ...props
}) => (
    <button
        type="button"
        aria-label={label}
        className={cn(
            iconButtonClass,
            'w-7 h-7 shrink-0 text-[#8E8D8C] hover:text-white',
            className
        )}
        {...props}
    >
        <X className="w-4 h-4" strokeWidth={1.75} />
    </button>
)
