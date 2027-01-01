import React from 'react'

import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

const barButtonClass =
    'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium text-[#D6D5D4] hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06] transition-colors outline-none cursor-pointer focus-visible:bg-white/[0.06] disabled:opacity-50 disabled:cursor-default max-md:py-1.5'

export interface EditorBarAction {
    label: string
    onClick: () => void
    /** primary: the white button; danger: red words */
    tone?: 'primary' | 'danger'
    disabled?: boolean
}

/**
 * one line over the editor with its buttons: a file that is edited (Cancel, Save), a
 * question before text or changes are lost, December changed the file, or what failed
 */
export const EditorBar: React.FC<{
    text: string
    actions: EditorBarAction[]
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
                disabled={action.disabled}
                className={cn(
                    action.tone === 'primary'
                        ? cn(primaryButtonClass, 'shrink-0 h-6 py-0 flex items-center max-md:h-8')
                        : barButtonClass,
                    action.tone === 'danger' && 'text-[#F87171] hover:text-[#FCA5A5]'
                )}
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
