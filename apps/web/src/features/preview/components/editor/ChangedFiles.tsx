import React from 'react'

import { useFileRowMenu } from './EditorMenu'

import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'
import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { cleanEditorPath } from '@/features/preview/lib/editorFiles'
import { Icons } from '@/shared/components/ui/Icons'
import { cn } from '@/shared/lib/utils'

/**
 * L-A: the files the session changed, each with its folder and line counts. The one December
 * works on has its mark. A deleted file, or a folder sent as one row, shows in Changes.
 */
export const ChangedFiles: React.FC<{
    files: ParsedFileDiff[]
    activePath: string | null
    /** the file December writes now */
    workingPath: string | null
    onOpen: (file: ParsedFileDiff) => void
    menuRows: (path: string, isFolder: boolean) => MenuRowSpec[]
    isPhone?: boolean
}> = ({ files, activePath, workingPath, onOpen, menuRows, isPhone = false }) => {
    const listRef = React.useRef<HTMLDivElement | null>(null)
    const { hostRef, openMenu, menu } = useFileRowMenu({
        rowsOf: menuRows,
        returnFocusRef: listRef,
    })
    return (
        <div ref={hostRef} className="relative flex-1 min-h-0 flex flex-col">
            <div
                ref={listRef}
                role="list"
                aria-label="Changed files"
                className={cn(
                    'flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden pb-2 chat-scrollbar',
                    !isPhone && 'px-2'
                )}
            >
                {files.length === 0 && (
                    <p className="px-1.5 pt-1 text-[12.5px] text-[#8E8D8C]">No changes yet</p>
                )}
                {files.map((file) => {
                    const path = cleanEditorPath(file.filePath)
                    const isActive = path === activePath
                    const isGone = file.action === 'deleted'
                    return (
                        <div key={path} role="listitem" className="shrink-0">
                            <button
                                type="button"
                                title={path}
                                aria-current={isActive || undefined}
                                onClick={() => onOpen(file)}
                                onContextMenu={(event) => {
                                    if (!isPhone) openMenu(event, path)
                                }}
                                className={cn(
                                    'w-full h-[38px] flex items-center gap-2 px-2 rounded-md text-left outline-none cursor-pointer focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/20',
                                    isActive
                                        ? 'bg-[#262626]'
                                        : 'hover:bg-white/[0.03] active:bg-white/[0.03]'
                                )}
                            >
                                <span className="flex-1 min-w-0 leading-[1.3]">
                                    <span
                                        className={cn(
                                            'block truncate text-[13px]',
                                            isActive ? 'text-white' : 'text-[#B9B8B6]',
                                            isGone && 'line-through'
                                        )}
                                    >
                                        {file.fileName}
                                    </span>
                                    {file.directory && (
                                        <span className="block truncate text-[11px] text-[#7B7A79]">
                                            {file.directory}
                                        </span>
                                    )}
                                </span>
                                {path === workingPath ? (
                                    <span role="img" aria-label="December is working in this file">
                                        <Icons.DecemberLogo className="w-3.5 h-3.5 text-[#87B2F4]" />
                                    </span>
                                ) : (
                                    <ChangeCounts
                                        additions={file.additions}
                                        deletions={file.deletions}
                                        className="text-[11px]"
                                    />
                                )}
                            </button>
                        </div>
                    )
                })}
            </div>
            {menu}
        </div>
    )
}

/** "+5 -3" in the colours of the Changes tab; a count of 0 is left out */
export const ChangeCounts: React.FC<{
    additions: number
    deletions: number
    className?: string
}> = ({ additions, deletions, className }) => (
    <span className={cn('shrink-0 flex gap-1.5 font-mono tabular-nums', className)}>
        {additions > 0 && <span className="text-ok">+{additions}</span>}
        {deletions > 0 && <span className="text-[#F87171]">-{deletions}</span>}
    </span>
)
