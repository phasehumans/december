import { ArrowUpRight } from 'lucide-react'
import React from 'react'

import { cn } from '@/shared/lib/utils'

/**
 * The one tilted arrow of links that leave the page (A1-A): 14px with a thin line, in the
 * colour of its text. Rows of a phone sheet give it 16px with `className`.
 */
export const LinkArrow: React.FC<{ className?: string }> = ({ className }) => (
    <ArrowUpRight
        aria-hidden="true"
        strokeWidth={1.5}
        className={cn('w-[14px] h-[14px] shrink-0', className)}
    />
)
