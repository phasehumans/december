import React from 'react'

import { ListArt, type ListArtKind } from '@/features/sessions/components/ListParts'
import { cn } from '@/shared/lib/utils'

/**
 * An empty workspace tab (review D6-A): the hand-drawn drawing at 120 px, one title, and an
 * optional button under it. No helper line.
 */
export const WorkspaceEmptyState: React.FC<{
    art: ListArtKind
    title: string
    children?: React.ReactNode
    /** the tab's own background, where it is not the workspace tone (--ws-bg) */
    className?: string
}> = ({ art, title, children, className }) => (
    <div
        data-testid="workspace-empty-state"
        className={cn(
            'flex flex-1 w-full h-full flex-col items-center justify-center bg-[var(--ws-bg,#191919)] px-6 py-10 text-center font-sans select-none',
            className
        )}
    >
        <div className="mb-4 h-[105px] w-[120px] max-w-full text-[#8A8987]">
            <ListArt kind={art} widthPx={120} strokePx={2.2} />
        </div>
        <h2 className="text-[15px] font-medium text-[#D6D5C9]">{title}</h2>
        {children && <div className="mt-4 flex flex-col items-center gap-3">{children}</div>}
    </div>
)
