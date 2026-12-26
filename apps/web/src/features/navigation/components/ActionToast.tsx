import React from 'react'
import { createPortal } from 'react-dom'

import type { useSessionActions } from '@/features/sessions/hooks/useSessionActions'

import { useExitGhost } from '@/shared/lib/exitGhost'
import { cn } from '@/shared/lib/utils'

/**
 * the result of a session action run from the search modal, which has no list to show it in:
 * why it failed, or "Archived · Undo" for a few seconds. it has the look and the place of the
 * notification toast, clear of the prompt box
 */
export const ActionToast: React.FC<{
    actions: Pick<
        ReturnType<typeof useSessionActions>,
        'notice' | 'undo' | 'undoArchive' | 'mergedUndo' | 'undoArchiveMerged'
    >
    isMobile: boolean
}> = ({ actions, isMobile }) => {
    const { notice, undo, undoArchive, mergedUndo, undoArchiveMerged } = actions
    const line = notice
        ? { text: notice }
        : mergedUndo
          ? {
                text: `Archived ${mergedUndo.sessionIds.length}`,
                onUndo: () => void undoArchiveMerged(),
            }
          : undo
            ? { text: 'Archived', onUndo: undoArchive }
            : null
    const isShown = Boolean(line) && typeof document !== 'undefined'
    // A4: the toast fades out in 120 ms
    const exitRef = useExitGhost(isShown)
    if (!line || !isShown) return null
    return createPortal(
        <div
            ref={exitRef}
            className={cn(
                'pointer-events-none fixed z-[210] flex font-sans',
                isMobile
                    ? 'inset-x-2 top-[calc(env(safe-area-inset-top,0px)+8px)] justify-center'
                    : 'right-4 bottom-4'
            )}
        >
            <div
                role="status"
                data-exit="animate-toast-out"
                className="pointer-events-auto flex items-center gap-4 rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] px-3.5 py-2 text-[13px] shadow-2xl animate-toast-in"
            >
                <span className={notice ? 'text-[#E5B567]' : 'text-[#8F8E8D]'}>{line.text}</span>
                {line.onUndo && (
                    <button
                        type="button"
                        onClick={line.onUndo}
                        className="font-medium text-[#E8E8E8] hover:text-white cursor-pointer"
                    >
                        Undo
                    </button>
                )}
            </div>
        </div>,
        document.body
    )
}
