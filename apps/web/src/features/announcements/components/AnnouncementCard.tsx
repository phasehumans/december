import React from 'react'

import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

// D2-A on review WBiqZmf1ixYrCt65iYkXzM: picture on top, title, one line, "Not now"
// and one button. No icons. The same surface as the Super Crew card.
// 290px wide (was 306px): on Home at 1440 it does not cover the time of the Recent rows. The
// picture keeps its shape (278 x 158), so no part of it is cut.
// With a command (the CLI card), the command shows in the box of the sidebar CLI card and the
// button copies it: no page opens
export const AnnouncementCard = React.forwardRef<
    HTMLDivElement,
    {
        title: string
        body: string
        actionLabel: string
        pictureUrl: string | null
        command?: string | null
        isCopied?: boolean
        onAction?: () => void
        onLater?: () => void
        className?: string
    }
>(
    (
        { title, body, actionLabel, pictureUrl, command, isCopied, onAction, onLater, className },
        ref
    ) => (
        <div
            ref={ref}
            role="dialog"
            aria-label={title}
            className={cn(
                'w-[290px] max-w-full p-[5px] rounded-2xl bg-[#1E1E1E] border border-[#2A2928] shadow-lg shadow-black/40 font-sans',
                className
            )}
        >
            {pictureUrl && (
                <img
                    src={pictureUrl}
                    alt=""
                    className="block w-full h-[158px] rounded-[11px] object-cover object-left-top bg-[#252525]"
                />
            )}
            <div className="px-2 pt-2 pb-1">
                <div className="text-[13.5px] font-medium leading-[1.3] tracking-[-0.005em] text-[#EDEDED] break-words">
                    {title}
                </div>
                <p className="mt-0.5 text-[12px] leading-[1.45] text-[#9A9998] break-words">
                    {body}
                </p>
                {command && (
                    <div className="mt-2 flex items-center h-[28px] px-2 border border-[#2A2928] rounded-[8px] font-mono text-[10.5px]">
                        <span className="text-[#7B7A79] mr-1.5 select-none">$</span>
                        <span title={command} className="text-[#D6D5C9] truncate tracking-tight">
                            {command}
                        </span>
                    </div>
                )}
                <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    <button
                        type="button"
                        onClick={onLater}
                        className="h-[26px] px-2 rounded-lg text-[12px] text-[#9A9998] hover:text-[#EDEDED] hover:bg-[#262626] active:bg-[#262626] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87B2F4]"
                    >
                        Not now
                    </button>
                    <button
                        type="button"
                        onClick={onAction}
                        className={cn(
                            primaryButtonClass,
                            'h-[26px] px-2.5 text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-[#87B2F4]'
                        )}
                    >
                        {isCopied ? 'Copied' : actionLabel}
                    </button>
                </div>
            </div>
        </div>
    )
)
AnnouncementCard.displayName = 'AnnouncementCard'
