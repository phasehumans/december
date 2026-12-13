import React from 'react'

import { barButtonClass } from './PhoneBar'

import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

/**
 * one line over the editor with its buttons: unsaved text that asks first, December
 * changed the file, or (phone) a save that failed
 */
export const EditorBar: React.FC<{
    text: string
    actions: { label: string; onClick: () => void }[]
    tone?: 'plain' | 'error'
}> = ({ text, actions, tone = 'plain' }) => (
    <div
        role={tone === 'error' ? 'alert' : undefined}
        className={cn(
            'shrink-0 flex items-center gap-2 px-3.5 py-1.5 text-[12.5px] border-b border-[#242323]',
            tone === 'error' ? 'text-[#F87171]' : 'text-[#8F8E8D] bg-[#1C1C1C]'
        )}
    >
        <span className="flex-1 min-w-0 truncate">{text}</span>
        {actions.map((action) => (
            <button
                key={action.label}
                type="button"
                className={barButtonClass}
                onClick={action.onClick}
            >
                {action.label}
            </button>
        ))}
    </div>
)

/** the editor's place while its file is read, or when it could not be */
export const EditorLoading: React.FC<{ error?: string | null }> = ({ error }) =>
    error ? (
        <div className="p-4 text-[12.5px] text-[#8F8E8D]">{error}</div>
    ) : (
        <div className="p-4 flex flex-col gap-2.5" aria-busy="true">
            {[52, 38, 64, 30, 46].map((width) => (
                <Skeleton
                    key={width}
                    className="h-2.5 bg-white/[0.05] rounded"
                    style={{ width: `${width}%` }}
                />
            ))}
        </div>
    )
