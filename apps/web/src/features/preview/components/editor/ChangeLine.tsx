import { ChevronDown, ChevronUp } from 'lucide-react'
import React from 'react'

import { ChangeCounts } from './ChangedFiles'

import { Icons } from '@/shared/components/ui/Icons'
import { formatRelativeTime } from '@/shared/lib/relativeTime'

const wordButtonClass =
    'shrink-0 text-[#D6D5D4] hover:text-white outline-none cursor-pointer focus-visible:text-white disabled:opacity-50 disabled:cursor-default'
const stepButtonClass =
    'flex items-center justify-center w-6 h-6 max-md:w-8 rounded-md text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06] focus-visible:bg-white/[0.06] outline-none cursor-pointer'

/** the changes of the open file */
export interface ChangeLineFile {
    /** a step of December wrote it; else the user or a command did */
    byDecember: boolean
    isNew: boolean
    /** when December was asked for the last change */
    at?: string
    additions: number
    deletions: number
    /** the changes the arrows go through, and the one they are at (0-based) */
    count: number
    index: number
}

/**
 * B-A: the line under the code says what December did in this file, with arrows from change
 * to change. While December writes: the file it is in, and Follow (F-A). After an undo: Put
 * back (U-A). All of it is on the left: the Computer mini window sits over the right corner.
 * Nothing shows for a file with no changes.
 */
export const ChangeLine: React.FC<{
    file: ChangeLineFile | null
    onStep: (by: 1 | -1) => void
    working: { name: string | null; isFollowing: boolean; onFollow: () => void } | null
    undone: { name: string; isBusy: boolean; onPutBack: () => void } | null
}> = ({ file, onStep, working, undone }) => {
    if (!working && !undone && !file) return null
    const content = working ? (
        <>
            <Icons.DecemberLogo className="w-3.5 h-3.5 shrink-0 text-[#87B2F4]" />
            <span className="min-w-0 truncate text-[#D6D5D4]">
                {working.name
                    ? `December is working in ${working.name}`
                    : 'December is working in this file'}
            </span>
            <button
                type="button"
                data-follow
                aria-pressed={working.isFollowing}
                onClick={working.onFollow}
                className={working.isFollowing ? 'shrink-0 cursor-pointer' : wordButtonClass}
            >
                {working.isFollowing ? 'Following' : 'Follow'}
            </button>
        </>
    ) : undone ? (
        <>
            <span className="min-w-0 truncate">Changes in {undone.name} undone</span>
            <button
                type="button"
                onClick={undone.onPutBack}
                disabled={undone.isBusy}
                className={wordButtonClass}
            >
                Put back
            </button>
        </>
    ) : file ? (
        <>
            {file.byDecember && (
                <Icons.DecemberLogo className="w-3.5 h-3.5 shrink-0 text-[#D6D5D4]" />
            )}
            <span className="min-w-0 truncate text-[#D6D5D4]">
                {file.isNew ? 'New file' : 'Changed'}
                {file.byDecember && ' by December'}
            </span>
            {file.at && (
                <span className="shrink-0 max-md:hidden">{formatRelativeTime(file.at)}</span>
            )}
            <ChangeCounts
                additions={file.additions}
                deletions={file.deletions}
                className="text-[11.5px]"
            />
            {file.count > 0 && (
                <span className="shrink-0 flex items-center pl-1.5">
                    <span className="pr-1 tabular-nums">
                        <span className="max-md:hidden">Change </span>
                        {file.index + 1} of {file.count}
                    </span>
                    <button
                        type="button"
                        aria-label="Previous change"
                        onClick={() => onStep(-1)}
                        className={stepButtonClass}
                    >
                        <ChevronUp className="w-4 h-4" />
                    </button>
                    <button
                        type="button"
                        aria-label="Next change"
                        onClick={() => onStep(1)}
                        className={stepButtonClass}
                    >
                        <ChevronDown className="w-4 h-4" />
                    </button>
                </span>
            )}
        </>
    ) : null
    return (
        <div
            data-testid="editor-change-line"
            className="h-7 max-md:h-9 shrink-0 flex items-center gap-2 px-3 font-sans text-[12px] text-[#8E8D8C] whitespace-nowrap overflow-hidden select-none"
        >
            {content}
        </div>
    )
}
