import React from 'react'

import { cn } from '@/shared/lib/utils'

export type SubBarStatus = 'live' | 'waiting' | 'off' | 'error'

const DOT_COLOURS: Record<SubBarStatus, string> = {
    live: 'bg-[#4ADE80]',
    waiting: 'bg-[#8E8D8C] motion-safe:animate-pulse',
    off: 'bg-[#5E5D5C]',
    error: 'bg-[#F87171]',
}

/**
 * The one bar over the Desktop and Shell tabs: a status dot, one grey label, and the
 * tab's own controls on the right.
 */
export const WorkspaceSubBar: React.FC<{
    status: SubBarStatus
    label: string
    children?: React.ReactNode
    className?: string
}> = ({ status, label, children, className }) => (
    <div
        className={cn(
            'h-9 px-3.5 bg-[#141414] border-b border-[#222225] flex items-center gap-2.5 shrink-0 select-none font-sans',
            className
        )}
    >
        <span
            data-testid="sub-bar-dot"
            data-status={status}
            className={cn('w-1.5 h-1.5 rounded-full shrink-0', DOT_COLOURS[status])}
        />
        <span className="text-[12px] text-[#8E8D8C] whitespace-nowrap">{label}</span>
        {children}
    </div>
)
