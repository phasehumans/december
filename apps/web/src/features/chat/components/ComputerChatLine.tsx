import React from 'react'

import { ComputerLiveDot } from '@/features/preview/components/ComputerLiveDot'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { useIsPhone } from '@/shared/lib/useIsPhone'

/**
 * MB5-B: on a phone the chat and the workspace are two screens, and the small Computer
 * window is desktop only. While the agent uses the computer, one line above the prompt box
 * says so with the agent's newest step, and View opens the Computer tab. The line goes away
 * when the agent stops; it never shows on a desktop.
 */

interface ComputerChatLineProps {
    sessionId?: string | null
    /** December works on a turn of this session */
    isGenerating: boolean
}

// the small secondary button of the chat cards (SECONDARY in ErrorCard)
const VIEW_BUTTON =
    'shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer transition-colors'

// the path of the "Used the computer" chat row: the phone tabs take the request and show
// Computer. Like the small window on a desktop, it does not ask a paused computer to start
const openComputer = () => requestWorkspaceTab('desktop')

/** the line itself: reads the agent's screen steps, so it mounts on phones only */
const PhoneComputerLine: React.FC<{ sessionId: string; isGenerating: boolean }> = ({
    sessionId,
    isGenerating,
}) => {
    const { onScreen, lastStep } = useAgentOnScreen(sessionId, isGenerating)
    if (!onScreen) return null
    const words = lastStep?.label.trim() ?? ''
    return (
        <div
            data-testid="computer-chat-line"
            className="mb-1.5 flex h-[34px] min-w-0 items-center gap-2 rounded-[10px] border border-[#2B2A2D] bg-[#191919] pl-3 pr-[3px] font-sans text-[12px] leading-4 text-[#C9C8C6]"
        >
            <ComputerLiveDot />
            <span data-testid="computer-chat-line-words" className="min-w-0 flex-1 truncate">
                Computer
                {words && (
                    <>
                        <span className="text-[#5E5D5C]"> · </span>
                        {words}
                    </>
                )}
            </span>
            <button
                type="button"
                onClick={openComputer}
                data-testid="computer-chat-line-view"
                className={VIEW_BUTTON}
            >
                View
            </button>
        </div>
    )
}

export const ComputerChatLine: React.FC<ComputerChatLineProps> = ({ sessionId, isGenerating }) => {
    const isPhone = useIsPhone()
    if (!isPhone || !sessionId) return null
    return <PhoneComputerLine sessionId={sessionId} isGenerating={isGenerating} />
}
