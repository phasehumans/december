import { X } from 'lucide-react'
import React from 'react'

import type { ReviewDraft } from '@/features/preview/lib/changesState'

import { reviewPlace } from '@/features/chat/lib/review'
import { Switch } from '@/features/connections/components/ConnectionsUi'
import {
    dangerTextButtonClass,
    primaryButtonClass,
    textButtonClass,
} from '@/features/preview/components/changes/CommentBox'
import { BottomSheet } from '@/shared/components/ui/BottomSheet'
import { cn } from '@/shared/lib/utils'

/**
 * The Review panel (RV-A, review CaB4w3o48ULcjs1vjC6vMb RV2-B): "Review" and Discard all on
 * top, the draft comments as rows of up to two lines (a click goes to the comment, the ×
 * deletes it, RV3-B), the note, then Send to December at the bottom where the note ends.
 * The colours, corners and shadow of the other dropdowns (RV4-B). A popover under the Review
 * button; a bottom sheet on phones. Discard all throws every comment away after an ask
 * (SN2-A); Esc or a click outside only closes it.
 */
interface ReviewPanelProps {
    isOpen: boolean
    drafts: ReviewDraft[]
    note: string
    onNoteChange: (note: string) => void
    onJump: (draft: ReviewDraft) => void
    /** deletes one draft comment (RV3-B) */
    onDelete: (draft: ReviewDraft) => void
    onSend: () => void
    /** throws every draft comment away */
    onDiscard: () => void
    onClose: () => void
    /** also post on the pull request (#660); none without an open one on GitHub */
    postOnPullRequest?: { checked: boolean; onChange: (checked: boolean) => void }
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

/** "secrets.service.ts:47", or "SecretsPage.tsx · Whole file" (BX5) */
const rowPlace = (draft: ReviewDraft) => {
    const name = draft.path.split('/').pop() || draft.path
    return draft.startLine ? reviewPlace({ ...draft, path: name }) : `${name} · Whole file`
}

const PanelBody: React.FC<Omit<ReviewPanelProps, 'isOpen' | 'isPhone' | 'triggerRef'>> = ({
    drafts,
    note,
    onNoteChange,
    onJump,
    onDelete,
    onSend,
    onDiscard,
    postOnPullRequest,
    error,
}) => {
    const [asking, setAsking] = React.useState(false)
    const count = `${drafts.length} ${drafts.length === 1 ? 'comment' : 'comments'}`
    return (
        <>
            <div className="flex h-10 items-center gap-1 pl-3.5 pr-2 max-md:px-1 max-md:pb-1 max-md:h-auto">
                {asking ? (
                    <>
                        <span className="min-w-0 flex-1 truncate text-[13px] text-[#D6D5D4] max-md:text-[15px]">
                            Discard {count}?
                        </span>
                        <button
                            type="button"
                            onClick={() => setAsking(false)}
                            className={textButtonClass}
                        >
                            Keep
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setAsking(false)
                                onDiscard()
                            }}
                            className={dangerTextButtonClass}
                        >
                            Discard
                        </button>
                    </>
                ) : (
                    <>
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#EDEDEF] max-md:text-[15px]">
                            Review
                        </span>
                        <button
                            type="button"
                            onClick={() => setAsking(true)}
                            disabled={drafts.length === 0}
                            className={textButtonClass}
                        >
                            Discard all
                        </button>
                    </>
                )}
            </div>
            <div className="flex max-h-[280px] flex-col overflow-y-auto px-1.5 chat-scrollbar max-md:max-h-none max-md:px-0">
                {drafts.map((draft) => (
                    <div
                        key={draft.id}
                        className="group/row relative flex rounded-md hover:bg-[#2A2A2A] active:bg-[#2A2A2A] focus-within:bg-[#2A2A2A]"
                    >
                        <button
                            type="button"
                            onClick={() => {
                                onJump(draft)
                                scrollToDraft(draft.id)
                            }}
                            className="flex min-w-0 flex-1 flex-col gap-px py-1.5 pl-2 pr-8 text-left cursor-pointer outline-none max-md:py-2"
                        >
                            <span className="truncate text-[11.5px] text-[#8E8D8C]">
                                {rowPlace(draft)}
                            </span>
                            <span className="line-clamp-2 whitespace-pre-wrap break-words text-[13px] leading-[1.45] text-[#D6D5D4] max-md:text-[14px]">
                                {draft.text}
                            </span>
                        </button>
                        <button
                            type="button"
                            aria-label={`Discard comment on ${rowPlace(draft)}`}
                            onClick={() => onDelete(draft)}
                            className="absolute right-1 top-1.5 flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8E8D8C] opacity-0 hover:bg-white/10 active:bg-white/10 hover:text-[#EDEDEF] group-hover/row:opacity-100 focus-visible:opacity-100 outline-none cursor-pointer [@media(hover:none)]:opacity-100 max-md:h-8 max-md:w-8"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                ))}
            </div>
            <div className="px-2.5 pt-2 max-md:px-0">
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
                    className="no-scrollbar block w-full resize-none rounded-[10px] border border-[#313131] bg-transparent px-3 py-2 text-[13px] leading-[1.5] text-[#EDEDEF] placeholder:text-[#6F6E6D] outline-none focus:border-[#5A5A5A] max-md:text-[16px]"
                />
            </div>
            {postOnPullRequest && (
                <div className="flex items-center justify-between gap-3 px-3.5 pt-2.5 text-[13px] text-[#D6D5D4] max-md:px-1 max-md:text-[15px]">
                    <span>Post on the pull request too</span>
                    <Switch
                        size="sm"
                        checked={postOnPullRequest.checked}
                        onChange={postOnPullRequest.onChange}
                        label="Post on the pull request too"
                    />
                </div>
            )}
            {error && (
                <div className="px-3.5 pt-2 text-[12px] text-[#F87171] max-md:px-1">{error}</div>
            )}
            <div className="flex items-center justify-end gap-1 p-2.5 max-md:px-0 max-md:pb-1">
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
}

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
                // review R8: the open motion of the menus, from the corner at its button
                'absolute right-3 top-9 z-40 w-[360px] max-w-[calc(100%-24px)] overflow-hidden rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] shadow-2xl font-sans text-left origin-top-right animate-popover-in'
            )}
        >
            <PanelBody {...body} />
        </div>
    )
}
