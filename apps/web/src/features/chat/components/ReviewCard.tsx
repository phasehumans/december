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
 * A review sent from the Changes tab (RV2): the note, then "Review · 2 comments" and each
 * comment as a quiet note like in the Changes tab (CH1, review 5NgPzDaVfpEkD9d2u9jx98): the
 * place, the quoted code and the text. A place opens that line in the Changes tab (CH2).
 */
export const ReviewCard: React.FC<{ review: ReviewPayload }> = ({ review }) => {
    const { comments, note } = review
    const foldable = comments.length > OPEN_COMMENTS_MAX
    const [open, setOpen] = React.useState(!foldable)
    const count = `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`
    return (
        <div
            data-testid="review-card"
            className="bg-[#1B1B1B] px-4 py-2.5 rounded-xl text-[14.5px] leading-relaxed text-[#EDEDED] shadow-sm w-full max-w-[95%] break-words"
        >
            {note && <div className="whitespace-pre-wrap mb-1">{note}</div>}
            <button
                type="button"
                onClick={() => foldable && setOpen((value) => !value)}
                aria-expanded={open}
                className={`flex items-center gap-1 text-[12.5px] text-[#8E8D8C] ${foldable ? 'cursor-pointer hover:text-[#D6D5D4]' : 'cursor-default'}`}
            >
                <span>Review · {count}</span>
                {foldable &&
                    (open ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                    ))}
            </button>
            {open && (
                <div className="mt-2 flex flex-col gap-2.5">
                    {comments.map((comment, index) => {
                        const quote = comment.quote?.split('\n') ?? []
                        return (
                            <div
                                key={`${reviewPlace(comment)}-${index}`}
                                className="border-l-2 border-[#3A3938] pl-2.5 text-[13.5px]"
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
                                    className="block max-w-full truncate text-[11.5px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer"
                                    title={comment.path}
                                >
                                    {placeOf(comment)}
                                </button>
                                {quote.length > 0 && (
                                    <div className="font-mono text-[12px] text-[#B9B8B6] whitespace-pre overflow-hidden text-ellipsis">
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
            )}
        </div>
    )
}
