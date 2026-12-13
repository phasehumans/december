import React from 'react'

import { cn } from '@/shared/lib/utils'

export type SubBarStatus = 'live' | 'waiting' | 'off' | 'error' | 'control'

const DOT_COLOURS: Record<SubBarStatus, string> = {
    live: 'bg-[#4ADE80]',
    waiting: 'bg-[#8E8D8C] motion-safe:animate-pulse',
    off: 'bg-[#5E5D5C]',
    error: 'bg-[#F87171]',
    // the user has the Computer's screen (DT1-B)
    control: 'bg-[#87B2F4]',
}

/**
 * The one bar over the Computer and Terminal tabs: a status dot, one grey label, and the
 * tab's own controls on the right. `leading` goes before the dot (the Agent | Shell switch);
 * a null status has no dot.
 */
export const WorkspaceSubBar: React.FC<{
    status: SubBarStatus | null
    label: string
    leading?: React.ReactNode
    children?: React.ReactNode
    className?: string
}> = ({ status, label, leading, children, className }) => (
    <div
        className={cn(
            'h-9 px-3.5 bg-[var(--ws-bg,#191919)] flex items-center gap-2.5 shrink-0 select-none font-sans',
            className
        )}
    >
        {leading}
        {status && (
            <span
                data-testid="sub-bar-dot"
                data-status={status}
                className={cn('w-1.5 h-1.5 rounded-full shrink-0', DOT_COLOURS[status])}
            />
        )}
        {label && (
            <span className="min-w-0 truncate text-[12px] text-[#8E8D8C] whitespace-nowrap">
                {label}
            </span>
        )}
        {children}
    </div>
)
