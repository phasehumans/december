import { GitBranch } from 'lucide-react'
import React from 'react'

import { cn } from '@/shared/lib/utils'

const itemButtonClass = 'hover:text-[#D6D5D4] outline-none cursor-pointer'

/**
 * the line under the editor (I5, LY5-A, U8-B), in the Computer tab's strip look. Left: the
 * branch and the error and warning counts (a click shows Problems; a count of 0 is hidden).
 * Right: where the cursor is (a click opens Go to line), Wrap, and the save (S2-B: no indent,
 * no language name). A picture or a markdown preview has no cursor.
 */
export const StatusBar: React.FC<{
    /** a picture shows: no cursor, no indent (FL1) */
    isPicture?: boolean
    /** a markdown preview shows: no cursor, no indent (FL2) */
    isPreview?: boolean
    cursor: { line: number; column: number }
    isDirty: boolean
    isSaving: boolean
    saveError: string | null
    /** "Read only" (a binary or cut file); none when the file can be typed in */
    readOnlyLabel: string | null
    /** the checked out branch, hidden when null */
    branch?: string | null
    /** the session's problems; none before a check */
    counts?: { errors: number; warnings: number } | null
    onToggleProblems?: () => void
    onGoToLine?: () => void
    isWrapped?: boolean
}> = ({
    isPicture = false,
    isPreview = false,
    cursor,
    isDirty,
    isSaving,
    saveError,
    readOnlyLabel,
    branch,
    counts,
    onToggleProblems,
    onGoToLine,
    isWrapped = false,
}) => {
    const hasCounts = Boolean(counts && (counts.errors > 0 || counts.warnings > 0))
    const showsCursor = !isPicture && !isPreview
    return (
        <div
            data-testid="editor-status-bar"
            className="h-6 shrink-0 flex items-center gap-3 px-3 font-sans text-[11px] text-[#8E8D8C] whitespace-nowrap overflow-hidden select-none"
        >
            {branch && (
                <span
                    data-testid="editor-branch"
                    title={branch}
                    className="flex items-center gap-1 min-w-0 max-w-[160px]"
                >
                    <GitBranch className="w-3 h-3 shrink-0" />
                    <span className="truncate">{branch}</span>
                </span>
            )}
            {counts && hasCounts && (
                <button
                    type="button"
                    data-testid="editor-problem-counts"
                    aria-label={`${counts.errors} errors, ${counts.warnings} warnings`}
                    title="Problems"
                    onClick={onToggleProblems}
                    className={cn('flex items-center gap-2.5 tabular-nums', itemButtonClass)}
                >
                    {counts.errors > 0 && (
                        <span data-testid="editor-error-count" className="flex items-center gap-1">
                            <span className="text-[9px] text-[#F87171]">●</span>
                            {counts.errors}
                        </span>
                    )}
                    {counts.warnings > 0 && (
                        <span
                            data-testid="editor-warning-count"
                            className="flex items-center gap-1"
                        >
                            <span className="text-[9px] text-[#E2C08D]">▲</span>
                            {counts.warnings}
                        </span>
                    )}
                </button>
            )}
            <span className="flex-1" />
            {readOnlyLabel && <span>{readOnlyLabel}</span>}
            {showsCursor && (
                <button
                    type="button"
                    title="Go to line"
                    onClick={onGoToLine}
                    className={cn('tabular-nums', itemButtonClass)}
                >
                    Ln {cursor.line}, Col {cursor.column}
                </button>
            )}
            {isWrapped && showsCursor && <span data-testid="editor-wrap">Wrap</span>}
            {saveError ? (
                <span role="alert" title={saveError} className="min-w-0 truncate text-[#F87171]">
                    {saveError}
                </span>
            ) : isPicture ? null : (
                <span className={cn(isDirty && !isSaving && 'text-[#D6D5D4]')}>
                    {isSaving ? 'Saving…' : isDirty ? 'Unsaved' : 'Saved'}
                </span>
            )}
        </div>
    )
}
