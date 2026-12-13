import { MessageSquare } from 'lucide-react'
import React from 'react'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { reviewLineLabel } from '@/features/chat/lib/review'
import { cn } from '@/shared/lib/utils'

export const commentCardClass =
    'rounded-[10px] border border-[#2A2928] bg-[#1A1A1A] font-sans text-[13px] leading-[1.5] whitespace-normal'

const buttonClass =
    'rounded-[7px] px-3 py-[5px] text-[12px] font-medium cursor-pointer outline-none'
export const primaryButtonClass = cn(
    buttonClass,
    'bg-[#EDEDEF] text-[#141414] hover:bg-white disabled:opacity-40 disabled:cursor-default'
)
export const ghostButtonClass = cn(buttonClass, 'bg-[#262626] text-[#D6D5D4] hover:text-white')

/**
 * The box to write a comment (CM2-A): the lines it is about, a text box, Cancel and Add.
 * Enter adds, Shift+Enter is a new line, Esc cancels.
 */
export const CommentBox: React.FC<{
    label: string
    initial?: string
    submitLabel?: string
    /** a short grey line under the box (the 50 comments limit) */
    notice?: string | null
    onSubmit: (text: string) => void
    onCancel: () => void
    className?: string
}> = ({ label, initial = '', submitLabel = 'Add', notice, onSubmit, onCancel, className }) => {
    const [text, setText] = React.useState(initial)
    const ref = React.useRef<HTMLTextAreaElement | null>(null)
    React.useEffect(() => {
        const box = ref.current
        if (!box) return
        box.focus({ preventScroll: true })
        box.setSelectionRange(box.value.length, box.value.length)
    }, [])
    const submit = () => {
        if (text.trim()) onSubmit(text.trim())
    }
    return (
        <div data-testid="comment-box" className={cn(commentCardClass, className)}>
            <div className="px-3 pt-2 text-[12px] text-[#8E8D8C]">{label}</div>
            <textarea
                ref={ref}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        onCancel()
                    } else if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                    ) {
                        event.preventDefault()
                        submit()
                    }
                }}
                placeholder="Leave a comment"
                aria-label="Comment"
                rows={3}
                className="mx-2.5 mt-2 block w-[calc(100%-20px)] resize-y rounded-lg border border-[#333231] bg-[#151515] px-2.5 py-1.5 text-[13px] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none focus:border-[#4A4948] max-md:text-[16px]"
            />
            {notice && <div className="px-3 pt-1.5 text-[12px] text-[#8E8D8C]">{notice}</div>}
            <div className="flex justify-end gap-1.5 px-2.5 pb-2.5 pt-2">
                <button type="button" onClick={onCancel} className={ghostButtonClass}>
                    Cancel
                </button>
                <button
                    type="button"
                    onClick={submit}
                    disabled={!text.trim()}
                    className={primaryButtonClass}
                >
                    {submitLabel}
                </button>
            </div>
        </div>
    )
}

/** a saved draft comment: its lines, the grey "Pending" tag, Edit and Delete on hover */
export const DraftCard: React.FC<{
    draft: ReviewDraft
    /** the place shown when the draft's lines are no longer in the diff */
    outdated?: boolean
    onEdit: (text: string) => void
    onDelete: () => void
    className?: string
}> = ({ draft, outdated, onEdit, onDelete, className }) => {
    const [editing, setEditing] = React.useState(false)
    if (editing) {
        return (
            <CommentBox
                label={reviewLineLabel(draft)}
                initial={draft.text}
                submitLabel="Save"
                onSubmit={(text) => {
                    onEdit(text)
                    setEditing(false)
                }}
                onCancel={() => setEditing(false)}
                className={className}
            />
        )
    }
    return (
        <div data-testid="review-draft" className={cn('group/draft', commentCardClass, className)}>
            <div className="flex items-center gap-2 px-3 pt-2 text-[12px] text-[#8E8D8C]">
                <MessageSquare className="h-3.5 w-3.5" />
                <span>{reviewLineLabel(draft)}</span>
                {outdated && <span>· lines changed</span>}
                <span className="rounded-[4px] bg-[#262626] px-1.5 py-[1px] text-[10.5px] font-medium text-[#C4C3C2]">
                    Pending
                </span>
                <span className="flex-1" />
                <span className="flex items-center gap-2 opacity-0 transition-opacity group-hover/draft:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                    <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="cursor-pointer hover:text-[#EDEDEF]"
                    >
                        Edit
                    </button>
                    <button
                        type="button"
                        onClick={onDelete}
                        className="cursor-pointer hover:text-[#EDEDEF]"
                    >
                        Delete
                    </button>
                </span>
            </div>
            <div className="whitespace-pre-wrap break-words px-3 pb-2.5 pt-1 text-[#D6D5D4]">
                {draft.text}
            </div>
        </div>
    )
}
