import React from 'react'

import { cn } from '@/shared/lib/utils'

/** U9-B: every editor popover has the session ⋯ menu look */
export const editorPopoverClass =
    'bg-[#1E1E1E] border border-[#2E2D2C] rounded-xl shadow-2xl font-sans'

/** one row of the ⌘P box: a file, a command, a symbol or a line */
export interface QuickOpenRow {
    id: string
    label: string
    /** grey text after the label: a file's folder, a symbol's kind */
    detail?: string
    /** grey text at the right end: a command's keys, a symbol's line */
    keys?: string
    disabled?: boolean
}

/**
 * ⌘P: one box for files (by a few letters of the path), commands (`>`, LY3-A), the
 * symbols of the open file (`@`, LS3-A) and a line (`:`, LY5-A)
 */
export const QuickOpen: React.FC<{
    label: string
    placeholder: string
    query: string
    onQueryChange: (query: string) => void
    rows: QuickOpenRow[]
    pickedIndex: number
    onPickedIndexChange: (index: number | ((index: number) => number)) => void
    emptyText: string
    onPick: (row: QuickOpenRow) => void
    onClose: () => void
}> = ({
    label,
    placeholder,
    query,
    onQueryChange,
    rows,
    pickedIndex,
    onPickedIndexChange,
    emptyText,
    onPick,
    onClose,
}) => {
    const listRef = React.useRef<HTMLDivElement | null>(null)

    // the picked row stays in sight while the arrows move
    React.useEffect(() => {
        const row = listRef.current?.children[pickedIndex] as HTMLElement | undefined
        row?.scrollIntoView?.({ block: 'nearest' })
    }, [pickedIndex])

    return (
        <>
            <div className="absolute inset-0 z-30" onMouseDown={onClose} aria-hidden="true" />
            <div
                role="dialog"
                aria-label={label}
                className={cn(
                    editorPopoverClass,
                    'absolute left-1/2 top-11 z-40 -translate-x-1/2 w-[440px] max-w-[calc(100%-24px)] p-1 flex flex-col animate-popover-in'
                )}
            >
                <input
                    autoFocus
                    value={query}
                    placeholder={placeholder}
                    aria-label={label}
                    onChange={(event) => {
                        onQueryChange(event.target.value)
                        onPickedIndexChange(0)
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                            event.preventDefault()
                            onClose()
                        } else if (event.key === 'ArrowDown') {
                            event.preventDefault()
                            onPickedIndexChange((i) => Math.min(i + 1, rows.length - 1))
                        } else if (event.key === 'ArrowUp') {
                            event.preventDefault()
                            onPickedIndexChange((i) => Math.max(i - 1, 0))
                        } else if (event.key === 'Enter') {
                            event.preventDefault()
                            const pick = rows[pickedIndex]
                            if (pick && !pick.disabled) onPick(pick)
                        }
                    }}
                    className="w-full bg-transparent px-3 py-2 text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none border-b border-[#2E2D2C] mb-1"
                />
                <div
                    ref={listRef}
                    className="max-h-[300px] overflow-y-auto chat-scrollbar flex flex-col"
                >
                    {rows.length === 0 ? (
                        <div className="px-3 py-2 text-[12.5px] text-[#8F8E8D]">{emptyText}</div>
                    ) : (
                        rows.map((row, index) => (
                            <button
                                key={row.id}
                                type="button"
                                disabled={row.disabled}
                                onMouseEnter={() => onPickedIndexChange(index)}
                                onClick={() => onPick(row)}
                                className={cn(
                                    'flex items-baseline gap-2.5 pl-2.5 pr-3 py-[5px] rounded-md text-left text-[13px] text-[#EDEDEF] outline-none cursor-pointer min-w-0 disabled:text-[#6B6A69] disabled:cursor-default',
                                    pickedIndex === index && 'bg-[#2A2A2A] text-white'
                                )}
                            >
                                <span className="shrink-0">{row.label}</span>
                                <span className="flex-1 min-w-0 truncate text-[#8F8E8D]">
                                    {row.detail ?? ''}
                                </span>
                                {row.keys && (
                                    <span className="shrink-0 font-mono text-[11px] text-[#7B7A79]">
                                        {row.keys}
                                    </span>
                                )}
                            </button>
                        ))
                    )}
                </div>
            </div>
        </>
    )
}
