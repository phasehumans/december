import { ChevronDown, ChevronRight, MessageSquare } from 'lucide-react'
import React from 'react'

import type { ReviewPayload } from '@/features/chat/lib/review'

import { reviewPlace } from '@/features/chat/lib/review'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'

/** a review with more comments than this starts folded */
const OPEN_COMMENTS_MAX = 3
const QUOTE_LINES_SHOWN = 3

/**
 * A review sent from the Changes tab (RV2): the note, then "Review · 2 comments" with each
 * comment's place, the quoted code and the text. A place opens that file in the Changes tab.
 */
export const ReviewCard: React.FC<{ review: ReviewPayload }> = ({ review }) => {
    const { comments, note } = review
    const [open, setOpen] = React.useState(comments.length <= OPEN_COMMENTS_MAX)
    const count = `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`
    return (
        <div
            data-testid="review-card"
            className="bg-[#1B1B1B] px-4 py-2.5 rounded-xl text-[14.5px] leading-relaxed text-[#EDEDED] shadow-sm w-full max-w-[95%] break-words"
        >
            {note && <div className="whitespace-pre-wrap mb-2">{note}</div>}
            <div className="rounded-[10px] border border-[#2A2928] overflow-hidden">
                <button
                    type="button"
                    onClick={() => setOpen((value) => !value)}
                    aria-expanded={open}
                    className="flex w-full items-center gap-2 px-2.5 py-[7px] text-[13px] text-[#D6D5D4] cursor-pointer hover:text-white"
                >
                    <MessageSquare className="h-3.5 w-3.5 text-[#8E8D8C]" />
                    <span>Review · {count}</span>
                    <span className="flex-1" />
                    {open ? (
                        <ChevronDown className="h-4 w-4 text-[#8E8D8C]" />
                    ) : (
                        <ChevronRight className="h-4 w-4 text-[#8E8D8C]" />
                    )}
                </button>
                {open &&
                    comments.map((comment, index) => {
                        const quote = comment.quote?.split('\n') ?? []
                        return (
                            <div
                                key={`${reviewPlace(comment)}-${index}`}
                                className="border-t border-[#242323] px-2.5 py-1.5 text-[13.5px]"
                            >
                                <button
                                    type="button"
                                    onClick={() => requestWorkspaceChanges(comment.path)}
                                    className="block max-w-full truncate font-mono text-[11.5px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer"
                                    title={comment.path}
                                >
                                    {reviewPlace({
                                        ...comment,
                                        path: comment.path.split('/').pop() || comment.path,
                                    })}
                                </button>
                                {quote.length > 0 && (
                                    <div className="my-1 border-l-2 border-[#3A3938] pl-2 font-mono text-[12px] text-[#B9B8B6] whitespace-pre overflow-hidden text-ellipsis">
                                        {quote.slice(0, QUOTE_LINES_SHOWN).join('\n')}
                                        {quote.length > QUOTE_LINES_SHOWN ? '\n...' : ''}
                                    </div>
                                )}
                                <div className="whitespace-pre-wrap text-[#EDEDED]">
                                    {comment.text}
                                </div>
                            </div>
                        )
                    })}
            </div>
        </div>
    )
}
