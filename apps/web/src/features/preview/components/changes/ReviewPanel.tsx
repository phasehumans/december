import React from 'react'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { reviewPlace } from '@/features/chat/lib/review'
import {
    primaryButtonClass,
    textButtonClass,
} from '@/features/preview/components/changes/CommentBox'
import { BottomSheet } from '@/shared/components/ui/BottomSheet'
import { cn } from '@/shared/lib/utils'

/**
 * The Review panel (RV-A, CC6): the count and Send to December on one line, the draft
 * comments as plain rows (a click goes to the comment), and a note. A popover under the
 * Review button; a bottom sheet on phones.
 */
interface ReviewPanelProps {
    isOpen: boolean
    drafts: ReviewDraft[]
    note: string
    onNoteChange: (note: string) => void
    onJump: (draft: ReviewDraft) => void
    onSend: () => void
    onClose: () => void
    /** a send that no chat took */
    error: string | null
    isPhone: boolean
    /** the Review button: a click on it is no click outside */
    triggerRef: React.RefObject<HTMLElement | null>
}

/** after the file opens and scrolls in, bring the comment itself into view */
const scrollToDraft = (id: string) => {
    window.setTimeout(() => {
        const element = Array.from(document.querySelectorAll<HTMLElement>('[data-draft-id]')).find(
            (item) => item.dataset.draftId === id
        )
        element?.scrollIntoView?.({ block: 'center' })
    }, 80)
}

const PanelBody: React.FC<Omit<ReviewPanelProps, 'isOpen' | 'isPhone' | 'triggerRef'>> = ({
    drafts,
    note,
    onNoteChange,
    onJump,
    onSend,
    onClose,
    error,
}) => (
    <>
        <div className="flex items-center gap-1 py-2 pl-3.5 pr-2 max-md:px-1 max-md:pb-2 max-md:pt-0">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#EDEDEF] max-md:text-[15px]">
                {drafts.length} {drafts.length === 1 ? 'comment' : 'comments'}
            </span>
            <button type="button" onClick={onClose} className={textButtonClass}>
                Cancel
            </button>
            <button
                type="button"
                onClick={onSend}
                disabled={drafts.length === 0}
                className={primaryButtonClass}
            >
                Send to December
            </button>
        </div>
        <div className="flex max-h-[240px] flex-col overflow-y-auto px-1.5 pb-1 chat-scrollbar max-md:max-h-none max-md:px-0">
            {drafts.map((draft) => (
                <button
                    key={draft.id}
                    type="button"
                    onClick={() => {
                        onJump(draft)
                        scrollToDraft(draft.id)
                    }}
                    className="flex flex-col gap-px rounded-md px-2 py-1.5 text-left hover:bg-[#262626] cursor-pointer outline-none focus-visible:bg-[#262626] max-md:py-2"
                >
                    <span className="truncate text-[11.5px] text-[#8E8D8C]">
                        {reviewPlace({ ...draft, path: draft.path.split('/').pop() || draft.path })}
                    </span>
                    <span className="truncate text-[13px] text-[#D6D5D4] max-md:text-[14px]">
                        {draft.text.split('\n')[0]}
                    </span>
                </button>
            ))}
        </div>
        <div className="border-t border-[#2A2928]">
            <textarea
                value={note}
                onChange={(event) => onNoteChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                        event.preventDefault()
                        onSend()
                    }
                }}
                placeholder="Add a note"
                aria-label="Review note"
                rows={2}
                className="block w-full resize-none bg-transparent px-3.5 py-2.5 text-[13px] leading-[1.5] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none max-md:px-1 max-md:text-[16px]"
            />
        </div>
        {error && (
            <div className="px-3.5 pb-2.5 text-[12px] text-[#E57373] max-md:px-1">{error}</div>
        )}
    </>
)

export const ReviewPanel: React.FC<ReviewPanelProps> = ({
    isOpen,
    isPhone,
    triggerRef,
    ...body
}) => {
    const panelRef = React.useRef<HTMLDivElement | null>(null)
    const { onClose } = body
    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
                onClose()
            }
        }
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose()
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [isOpen, isPhone, onClose, triggerRef])

    if (isPhone) {
        return (
            <BottomSheet isOpen={isOpen} onClose={onClose} ariaLabel="Review" avoidKeyboard>
                <PanelBody {...body} />
            </BottomSheet>
        )
    }
    if (!isOpen) return null
    return (
        <div
            ref={panelRef}
            role="dialog"
            aria-label="Review"
            className={cn(
                'absolute right-3 top-9 z-40 w-[340px] max-w-[calc(100%-24px)] overflow-hidden rounded-xl border border-[#2A2928] bg-[#1C1C1C] shadow-2xl font-sans'
            )}
        >
            <PanelBody {...body} />
        </div>
    )
}
