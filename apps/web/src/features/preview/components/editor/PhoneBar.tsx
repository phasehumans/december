import React from 'react'

import { cn } from '@/shared/lib/utils'

export const barButtonClass =
    'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium text-[#D6D5D4] hover:text-white hover:bg-white/[0.06] transition-colors outline-none cursor-pointer'

/**
 * the phone's bar over its one file (I9, as before the tabs): Files, the path (⌘P), the
 * unsaved dot, read only and Resume
 */
export const PhoneBar: React.FC<{
    filesShown: boolean
    onToggleFiles: () => void
    activePath: string | null
    isDirty: boolean
    isSaving: boolean
    readOnlyLabel: string | null
    onResume?: () => void
    isResuming: boolean
    onQuickOpen: () => void
    /** Preview (FL2), Text / Picture (FL1) */
    actions?: React.ReactNode
}> = ({
    filesShown,
    onToggleFiles,
    activePath,
    isDirty,
    isSaving,
    readOnlyLabel,
    onResume,
    isResuming,
    onQuickOpen,
    actions,
}) => {
    const slash = activePath ? activePath.lastIndexOf('/') : -1
    const folder = activePath && slash >= 0 ? activePath.slice(0, slash + 1) : ''
    const name = activePath ? activePath.slice(slash + 1) : ''
    return (
        <div className="h-9 shrink-0 flex items-center gap-2.5 pl-2 pr-2.5 border-b border-[#242323]">
            <button
                type="button"
                aria-pressed={filesShown}
                onClick={onToggleFiles}
                className={cn(
                    'shrink-0 px-2 py-0.5 rounded-md text-[12px] font-medium transition-colors outline-none cursor-pointer',
                    filesShown
                        ? 'bg-[#262626] text-white'
                        : 'text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04]'
                )}
            >
                Files
            </button>
            <button
                type="button"
                onClick={onQuickOpen}
                title={activePath ?? 'Go to file'}
                className="flex-1 min-w-0 truncate text-left font-mono text-[12px] text-[#8F8E8D] outline-none cursor-pointer"
            >
                {activePath ? (
                    <>
                        {folder}
                        <span className="text-[#D6D5D4]">{name}</span>
                    </>
                ) : (
                    'Go to file'
                )}
            </button>
            {isDirty && (
                <span
                    data-testid="editor-unsaved"
                    title="Not saved"
                    className="w-[7px] h-[7px] rounded-full bg-[#EDEDEF] shrink-0"
                />
            )}
            {isSaving && <span className="shrink-0 text-[12px] text-[#6B6A69]">Saving…</span>}
            {activePath && readOnlyLabel && (
                <span className="shrink-0 text-[12px] text-[#6B6A69]">{readOnlyLabel}</span>
            )}
            {activePath && onResume && (
                <button
                    type="button"
                    onClick={onResume}
                    disabled={isResuming}
                    className={barButtonClass}
                >
                    {isResuming ? 'Resuming…' : 'Resume'}
                </button>
            )}
            {actions}
            <button
                type="button"
                onClick={onQuickOpen}
                aria-label="Go to file"
                className="shrink-0 font-mono text-[11px] text-[#6B6A69] border border-[#2A2A2A] rounded-[5px] px-1.5 hover:text-[#D6D5D4] outline-none cursor-pointer"
            >
                ⌘P
            </button>
        </div>
    )
}
