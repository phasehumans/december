import React from 'react'

import { CopyButton } from './CopyButton'

import type { ChatMessageProps } from '@/features/chat/types'

import { useModelSelection } from '@/features/home/model-selection'

/** a message of the user: the bubble, the files sent with it, and Copy on hover */
const ChatMessageComponent: React.FC<ChatMessageProps> = ({ content, attachments }) => (
    <div className="group/copy flex w-full flex-col items-end gap-1 font-sans">
        <div className="bg-[#1B1B1B] px-4 py-2.5 rounded-xl text-[13.5px] leading-relaxed text-[#EDEDED] selection:bg-blue-500/20 shadow-sm max-w-[95%] break-words whitespace-pre-wrap border-none">
            {content}
        </div>
        {attachments && attachments.length > 0 && (
            // the files sent with this message, in the chip style of the prompt box
            <div className="flex flex-wrap justify-end gap-1.5 max-w-[95%]">
                {attachments.map((file, fileIndex) => (
                    <span
                        key={file.id ?? `${file.name}-${fileIndex}`}
                        className="bg-[#2A2928] text-[#E8E8E8] text-[12.5px] font-medium leading-relaxed px-2 py-0.5 rounded-[6px] truncate max-w-[220px]"
                    >
                        {file.name}
                    </span>
                ))}
            </div>
        )}
        {content.trim() && <CopyButton text={content} className="-mt-0.5" />}
    </div>
)

// shown under an own-key error: switches the prompt box to december credits. the user
// sends the prompt again; nothing is resent automatically.
export const SwitchToCreditsButton: React.FC = () => {
    const [switched, setSwitched] = React.useState(false)
    return (
        <div className="mt-2">
            <button
                type="button"
                disabled={switched}
                onClick={() => {
                    // credits on the last Claude model used on credits
                    useModelSelection
                        .getState()
                        .select({ model: '', provider: '', source: 'CREDITS' })
                    setSwitched(true)
                }}
                className="px-2.5 py-1 rounded-lg border border-[#2A2928] bg-[#1E1E1E] text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] disabled:opacity-60 disabled:cursor-default cursor-pointer transition-colors"
            >
                {switched
                    ? 'Switched to December credits. Send your message again.'
                    : 'Switch to December credits'}
            </button>
        </div>
    )
}

export const ChatMessage = React.memo(ChatMessageComponent)
