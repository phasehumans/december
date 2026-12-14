import React from 'react'

import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

// D2-A on review WBiqZmf1ixYrCt65iYkXzM: picture on top (340 x 186), title, one line, "Not now"
// and one button. No icons. The same surface as the Super Crew card
export const AnnouncementCard = React.forwardRef<
    HTMLDivElement,
    {
        title: string
        body: string
        actionLabel: string
        pictureUrl: string | null
        onAction?: () => void
        onLater?: () => void
        className?: string
    }
>(({ title, body, actionLabel, pictureUrl, onAction, onLater, className }, ref) => (
    <div
        ref={ref}
        role="dialog"
        aria-label={title}
        className={cn(
            'w-[340px] max-w-full p-1.5 rounded-2xl bg-[#1E1E1E] border border-[#2A2928] shadow-lg shadow-black/40 font-sans',
            className
        )}
    >
        {pictureUrl && (
            <img
                src={pictureUrl}
                alt=""
                className="block w-full h-[186px] rounded-[11px] object-cover object-left-top bg-[#252525]"
            />
        )}
        <div className="px-2 pt-2.5 pb-1.5">
            <div className="text-[14px] font-medium leading-[1.3] tracking-[-0.005em] text-[#EDEDED] break-words">
                {title}
            </div>
            <p className="mt-[3px] text-[12.5px] leading-[1.45] text-[#9A9998] break-words">
                {body}
            </p>
            <div className="mt-3 flex items-center justify-end gap-1.5">
                <button
                    type="button"
                    onClick={onLater}
                    className="h-7 px-2.5 rounded-lg text-[12.5px] text-[#9A9998] hover:text-[#EDEDED] hover:bg-[#262626] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87B2F4]"
                >
                    Not now
                </button>
                <button
                    type="button"
                    onClick={onAction}
                    className={cn(
                        primaryButtonClass,
                        'h-7 px-3 outline-none focus-visible:ring-1 focus-visible:ring-[#87B2F4]'
                    )}
                >
                    {actionLabel}
                </button>
            </div>
        </div>
    </div>
))
AnnouncementCard.displayName = 'AnnouncementCard'
