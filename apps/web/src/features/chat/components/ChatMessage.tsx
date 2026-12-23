import React from 'react'

import type { ChatMessageProps } from '@/features/chat/types'

import {
    actionsRowClass,
    clockTime,
    CopyButton,
    fullTime,
} from '@/features/chat/components/ChatActions'
import { ReviewCard } from '@/features/chat/components/ReviewCard'
import { attachmentLabel } from '@/features/chat/lib/promptRequest'
import { cn } from '@/shared/lib/utils'

/**
 * A message of the user: the bubble and the files sent with it. A long prompt (a log, a
 * stack trace) shows 6 lines and "Show more"; "Show less" folds it again.
 */
const ChatMessageComponent: React.FC<ChatMessageProps> = ({
    content,
    attachments,
    review,
    rise,
    createdAt,
}) => {
    const time = clockTime(createdAt)
    const bubbleRef = React.useRef<HTMLDivElement | null>(null)
    const [expanded, setExpanded] = React.useState(false)
    const [long, setLong] = React.useState(false)

    // the bubble is long when 6 lines cut it; the chat's width changes that, so it is measured
    // again on a resize. An open bubble keeps its "Show less".
    React.useLayoutEffect(() => {
        const bubble = bubbleRef.current
        if (!bubble || expanded) return
        const measure = () => setLong(bubble.scrollHeight - bubble.clientHeight > 1)
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(bubble)
        return () => observer.disconnect()
    }, [content, expanded])

    return (
        <div
            className={cn(
                'group/msg relative flex w-full flex-col items-end gap-1 font-sans',
                rise && 'animate-chat-rise'
            )}
        >
            {review ? (
                <ReviewCard review={review} />
            ) : (
                <div className="bg-[#1B1B1B] px-4 py-2.5 rounded-xl text-[14px] leading-relaxed text-[#EDEDED] selection:bg-white/[0.18] max-w-[95%] break-words whitespace-pre-wrap border-none">
                    {/* the clamp is on the text, not the bubble: its padding must not show a 7th line */}
                    <div ref={bubbleRef} className={cn(!expanded && 'line-clamp-6')}>
                        {content}
                    </div>
                </div>
            )}
            {!review && (long || expanded) && (
                <button
                    type="button"
                    onClick={() => setExpanded((value) => !value)}
                    aria-expanded={expanded}
                    className="text-[12.5px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer max-md:min-h-8"
                >
                    {expanded ? 'Show less' : 'Show more'}
                </button>
            )}
            {attachments && attachments.length > 0 && (
                // the files sent with this message, in the chip style of the prompt box
                <div className="flex flex-wrap justify-end gap-1.5 max-w-[95%]">
                    {attachments.map((file, fileIndex) => (
                        <span
                            key={file.id ?? `${file.name}-${fileIndex}`}
                            className="bg-[#2A2928] text-[#E8E8E8] text-[12.5px] font-medium leading-relaxed px-2 py-0.5 rounded-[6px] truncate max-w-[220px]"
                        >
                            {attachmentLabel(file.name)}
                        </span>
                    ))}
                </div>
            )}
            {/* HV2-B: the time and Copy, while the mouse is on the message. the row hangs in
                the gap under the message, so the chat does not grow */}
            {!review && content.trim() && (
                <div
                    data-testid="message-actions"
                    className={cn(actionsRowClass(false, true), 'absolute right-0 top-full z-[1]')}
                >
                    {time && (
                        <span className="mr-1" title={fullTime(createdAt)}>
                            {time}
                        </span>
                    )}
                    <CopyButton getText={() => content} label="Copy message" />
                </div>
            )}
        </div>
    )
}

export const ChatMessage = React.memo(ChatMessageComponent)
