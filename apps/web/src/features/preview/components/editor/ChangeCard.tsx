import { X } from 'lucide-react'
import React from 'react'

import type { StepPrompt } from '@/features/preview/lib/editorChanges'

import { commentCardClass, textButtonClass } from '@/features/preview/components/changes/CommentBox'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { cn } from '@/shared/lib/utils'

/** the cards in the code are never wider than the code in sight */
export const codeCardClass = 'w-full max-w-[470px]'

/**
 * W-A: why some lines are here. The message of the user that caused them, the lines that
 * were there before, and what to do about it. A change no edit step has (a terminal command,
 * or the user's own edit) shows only the old lines.
 */
export const ChangeCard: React.FC<{
    prompt: StepPrompt | null
    oldLines: string[]
    onAsk: () => void
    onViewInChat?: () => void
    /** none when this change can not be undone here */
    onUndo?: () => void
    isUndoOff: boolean
    onClose: () => void
}> = ({ prompt, oldLines, onAsk, onViewInChat, onUndo, isUndoOff, onClose }) => (
    <div
        role="group"
        aria-label="About this change"
        data-testid="editor-change-card"
        onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            onClose()
        }}
        className={cn(commentCardClass, codeCardClass, 'px-3.5 pt-2.5 pb-2 leading-[1.5]')}
    >
        <div className="flex items-center gap-2 text-[11.5px] text-[#8E8D8C]">
            <span className="flex-1 min-w-0 truncate">
                {prompt
                    ? `You asked${prompt.at ? ` ${formatRelativeTime(prompt.at)}` : ''}`
                    : 'Changed in this session'}
            </span>
            <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="shrink-0 -mr-1 w-5 h-5 max-md:w-8 max-md:h-8 flex items-center justify-center rounded-md hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06] outline-none cursor-pointer focus-visible:bg-white/[0.06]"
            >
                <X className="w-3.5 h-3.5" />
            </button>
        </div>
        {prompt && (
            <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap break-words text-[13.5px] text-[#EDEDEF]">
                {prompt.text}
            </p>
        )}
        {oldLines.length > 0 && (
            <div
                aria-label="Before"
                className="mt-2 max-h-[150px] overflow-y-auto rounded-[7px] bg-[#F48771]/[0.07] px-2.5 py-1.5 font-mono text-[12px] leading-[1.6] text-[#F4A3A3] whitespace-pre-wrap break-words chat-scrollbar"
            >
                {oldLines.map((line, index) => (
                    <div key={index}>- {line}</div>
                ))}
            </div>
        )}
        <div className="mt-1.5 -mx-1.5 flex items-center">
            <button
                type="button"
                onClick={onAsk}
                className={cn(textButtonClass, 'text-[#EDEDEF] hover:text-white')}
            >
                Ask about this
            </button>
            {onViewInChat && (
                <button type="button" onClick={onViewInChat} className={textButtonClass}>
                    View in chat
                </button>
            )}
            <span className="flex-1" />
            {onUndo && (
                <button
                    type="button"
                    onClick={onUndo}
                    disabled={isUndoOff}
                    className={cn(
                        textButtonClass,
                        'disabled:opacity-50 disabled:cursor-default disabled:hover:text-[#8E8D8C]'
                    )}
                >
                    Undo
                </button>
            )}
        </div>
    </div>
)
