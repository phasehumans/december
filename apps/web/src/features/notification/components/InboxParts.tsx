import React from 'react'

import { ListArt } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

// parts of the inbox that the desktop popover and the phone sheet share, so the two look
// and say the same (N1, N4, N5)

const SKELETON_ROWS = [
    { titleW: 'w-[140px]', descW: 'w-[200px]', timeW: 'w-[24px]' },
    { titleW: 'w-[170px]', descW: 'w-[220px]', timeW: 'w-[20px]' },
    { titleW: 'w-[120px]', descW: 'w-[180px]', timeW: 'w-[22px]' },
]

/** N5: the grey rows while the inbox loads, on the left edge of the real rows (10px in) */
export const InboxSkeleton: React.FC<{ className?: string }> = ({ className }) => (
    <div data-testid="inbox-skeleton" className={cn('flex flex-col gap-2 px-2.5', className)}>
        {SKELETON_ROWS.map((item, i) => (
            <div key={i} className="flex items-start py-1">
                <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                    <div className="flex items-center justify-between">
                        <Skeleton className={`h-3 ${item.titleW} bg-white/[0.04] rounded`} />
                        <Skeleton className={`h-2.5 ${item.timeW} bg-white/[0.03] rounded`} />
                    </div>
                    <Skeleton className={`h-2.5 ${item.descW} bg-white/[0.025] rounded`} />
                </div>
            </div>
        ))}
    </div>
)

/** N1: the inbox did not load. the tray drawing of the empty inbox, one title, "Try again" */
export const InboxLoadError: React.FC<{ size: 'small' | 'phone'; onRetry: () => void }> = ({
    size,
    onRetry,
}) => {
    const isPhone = size === 'phone'
    return (
        <div
            className={cn(
                'flex flex-col items-center text-center',
                isPhone ? 'py-10' : 'justify-center h-full min-h-[200px] px-4'
            )}
        >
            <div
                className={cn(
                    'max-w-full text-[#8A8987]',
                    isPhone ? 'mb-3 h-[77px] w-[88px]' : 'mb-2 h-[63px] w-[72px]'
                )}
            >
                <ListArt kind="inbox" strokePx={isPhone ? 1.8 : 1.6} widthPx={isPhone ? 88 : 72} />
            </div>
            <div
                role="alert"
                className={cn(
                    'font-medium text-[#D6D5C9]',
                    isPhone ? 'text-[15px]' : 'text-[12px]'
                )}
            >
                Could not load the inbox
            </div>
            <button
                type="button"
                onClick={onRetry}
                className={cn(
                    'btn-press rounded-lg border border-[#383736] px-2.5 py-0.5 font-medium text-[#D6D5C9] transition-colors hover:bg-[#242323] active:bg-[#242323] outline-none cursor-pointer',
                    isPhone ? 'mt-3 text-[12px]' : 'mt-2 text-[11.5px]'
                )}
            >
                Try again
            </button>
        </div>
    )
}

/** N4: why an action failed, at the top of the list (the amber line of the sidebar) */
export const InboxNotice: React.FC<{ text: string; className?: string }> = ({
    text,
    className,
}) => (
    <div role="status" className={cn('text-[#E5B567] shrink-0', className)}>
        {text}
    </div>
)
