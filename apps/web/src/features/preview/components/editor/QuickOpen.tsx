import React from 'react'

import { cn } from '@/shared/lib/utils'

/** ⌘P: go to a file of the workspace by a few letters of its path */
export const QuickOpen: React.FC<{
    query: string
    onQueryChange: (query: string) => void
    results: string[]
    pickedIndex: number
    onPickedIndexChange: (index: number | ((index: number) => number)) => void
    emptyText: string
    onOpen: (path: string) => void
    onClose: () => void
}> = ({
    query,
    onQueryChange,
    results,
    pickedIndex,
    onPickedIndexChange,
    emptyText,
    onOpen,
    onClose,
}) => (
    <>
        <div className="absolute inset-0 z-30" onMouseDown={onClose} aria-hidden="true" />
        <div
            role="dialog"
            aria-label="Go to file"
            className="absolute left-1/2 top-11 z-40 -translate-x-1/2 w-[440px] max-w-[calc(100%-24px)] bg-[#1E1E1E] border border-[#2A2928] rounded-2xl p-1 shadow-lg shadow-black/40 flex flex-col animate-in fade-in zoom-in-95 duration-150"
        >
            <input
                autoFocus
                value={query}
                placeholder="Go to file"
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
                        onPickedIndexChange((i) => Math.min(i + 1, results.length - 1))
                    } else if (event.key === 'ArrowUp') {
                        event.preventDefault()
                        onPickedIndexChange((i) => Math.max(i - 1, 0))
                    } else if (event.key === 'Enter') {
                        event.preventDefault()
                        const pick = results[pickedIndex]
                        if (pick) onOpen(pick)
                    }
                }}
                className="w-full bg-transparent px-3 py-2 text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none border-b border-[#2A2928] mb-1"
            />
            <div className="max-h-[300px] overflow-y-auto flex flex-col">
                {results.length === 0 ? (
                    <div className="px-3 py-2 text-[12.5px] text-[#8F8E8D]">{emptyText}</div>
                ) : (
                    results.map((path, index) => {
                        const cut = path.lastIndexOf('/')
                        return (
                            <button
                                key={path}
                                type="button"
                                onMouseEnter={() => onPickedIndexChange(index)}
                                onClick={() => onOpen(path)}
                                className={cn(
                                    'flex items-baseline gap-2.5 px-3 py-1.5 rounded-xl text-left text-[12.5px] text-[#EDEDEF] outline-none cursor-pointer min-w-0',
                                    pickedIndex === index && 'bg-[#252525]'
                                )}
                            >
                                <span className="shrink-0">{path.slice(cut + 1)}</span>
                                <span className="truncate text-[#8F8E8D]">
                                    {cut > 0 ? path.slice(0, cut) : ''}
                                </span>
                            </button>
                        )
                    })
                )}
            </div>
        </div>
    </>
)
