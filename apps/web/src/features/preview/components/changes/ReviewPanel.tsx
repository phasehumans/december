import React from 'react'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { reviewPlace } from '@/features/chat/lib/review'
import {
    ghostButtonClass,
    primaryButtonClass,
} from '@/features/preview/components/changes/CommentBox'
import { BottomSheet } from '@/shared/components/ui/BottomSheet'
import { cn } from '@/shared/lib/utils'

/**
 * The Review panel (RV-A, RV1): the draft comments (a click goes to its file), a note, and
 * Send to December. A popover under the Review button; a bottom sheet on phones.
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
        <div className="px-3.5 pt-3 text-[14px] font-semibold text-[#EDEDEF]">Review</div>
        <div className="px-3.5 pb-2 text-[12.5px] text-[#8E8D8C]">
            {drafts.length} {drafts.length === 1 ? 'comment' : 'comments'}
        </div>
        <div className="flex max-h-[240px] flex-col overflow-y-auto px-1.5 chat-scrollbar">
            {drafts.map((draft) => (
                <button
                    key={draft.id}
                    type="button"
                    onClick={() => onJump(draft)}
                    className="flex flex-col rounded-[7px] px-2 py-1.5 text-left hover:bg-[#262626] cursor-pointer outline-none focus-visible:bg-[#262626]"
                >
                    <span className="truncate font-mono text-[12px] text-[#8E8D8C]">
                        {reviewPlace({ ...draft, path: draft.path.split('/').pop() || draft.path })}
                    </span>
                    <span className="truncate text-[13px] text-[#D6D5D4]">{draft.text}</span>
                </button>
            ))}
        </div>
        <textarea
            value={note}
            onChange={(event) => onNoteChange(event.target.value)}
            onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault()
                    onSend()
                }
            }}
            placeholder="Add a note (optional)"
            aria-label="Review note"
            rows={3}
            className="mx-3.5 mt-2 block w-[calc(100%-28px)] resize-none rounded-lg border border-[#333231] bg-[#151515] px-2.5 py-1.5 text-[13px] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none focus:border-[#4A4948] max-md:text-[16px]"
        />
        {error && <div className="px-3.5 pt-2 text-[12.5px] text-[#E57373]">{error}</div>}
        <div className="flex justify-end gap-1.5 px-3.5 pb-3 pt-2.5">
            <button type="button" onClick={onClose} className={ghostButtonClass}>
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
                'absolute right-3 top-9 z-40 w-[340px] max-w-[calc(100%-24px)] overflow-hidden rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl font-sans'
            )}
        >
            <PanelBody {...body} />
        </div>
    )
}
