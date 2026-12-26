import React from 'react'

import { ListArt, type ListArtKind } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { Spinner } from '@/shared/components/ui/Spinner'
import { useDelayedFlag } from '@/shared/lib/useDelayedFlag'
import { cn } from '@/shared/lib/utils'

/**
 * A workspace tab that loads (review R7): the grey lines of the Changes tab, after 200 ms,
 * so a quick load shows no lines. Until then the pane has only its background.
 */
export const WorkspaceLoadingLines: React.FC<{
    /** what loads, for screen readers: "Loading the artifacts" */
    label: string
    testId?: string
    className?: string
}> = ({ label, testId = 'workspace-loading', className }) => {
    const showLines = useDelayedFlag(true, 200)
    return (
        <div
            data-testid={testId}
            aria-label={label}
            aria-busy="true"
            className={cn(
                'flex flex-1 min-h-0 w-full h-full flex-col gap-3 bg-[var(--ws-bg,#191919)] p-4',
                className
            )}
        >
            {showLines && (
                <>
                    <Skeleton className="h-[12px] w-[38%] rounded-[5px]" />
                    <Skeleton className="h-[10px] w-[82%] rounded-[5px]" />
                    <Skeleton className="h-[10px] w-[64%] rounded-[5px]" />
                    <Skeleton className="mt-3 h-[12px] w-[30%] rounded-[5px]" />
                    <Skeleton className="h-[10px] w-[74%] rounded-[5px]" />
                </>
            )}
        </div>
    )
}

/**
 * For an empty or cover state in a tab that has a 36px bar above it (Terminal): the bottom
 * padding grows by the height of the bar, so the drawing is at the same height as in the
 * tabs with no bar.
 */
export const underSubBarClass = 'pb-[76px]'

/**
 * An empty workspace tab (review D6-A): the hand-drawn drawing at 120 px, one title, and an
 * optional button under it. No helper line.
 * The place of the button (28px) is kept when there is none, so the drawing and the title of
 * every empty tab are at one height.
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
        <div className="mt-4 flex min-h-7 flex-col items-center gap-3">{children}</div>
    </div>
)

/**
 * A cover over a tab that has content while the computer starts or is paused (review W1-A,
 * W2-A): one title and an optional button. isBusy: the state ends by itself, so the app's
 * spinner stands before the title, with no drawing. A paused computer gives its drawing (art)
 */
export const WorkspaceCoverState: React.FC<{
    title: string
    art?: ListArtKind
    isBusy?: boolean
    children?: React.ReactNode
    className?: string
}> = ({ title, art, isBusy = false, children, className }) => (
    <div
        data-testid="workspace-cover-state"
        role="status"
        className={cn(
            'flex flex-1 w-full h-full flex-col items-center justify-center bg-[var(--ws-bg,#191919)] px-6 py-10 text-center font-sans select-none',
            className
        )}
    >
        {art && (
            <div className="mb-4 h-[105px] w-[120px] max-w-full text-[#8A8987]">
                <ListArt kind={art} widthPx={120} strokePx={2.2} />
            </div>
        )}
        <div className="flex items-center gap-[9px]">
            {isBusy && <Spinner className="text-[#B9B8B6]" />}
            <h2 className="text-[15px] font-medium text-[#D6D5C9]">{title}</h2>
        </div>
        {/* with a drawing, the place of the button is kept, as in WorkspaceEmptyState */}
        {(children || art) && (
            <div className="mt-4 flex min-h-7 flex-col items-center gap-3">{children}</div>
        )}
    </div>
)

/**
 * A pane with nothing to print (review W3-A, the log of one process): one grey line in its
 * middle. No drawing
 */
export const WorkspaceEmptyLine: React.FC<{ text: string; className?: string }> = ({
    text,
    className,
}) => (
    <div
        data-testid="workspace-empty-line"
        className={cn(
            'flex flex-1 w-full h-full items-center justify-center bg-[var(--ws-bg,#191919)] px-6 text-center font-sans text-[13px] text-[#7B7A79] select-none',
            className
        )}
    >
        {text}
    </div>
)
