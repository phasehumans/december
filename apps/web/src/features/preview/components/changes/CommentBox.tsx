import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { commentPlaceholder, reviewLineLabel } from '@/features/chat/lib/review'
import {
    menuIconClass,
    menuRowClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { primaryButtonClass as sharedPrimaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

/**
 * the comment card (CB1-B, review 5NgPzDaVfpEkD9d2u9jx98): the chat prompt box made small,
 * one box that is itself the editor
 */
export const commentCardClass =
    'rounded-[14px] border border-[#313131] bg-[#1F1F1F] font-sans transition-colors focus-within:border-white/10 whitespace-normal'

export const primaryButtonClass = cn(
    sharedPrimaryButtonClass,
    'flex h-6 items-center py-0 outline-none max-md:h-8 max-md:px-3.5 max-md:text-[13px]'
)
/** a plain grey word, no box */
export const textButtonClass =
    'flex h-6 items-center rounded-[6px] px-1.5 text-[12px] text-[#8E8D8C] hover:text-[#EDEDEF] cursor-pointer outline-none focus-visible:text-[#EDEDEF] max-md:h-8 max-md:px-2.5 max-md:text-[13px]'
/** the red word of a discard ask (BX2-A, SN2-A) */
export const dangerTextButtonClass =
    'flex h-6 items-center rounded-[6px] px-1.5 text-[12px] text-[#F87171] hover:text-[#FCA5A5] cursor-pointer outline-none focus-visible:text-[#FCA5A5] max-md:h-8 max-md:px-2.5 max-md:text-[13px]'

/** the round send arrow of the chat prompt box, small (CB5-B): grey until there is text */
const ArrowButton: React.FC<{ label: string; disabled: boolean; onClick: () => void }> = ({
    label,
    disabled,
    onClick,
}) => (
    <Tooltip content={label} position="top" usePortal disabled={disabled}>
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            aria-label={label}
            className={cn(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-1 focus-visible:ring-[#8E8D8C] max-md:h-8 max-md:w-8',
                disabled
                    ? 'bg-[#2C2C2E] text-[#4A4A4A] cursor-default'
                    : 'btn-press bg-[#D6D5D4] text-black hover:bg-white cursor-pointer'
            )}
        >
            <Icons.ArrowRight className="h-3.5 w-3.5 stroke-[2px]" />
        </button>
    </Tooltip>
)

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
 * The box to write a comment (CB1-B): the lines it is about in the placeholder (CB3-B),
 * Cancel and the round arrow at the right (CB5-B). Enter adds, Shift+Enter is a new line,
 * Esc cancels. With text, Cancel and Esc ask first (BX2-A). `onSendNow` adds "Send now",
 * which sends this one comment to December at once (SN1-B).
 */
export const CommentBox: React.FC<{
    placeholder: string
    initial?: string
    /** the arrow's name: "Comment", or "Save" for an edit */
    submitLabel?: string
    /** a short grey line under the text (the 50 comments limit, a send that failed) */
    notice?: string | null
    onSubmit: (text: string) => void
    onCancel: () => void
    /** every change of the text, so it can be kept (BX1) */
    onTextChange?: (text: string) => void
    onSendNow?: (text: string) => void
    className?: string
}> = ({
    placeholder,
    initial = '',
    submitLabel = 'Comment',
    notice,
    onSubmit,
    onCancel,
    onTextChange,
    onSendNow,
    className,
}) => {
    const [text, setText] = React.useState(initial)
    const [asking, setAsking] = React.useState(false)
    const ref = React.useRef<HTMLTextAreaElement | null>(null)
    useGrow(ref, text)
    React.useEffect(() => {
        const box = ref.current
        if (!box) return
        box.focus({ preventScroll: true })
        box.setSelectionRange(box.value.length, box.value.length)
    }, [])
    const hasText = Boolean(text.trim())
    const dirty = hasText && text !== initial
    const submit = () => {
        if (hasText) onSubmit(text.trim())
    }
    const cancel = () => {
        if (dirty) setAsking(true)
        else onCancel()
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
                onChange={(event) => {
                    setText(event.target.value)
                    setAsking(false)
                    onTextChange?.(event.target.value)
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        if (asking) setAsking(false)
                        else cancel()
                    } else if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                    ) {
                        event.preventDefault()
                        submit()
                    }
                }}
                placeholder={placeholder}
                aria-label="Comment"
                rows={1}
                className="block max-h-[220px] w-full resize-none overflow-y-auto bg-transparent px-3.5 pt-[11px] pb-0.5 text-[13.5px] leading-[1.5] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none no-scrollbar max-md:max-h-[262px] max-md:text-[16px]"
            />
            {notice && <div className="px-3.5 pt-0.5 text-[11.5px] text-[#C4C3C2]">{notice}</div>}
            <div className="flex items-center gap-1 pb-2 pl-3.5 pr-2 pt-1">
                {asking ? (
                    <>
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-[#8E8D8C]">
                            {initial ? 'Discard your edit?' : 'Discard this comment?'}
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                setAsking(false)
                                ref.current?.focus()
                            }}
                            className={textButtonClass}
                        >
                            Keep
                        </button>
                        <button type="button" onClick={onCancel} className={dangerTextButtonClass}>
                            Discard
                        </button>
                    </>
                ) : (
                    <>
                        <span className="flex-1" />
                        <button type="button" onClick={cancel} className={textButtonClass}>
                            Cancel
                        </button>
                        {onSendNow && (
                            <button
                                type="button"
                                onClick={() => {
                                    if (hasText) onSendNow(text.trim())
                                }}
                                disabled={!hasText}
                                className={cn(
                                    textButtonClass,
                                    'disabled:cursor-default disabled:opacity-50 disabled:hover:text-[#8E8D8C]'
                                )}
                            >
                                Send now
                            </button>
                        )}
                        <ArrowButton label={submitLabel} disabled={!hasText} onClick={submit} />
                    </>
                )}
            </div>
        </div>
    )
}

const MENU_WIDTH = 128

/** the ⋯ of a saved comment: Edit and Discard in a small menu kept in view (not cut by the code pane) */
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
                    'flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8E8D8C] opacity-0 transition-opacity hover:bg-white/10 active:bg-white/10 hover:text-[#EDEDEF] group-hover/draft:opacity-100 focus-visible:opacity-100 focus-visible:bg-white/10 outline-none cursor-pointer [@media(hover:none)]:opacity-100 max-md:h-8 max-md:w-8',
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
                            className={cn(menuRowClass, 'text-[#F87171]')}
                        >
                            <Trash2 className={menuIconClass} />
                            Discard
                        </button>
                    </div>,
                    document.body
                )}
        </>
    )
}

/** a saved comment (CM1-B): the comment box, read only, a little darker and with no buttons */
export const savedCardClass =
    'rounded-[14px] border border-[#2C2C2C] bg-[#1C1C1C] font-sans whitespace-normal'

/**
 * A saved comment (review CaB4w3o48ULcjs1vjC6vMb): the box it was typed in stays where it
 * was and turns read only (CM1-B). The grey line under the text says its state, "Pending"
 * until the review goes, and the lines only when they changed or for a whole file (CM2-B).
 * A click on the text edits it, the ⋯ has Edit and Discard. A comment of the last review sent
 * says "Sent · View in chat", which opens its review card in the chat (CM4-B).
 */
export const DraftCard: React.FC<{
    draft: ReviewDraft
    /** the lines of the comment are no longer in the diff */
    outdated?: boolean
    /** a comment of the last review sent: read only */
    sent?: boolean
    onEdit?: (text: string) => void
    onDelete?: () => void
    onViewInChat?: () => void
    className?: string
}> = ({ draft, outdated, sent, onEdit, onDelete, onViewInChat, className }) => {
    const [editing, setEditing] = React.useState(false)
    // the place only where the card's spot does not say it: a whole file, lines that changed
    const place = !draft.startLine
        ? 'Whole file'
        : outdated
          ? `${reviewLineLabel(draft)} · lines changed`
          : null
    const state = sent ? 'Sent' : 'Pending'
    const status = place ? `${place} · ${state}` : state
    if (sent) {
        return (
            <div data-testid="review-sent" className={cn(savedCardClass, className)}>
                <div className="whitespace-pre-wrap break-words px-3.5 pt-2.5 text-[13.5px] leading-[1.5] text-[#B9B8B6] max-md:text-[14px]">
                    {draft.text}
                </div>
                <div className="flex items-center gap-1 px-3.5 pb-2.5 pt-1 text-[11.5px] text-[#8E8D8C]">
                    <span>{status}</span>
                    {onViewInChat && (
                        <>
                            <span aria-hidden="true">·</span>
                            <button
                                type="button"
                                onClick={onViewInChat}
                                className="text-[#D6D5D4] hover:text-white cursor-pointer outline-none focus-visible:text-white"
                            >
                                View in chat
                            </button>
                        </>
                    )}
                </div>
            </div>
        )
    }
    if (editing) {
        return (
            <CommentBox
                placeholder={commentPlaceholder(draft)}
                initial={draft.text}
                submitLabel="Save"
                onSubmit={(text) => {
                    onEdit?.(text)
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
            className={cn('group/draft', savedCardClass, className)}
        >
            <button
                type="button"
                onClick={() => setEditing(true)}
                className="block w-full cursor-text whitespace-pre-wrap break-words px-3.5 pt-2.5 text-left text-[13.5px] leading-[1.5] text-[#D6D5D4] outline-none hover:text-[#EDEDEF] focus-visible:text-[#EDEDEF] max-md:text-[14px]"
            >
                {draft.text}
            </button>
            <div className="flex items-center gap-1 pb-1.5 pl-3.5 pr-1.5 text-[11.5px] text-[#8E8D8C]">
                <span className="min-w-0 flex-1 truncate">{status}</span>
                <DraftMenu onEdit={() => setEditing(true)} onDelete={() => onDelete?.()} />
            </div>
        </div>
    )
}
