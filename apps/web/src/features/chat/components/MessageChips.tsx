import { Folder, Lock } from 'lucide-react'
import React from 'react'

import type { PromptMentions } from '@/features/chat/lib/promptMentions'

import { attachmentLabel } from '@/features/chat/lib/promptRequest'

interface MessageChipsProps extends PromptMentions {
    files?: Array<{ id?: string; name: string }>
    testId?: string
}

const chipClass =
    'bg-[#2A2928] text-[#E8E8E8] text-[12.5px] font-medium leading-relaxed px-2 py-0.5 rounded-[6px] max-w-[220px]'
const iconClass = 'w-3.5 h-3.5 shrink-0 text-[#8F8E8D]'

/** what went with a message of the user, in the chip style of the prompt box */
export const MessageChips: React.FC<MessageChipsProps> = ({
    files = [],
    sessions,
    secrets,
    testId,
}) => {
    if (files.length + sessions.length + secrets.length === 0) return null
    return (
        <div data-testid={testId} className="flex flex-wrap justify-end gap-1.5 max-w-[95%]">
            {files.map((file, index) => (
                <span key={file.id ?? `${file.name}-${index}`} className={`${chipClass} truncate`}>
                    {attachmentLabel(file.name)}
                </span>
            ))}
            {sessions.map((title, index) => (
                <span
                    key={`session-${index}`}
                    title={title}
                    className={`${chipClass} inline-flex items-center gap-1.5`}
                >
                    <Folder className={iconClass} />
                    <span className="truncate">{title}</span>
                </span>
            ))}
            {secrets.map((name) => (
                <span
                    key={`secret-${name}`}
                    title={name}
                    className={`${chipClass} inline-flex items-center gap-1.5`}
                >
                    <Lock className={iconClass} />
                    <span className="truncate">{name}</span>
                </span>
            ))}
        </div>
    )
}
