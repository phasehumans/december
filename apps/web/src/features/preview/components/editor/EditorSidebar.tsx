import React from 'react'

import { Explorer, type ExplorerProps } from './Explorer'
import { FilesToggle } from './FilesToggle'

import { clampExplorerWidth, EXPLORER_DEFAULT_WIDTH } from '@/features/preview/lib/editorTabs'
import { toCssPx } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

/**
 * The left side of the Editor (I1): the Explorer under a plain "Files" heading (the Search
 * view was removed, 2026-12-14), with the icon that hides it. Its right edge drags to set the width (140-360 px).
 */
export const EditorSidebar: React.FC<{
    width: number
    /** while dragging; `done` once the drag ends, so the width is kept */
    onWidthChange: (width: number, done: boolean) => void
    onHide: () => void
    explorer: Omit<ExplorerProps, 'variant' | 'heading'>
}> = ({ width, onWidthChange, onHide, explorer }) => {
    const [isDragging, setIsDragging] = React.useState(false)

    const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        event.preventDefault()
        const startX = event.clientX
        const startWidth = width
        setIsDragging(true)
        let last = startWidth
        const onMove = (move: PointerEvent) => {
            last = clampExplorerWidth(startWidth + toCssPx(move.clientX - startX))
            onWidthChange(last, false)
        }
        const onUp = () => {
            setIsDragging(false)
            onWidthChange(last, true)
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
    }

    return (
        <aside
            aria-label="Explorer"
            data-testid="editor-sidebar"
            style={{ width }}
            className="relative shrink-0 flex flex-col border-r border-[#1F1F1F] min-h-0"
        >
            <Explorer
                {...explorer}
                variant="desktop"
                heading={
                    <>
                        <span className="flex-1 min-w-0 px-1 text-[12px] font-medium text-[#8E8D8C] select-none">
                            Files
                        </span>
                        <FilesToggle shown onToggle={onHide} />
                    </>
                }
            />
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the sidebar"
                aria-valuenow={width}
                onPointerDown={startDrag}
                onDoubleClick={() => onWidthChange(EXPLORER_DEFAULT_WIDTH, true)}
                className="group/handle absolute top-0 bottom-0 -right-[3px] w-[6px] z-10 cursor-col-resize"
            >
                {/* review R9: the grey line of the chat split, not a blue bar */}
                <div
                    className={cn(
                        'absolute top-3 bottom-3 left-[2px] w-[2px] rounded-full transition-colors duration-100',
                        isDragging ? 'bg-[#8E8D8C]' : 'group-hover/handle:bg-[#5A5A5E]'
                    )}
                />
            </div>
        </aside>
    )
}
