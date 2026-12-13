import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { reviewLineLabel } from '@/features/chat/lib/review'
import {
    menuIconClass,
    menuRowClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { cn } from '@/shared/lib/utils'

/** the comment card (CC1): one box, the text box is the card itself */
export const commentCardClass =
    'rounded-lg border border-[#2A2928] bg-[#181818] font-sans transition-colors focus-within:border-[#3A3938] whitespace-normal'

export const primaryButtonClass =
    'flex h-6 items-center rounded-[6px] bg-[#EDEDEF] px-2.5 text-[12px] font-medium text-[#141414] hover:bg-white disabled:cursor-default disabled:opacity-40 cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#8E8D8C] max-md:h-8 max-md:px-3.5 max-md:text-[13px]'
/** a plain grey word, no box */
export const textButtonClass =
    'flex h-6 items-center rounded-[6px] px-1.5 text-[12px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer outline-none focus-visible:text-[#EDEDEF] max-md:h-8 max-md:px-2.5 max-md:text-[13px]'

/** the text box grows with the text: one line at first, then about ten */
const useGrow = (ref: React.RefObject<HTMLTextAreaElement | null>, text: string) => {
    React.useLayoutEffect(() => {
        const box = ref.current
        if (!box) return
        box.style.height = 'auto'
        // no layout (tests): the one-line height from rows stays
        if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight}px`
    }, [ref, text])
}

/**
 * The box to write a comment (CC1, CC2): the text, then the lines it is about at the left
 * and Cancel and Comment at the right. Enter adds, Shift+Enter is a new line, Esc cancels.
 */
export const CommentBox: React.FC<{
    label: string
    initial?: string
    submitLabel?: string
    /** a short grey line under the text (the 50 comments limit) */
    notice?: string | null
    onSubmit: (text: string) => void
    onCancel: () => void
    className?: string
}> = ({ label, initial = '', submitLabel = 'Comment', notice, onSubmit, onCancel, className }) => {
    const [text, setText] = React.useState(initial)
    const ref = React.useRef<HTMLTextAreaElement | null>(null)
    useGrow(ref, text)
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
        <div
            data-testid="comment-box"
            className={cn(commentCardClass, className)}
            onMouseDown={(event) => {
                // a click on the card's empty space keeps the caret in the text
                if (event.target === event.currentTarget) {
                    event.preventDefault()
                    ref.current?.focus()
                }
            }}
        >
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
                rows={1}
                className="block max-h-[214px] w-full resize-none overflow-y-auto bg-transparent px-3 pt-2.5 pb-1 text-[13px] leading-[1.5] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none chat-scrollbar max-md:max-h-[262px] max-md:text-[16px]"
            />
            {notice && <div className="px-3 pt-0.5 text-[11.5px] text-[#C4C3C2]">{notice}</div>}
            <div className="flex items-center gap-1 pb-1.5 pl-3 pr-1.5 pt-1">
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[#8E8D8C]">
                    {label}
                </span>
                <button type="button" onClick={onCancel} className={textButtonClass}>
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

const MENU_WIDTH = 128

/** the ⋯ of a saved comment: Edit and Delete in a small menu kept in view (not cut by the code pane) */
const DraftMenu: React.FC<{ onEdit: () => void; onDelete: () => void }> = ({
    onEdit,
    onDelete,
}) => {
    const [place, setPlace] = React.useState<{ left: number; top: number } | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const close = React.useCallback(() => setPlace(null), [])
    const isOpen = place !== null

    React.useEffect(() => {
        if (!isOpen) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        // the menu sits by the button: a scroll or a resize would leave it behind
        window.addEventListener('scroll', close, true)
        window.addEventListener('resize', close)
        return () => {
            document.removeEventListener('mousedown', onDown)
            window.removeEventListener('scroll', close, true)
            window.removeEventListener('resize', close)
        }
    }, [isOpen, close])
    useMenuKeys(isOpen, menuRef, triggerRef, close)

    const toggle = () => {
        if (isOpen) {
            close()
            return
        }
        const rect = triggerRef.current?.getBoundingClientRect()
        if (!rect) return
        const below = rect.bottom + 4
        const fitsBelow = below + 84 <= window.innerHeight
        setPlace({
            left: Math.max(8, rect.right - MENU_WIDTH),
            top: fitsBelow ? below : Math.max(8, rect.top - 84),
        })
    }
    const pick = (run: () => void) => () => {
        close()
        run()
    }

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-label="More for comment"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={toggle}
                className={cn(
                    'flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8E8D8C] opacity-0 transition-opacity hover:bg-white/10 hover:text-[#EDEDEF] group-hover/draft:opacity-100 focus-visible:opacity-100 focus-visible:bg-white/10 outline-none cursor-pointer [@media(hover:none)]:opacity-100 max-md:h-8 max-md:w-8',
                    isOpen && 'bg-white/10 text-[#EDEDEF] opacity-100'
                )}
            >
                <MoreHorizontal className="h-4 w-4" />
            </button>
            {place &&
                createPortal(
                    <div
                        ref={menuRef}
                        role="menu"
                        aria-label="Comment"
                        style={{ left: place.left, top: place.top, width: MENU_WIDTH }}
                        className={cn('fixed', sessionMenuPanelClass)}
                    >
                        <button
                            type="button"
                            role="menuitem"
                            onClick={pick(onEdit)}
                            className={menuRowClass}
                        >
                            <Pencil className={cn(menuIconClass, 'text-[#8E8D8C]')} />
                            Edit
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            onClick={pick(onDelete)}
                            className={cn(
                                menuRowClass,
                                'text-red-400 hover:text-red-300 focus-visible:text-red-300'
                            )}
                        >
                            <Trash2 className={menuIconClass} />
                            Delete
                        </button>
                    </div>,
                    document.body
                )}
        </>
    )
}

/**
 * A saved draft comment (CC3): a quiet note with a thin rule at its left, the lines under
 * it, and a ⋯ with Edit and Delete on hover. A click on the text edits it.
 */
export const DraftCard: React.FC<{
    draft: ReviewDraft
    /** the place shown when the draft's lines are no longer in the diff */
    outdated?: boolean
    onEdit: (text: string) => void
    onDelete: () => void
    className?: string
}> = ({ draft, outdated, onEdit, onDelete, className }) => {
    const [editing, setEditing] = React.useState(false)
    const label = reviewLineLabel(draft)
    if (editing) {
        return (
            <CommentBox
                label={label}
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
        <div
            data-testid="review-draft"
            data-draft-id={draft.id}
            className={cn(
                'group/draft flex items-start gap-2 border-l-2 border-[#3A3938] pl-3 font-sans whitespace-normal',
                className
            )}
        >
            <div className="min-w-0 flex-1 py-0.5">
                <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="block w-full cursor-text whitespace-pre-wrap break-words text-left text-[13px] leading-[1.5] text-[#D6D5D4] outline-none hover:text-[#EDEDEF] focus-visible:text-[#EDEDEF] max-md:text-[14px]"
                >
                    {draft.text}
                </button>
                <div className="pt-0.5 text-[11.5px] text-[#8E8D8C]">
                    {label}
                    {outdated && ' · lines changed'}
                </div>
            </div>
            <DraftMenu onEdit={() => setEditing(true)} onDelete={onDelete} />
        </div>
    )
}
