import { Folder, Lock } from 'lucide-react'
import React from 'react'

import { Icons } from '@/shared/components/ui/Icons'

interface MentionChipsProps {
    sessions: Array<{ id: string; label: string }>
    secrets: string[]
    onRemoveSession: (id: string) => void
    onRemoveSecret: (name: string) => void
}

const MentionChip: React.FC<{ icon: React.ReactNode; label: string; onRemove: () => void }> = ({
    icon,
    label,
    onRemove,
}) => (
    <div className="flex min-w-0 max-w-full items-center gap-1.5 text-[#E8E8E8] font-sans font-medium bg-[#2A2928] px-2 py-0.5 rounded-[6px] animate-chat-row-in">
        {icon}
        <span className="text-[12.5px] leading-relaxed truncate max-w-[240px]" title={label}>
            {label}
        </span>
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation()
                onRemove()
            }}
            className="relative tap-area text-[#8F8E8D] hover:text-white transition-colors ml-0.5"
            aria-label={`Remove ${label}`}
        >
            <Icons.X className="w-3 h-3" />
        </button>
    </div>
)

/** the sessions and secrets attached to the prompt, on home and in a session */
export const MentionChips: React.FC<MentionChipsProps> = ({
    sessions,
    secrets,
    onRemoveSession,
    onRemoveSecret,
}) => (
    <>
        {sessions.map(({ id, label }) => (
            <MentionChip
                key={id}
                icon={<Folder className="w-3.5 h-3.5 shrink-0 text-[#8F8E8D]" />}
                label={label}
                onRemove={() => onRemoveSession(id)}
            />
        ))}
        {secrets.map((name) => (
            <MentionChip
                key={name}
                icon={<Lock className="w-3.5 h-3.5 shrink-0 text-[#8F8E8D]" />}
                label={name}
                onRemove={() => onRemoveSecret(name)}
            />
        ))}
    </>
)
