import { Check, MoreHorizontal } from 'lucide-react'
import React from 'react'

import { COPY_PATH_ROW } from './EditorMenu'
import { FilesToggle } from './FilesToggle'

import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { nameOf } from '@/features/preview/lib/editorFiles'
import { menuIconClass } from '@/features/sessions/components/SessionMenu'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'

/** P-B: the rows of ⋯ in a sheet. A row closes it first; Copy path stays and says so */
const FileSheetRows: React.FC<{ rows: MenuRowSpec[] }> = ({ rows }) => {
    const { closeThen } = useBottomSheet()
    const [isCopied, setIsCopied] = React.useState(false)
    return (
        <>
            {rows.map((row) => {
                const isCopyRow = row.id === COPY_PATH_ROW
                return (
                    <SheetRow
                        key={row.id}
                        icon={row.icon}
                        label={isCopyRow && isCopied ? 'Path copied' : row.label}
                        disabled={row.disabled}
                        trailing={
                            row.checked ? (
                                <Check className={menuIconClass} />
                            ) : row.note ? (
                                <span className="text-[12.5px] font-normal text-[#6F6E6D]">
                                    {row.note}
                                </span>
                            ) : undefined
                        }
                        onClick={() => {
                            if (!isCopyRow) {
                                closeThen(() => row.onClick())
                                return
                            }
                            // the action answers false when the browser refused the copy
                            void Promise.resolve(row.onClick() as unknown).then((ok) =>
                                setIsCopied(ok !== false)
                            )
                        }}
                    />
                )
            })}
        </>
    )
}

/**
 * the phone's bar over its one file: the file list icon, the path (a tap opens Go to file),
 * the unsaved dot and ⋯, whose rows are a sheet (P-B)
 */
export const PhoneBar: React.FC<{
    filesShown: boolean
    onToggleFiles: () => void
    activePath: string | null
    isDirty: boolean
    isSaving: boolean
    onQuickOpen: () => void
    /** Preview (FL2), Text / Picture (FL1) */
    actions?: React.ReactNode
    /** the rows of ⋯ for the open file */
    menuRows: MenuRowSpec[]
}> = ({
    filesShown,
    onToggleFiles,
    activePath,
    isDirty,
    isSaving,
    onQuickOpen,
    actions,
    menuRows,
}) => {
    const [isMenuOpen, setIsMenuOpen] = React.useState(false)
    const slash = activePath ? activePath.lastIndexOf('/') : -1
    const folder = activePath && slash >= 0 ? activePath.slice(0, slash + 1) : ''
    const name = activePath ? activePath.slice(slash + 1) : ''
    return (
        <div className="h-9 shrink-0 flex items-center gap-1.5 pl-1 pr-2.5 border-b border-[#242323]">
            <FilesToggle isPhone shown={filesShown} onToggle={onToggleFiles} />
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
            {actions}
            {activePath && (
                <>
                    <button
                        type="button"
                        aria-label={`More for ${nameOf(activePath)}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={() => setIsMenuOpen(true)}
                        className="shrink-0 w-8 h-8 -mr-1.5 flex items-center justify-center rounded-md text-[#8E8D8C] active:bg-white/[0.06] outline-none cursor-pointer"
                    >
                        <MoreHorizontal className="w-4 h-4" />
                    </button>
                    <BottomSheet
                        isOpen={isMenuOpen}
                        onClose={() => setIsMenuOpen(false)}
                        ariaLabel={nameOf(activePath)}
                    >
                        <FileSheetRows rows={menuRows} />
                    </BottomSheet>
                </>
            )}
        </div>
    )
}
