import { ChevronDown, ChevronRight } from 'lucide-react'
import React from 'react'

import type { ReviewComment, ReviewPayload } from '@/features/chat/lib/review'

import { reviewPlace } from '@/features/chat/lib/review'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'

/** a review with more comments than this starts folded */
const OPEN_COMMENTS_MAX = 3
const QUOTE_LINES_SHOWN = 3

/** "secrets.service.ts:47", or "SecretsPage.tsx · Whole file" */
const placeOf = (comment: ReviewComment) => {
    const name = comment.path.split('/').pop() || comment.path
    return comment.startLine ? reviewPlace({ ...comment, path: name }) : `${name} · Whole file`
}

/**
 * A review sent from the Changes tab (RV-B, review MaKZHpZHieYkopuadnroor): on the right like
 * a message, in the card box of the chat. The note, then "Review · 2 comments" and each
 * comment as a row split by a thin line: the place, the quoted code in a small code box and
 * the text. A place opens that line in the Changes tab (CH2).
 */
export const ReviewCard: React.FC<{ review: ReviewPayload }> = ({ review }) => {
    const { comments, note } = review
    const foldable = comments.length > OPEN_COMMENTS_MAX
    const [open, setOpen] = React.useState(!foldable)
    const count = `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`
    return (
        <div
            data-testid="review-card"
            className="flex w-full max-w-[95%] flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans break-words"
        >
            {note && (
                <div className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#EDEDED]">
                    {note}
                </div>
            )}
            <button
                type="button"
                onClick={() => foldable && setOpen((value) => !value)}
                aria-expanded={open}
                className={`${note ? 'mt-1' : ''} mb-0.5 flex items-center gap-1 self-start text-[12.5px] text-[#8E8D8C] ${foldable ? 'cursor-pointer hover:text-[#D6D5D4]' : 'cursor-default'}`}
            >
                <span>Review · {count}</span>
                {foldable &&
                    (open ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                    ))}
            </button>
            {open &&
                comments.map((comment, index) => {
                    const quote = comment.quote?.split('\n') ?? []
                    return (
                        <div
                            key={`${reviewPlace(comment)}-${index}`}
                            data-testid="review-comment"
                            className="mt-1 flex min-w-0 flex-col gap-[3px] border-t border-[#232323] pt-[7px] pb-0.5"
                        >
                            <button
                                type="button"
                                onClick={() =>
                                    requestWorkspaceChanges(
                                        comment.path,
                                        comment.startLine,
                                        comment.side
                                    )
                                }
                                className="block max-w-full self-start truncate font-mono text-[11.5px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer"
                                title={comment.path}
                            >
                                {placeOf(comment)}
                            </button>
                            {quote.length > 0 && (
                                <div
                                    data-testid="review-quote"
                                    className="overflow-hidden text-ellipsis whitespace-pre rounded-[6px] border border-[#242323] bg-[#101010] px-2 py-1 font-mono text-[12px] leading-[1.5] text-[#B9B8B6]"
                                >
                                    {quote.slice(0, QUOTE_LINES_SHOWN).join('\n')}
                                    {quote.length > QUOTE_LINES_SHOWN ? '\n…' : ''}
                                </div>
                            )}
                            <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#EDEDED]">
                                {comment.text}
                            </div>
                        </div>
                    )
                })}
        </div>
    )
}
