import React from 'react'

import { cn } from '@/shared/lib/utils'

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
    /** a light that sweeps over the block. off by default: loading rows stay still (A3) */
    shimmer?: boolean
}

export const Skeleton: React.FC<SkeletonProps> = ({ className, shimmer = false, ...props }) => {
    return (
        <div
            data-skeleton
            className={cn(
                'relative overflow-hidden rounded-md bg-white/[0.04]',
                shimmer &&
                    'after:absolute after:inset-0 after:-translate-x-full after:animate-[shimmer_2s_infinite] after:bg-gradient-to-r after:from-transparent after:via-white/[0.04] after:to-transparent motion-reduce:after:hidden',
                className
            )}
            {...props}
        />
    )
}
