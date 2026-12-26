import { Check } from 'lucide-react'
import React from 'react'

import { cn } from '@/shared/lib/utils'

/**
 * The box of a checkbox (A10): one look, the one of the Changes tab (a check icon in a 14px
 * box with a #4A4948 border). It fills and empties in a 100 ms fade. The caller draws the
 * control around it (a button with role="checkbox", or a label with a hidden input).
 */
export const CheckBoxMark: React.FC<{ checked: boolean; className?: string }> = ({
    checked,
    className,
}) => (
    <span
        aria-hidden="true"
        data-checked={checked ? '' : undefined}
        className={cn(
            'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-100 motion-reduce:transition-none',
            checked ? 'border-[#EDEDEF] bg-[#EDEDEF]' : 'border-[#4A4948]',
            className
        )}
    >
        <Check
            className={cn(
                'h-2.5 w-2.5 text-[#141414] transition-opacity duration-100 motion-reduce:transition-none',
                checked ? 'opacity-100' : 'opacity-0'
            )}
            strokeWidth={3}
        />
    </span>
)
