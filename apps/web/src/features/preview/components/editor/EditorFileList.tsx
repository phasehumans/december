import React from 'react'

import { ChangedFiles } from './ChangedFiles'
import { Explorer, type ExplorerProps } from './Explorer'

import type { FileListView } from '@/features/preview/lib/editorTabs'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { cn } from '@/shared/lib/utils'

export interface EditorFileListProps {
    view: FileListView
    onViewChange: (view: FileListView) => void
    changed: ParsedFileDiff[]
    workingPath: string | null
    onOpenChanged: (file: ParsedFileDiff) => void
    explorer: Omit<ExplorerProps, 'variant'>
    isPhone?: boolean
    /** at the end of the switch's row: the icon that hides the list */
    action?: React.ReactNode
}

const segClass = (active: boolean) =>
    cn(
        'h-[22px] px-2 rounded-[6px] text-[12px] font-medium whitespace-nowrap transition-colors outline-none cursor-pointer focus-visible:ring-1 focus-visible:ring-white/20',
        active ? 'bg-[#333231] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

/** L-A: the files of the Editor, as "Changed" (what December did) or "All" (the whole tree) */
export const EditorFileList: React.FC<EditorFileListProps> = ({
    view,
    onViewChange,
    changed,
    workingPath,
    onOpenChanged,
    explorer,
    isPhone = false,
    action,
}) => (
    <>
        <div
            className={cn(
                'shrink-0 flex items-center justify-between gap-1',
                isPhone ? 'pb-2' : 'h-9 pl-2 pr-1.5'
            )}
        >
            <div
                role="group"
                aria-label="Files to show"
                className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#212121]"
            >
                <button
                    type="button"
                    aria-pressed={view === 'changed'}
                    onClick={() => onViewChange('changed')}
                    className={segClass(view === 'changed')}
                >
                    Changed{changed.length > 0 && ` ${changed.length}`}
                </button>
                <button
                    type="button"
                    aria-pressed={view === 'all'}
                    onClick={() => onViewChange('all')}
                    className={segClass(view === 'all')}
                >
                    All
                </button>
            </div>
            {action}
        </div>
        {view === 'changed' ? (
            <ChangedFiles
                files={changed}
                activePath={explorer.activePath}
                workingPath={workingPath}
                onOpen={onOpenChanged}
                menuRows={explorer.menuRows}
                isPhone={isPhone}
            />
        ) : (
            <Explorer {...explorer} variant={isPhone ? 'phone' : 'desktop'} />
        )}
    </>
)
