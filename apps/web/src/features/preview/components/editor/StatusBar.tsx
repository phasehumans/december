import React from 'react'

import type { EditorIndent } from '@/features/preview/lib/editorFiles'

import { languageName } from '@/features/preview/lib/editorFiles'
import { cn } from '@/shared/lib/utils'

/** the line under the editor (I5): where the cursor is, the indent, the language, the save */
export const StatusBar: React.FC<{
    path: string
    cursor: { line: number; column: number }
    indent: EditorIndent
    isDirty: boolean
    isSaving: boolean
    saveError: string | null
    /** "Paused, read only" or "Read only"; none when the file can be typed in */
    readOnlyLabel: string | null
    /** a Resume button where the Explorer does not show one */
    onResume?: () => void
    isResuming?: boolean
}> = ({
    path,
    cursor,
    indent,
    isDirty,
    isSaving,
    saveError,
    readOnlyLabel,
    onResume,
    isResuming = false,
}) => (
    <div
        data-testid="editor-status-bar"
        className="h-6 shrink-0 flex items-center gap-4 px-3 border-t border-[#242323] text-[11px] text-[#7B7A79] whitespace-nowrap overflow-hidden select-none"
    >
        <span className="tabular-nums">
            Ln {cursor.line}, Col {cursor.column}
        </span>
        <span>{indent.tabs ? 'Tab' : `Spaces: ${indent.size}`}</span>
        <span>{languageName(path)}</span>
        <span className="flex-1" />
        {readOnlyLabel && <span>{readOnlyLabel}</span>}
        {onResume && (
            <button
                type="button"
                onClick={onResume}
                disabled={isResuming}
                className="text-[#D6D5D4] hover:text-white outline-none cursor-pointer disabled:opacity-60"
            >
                {isResuming ? 'Resuming…' : 'Resume'}
            </button>
        )}
        {saveError ? (
            <span role="alert" title={saveError} className="min-w-0 truncate text-[#F87171]">
                {saveError}
            </span>
        ) : (
            <span className={cn(isDirty && !isSaving && 'text-[#B9B8B6]')}>
                {isSaving ? 'Saving…' : isDirty ? 'Unsaved' : 'Saved'}
            </span>
        )}
    </div>
)
