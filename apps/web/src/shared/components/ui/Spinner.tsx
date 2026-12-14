import React from 'react'

import { cn } from '@/shared/lib/utils'

/** the one loading spinner (K3): a 14px ring in the colour of the text around it, so a
 *  text-* class sets its colour. dark: black, for a spinner on a white button */
export const Spinner: React.FC<{ dark?: boolean; className?: string }> = ({ dark, className }) => (
    <span
        aria-hidden="true"
        className={cn(
            'inline-block w-3.5 h-3.5 shrink-0 border-2 rounded-full animate-spin',
            dark ? 'border-black' : 'border-current',
            className,
            // last: tailwind-merge drops a top colour that comes before a border colour
            'border-t-transparent'
        )}
    />
)
