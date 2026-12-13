import React from 'react'

import { Explorer, type ExplorerProps } from './Explorer'
import { SearchView } from './SearchView'

import { clampExplorerWidth, EXPLORER_DEFAULT_WIDTH } from '@/features/preview/lib/editorTabs'
import { toCssPx } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

export type SidebarView = 'explorer' | 'search'

/**
 * The left side of the Editor (I1, I6): the Explorer or the Search view, switched with the
 * Files | Search switch at the top (U3-B). Its right edge drags to set the width (140-360 px).
 */
export const EditorSidebar: React.FC<{
    sessionId?: string
    view: SidebarView
    onViewChange: (view: SidebarView) => void
    width: number
    /** while dragging; `done` once the drag ends, so the width is kept */
    onWidthChange: (width: number, done: boolean) => void
    explorer: Omit<ExplorerProps, 'variant' | 'switcher'>
    searchFocus: { id: number; seed: string } | null
    onOpenMatch: (path: string, line: number) => void
    onReplaced?: (paths: string[]) => void
}> = ({
    sessionId,
    view,
    onViewChange,
    width,
    onWidthChange,
    explorer,
    searchFocus,
    onOpenMatch,
    onReplaced,
}) => {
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

    // U3-B: the Terminal tab's small switch, with words
    const switcher = (
        <div
            role="tablist"
            aria-label="Sidebar"
            data-testid="editor-sidebar-switch"
            className="flex items-center bg-[#1E1E1E] p-0.5 rounded text-[11px] shrink-0"
        >
            {(
                [
                    { id: 'explorer', label: 'Files' },
                    { id: 'search', label: 'Search' },
                ] as const
            ).map(({ id, label }) => (
                <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={view === id}
                    title={id === 'search' ? 'Search ⌘⇧F' : undefined}
                    onClick={() => onViewChange(id)}
                    className={cn(
                        'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none whitespace-nowrap focus-visible:ring-1 focus-visible:ring-white/20',
                        view === id ? 'bg-[#2A2928] text-white' : 'text-[#8E8D8C] hover:text-white'
                    )}
                >
                    {label}
                </button>
            ))}
        </div>
    )

    return (
        <aside
            aria-label={view === 'explorer' ? 'Explorer' : 'Search'}
            data-testid="editor-sidebar"
            style={{ width }}
            className="relative shrink-0 flex flex-col border-r border-[#1F1F1F] min-h-0"
        >
            {view === 'explorer' ? (
                <Explorer {...explorer} variant="desktop" switcher={switcher} />
            ) : (
                <div className="h-9 shrink-0 flex items-center pl-2 pr-1.5">{switcher}</div>
            )}
            {/* kept in the page while the Explorer shows, so the search stays */}
            <div className={cn('flex-1 min-h-0 flex flex-col', view !== 'search' && 'hidden')}>
                <SearchView
                    sessionId={sessionId}
                    isReady={explorer.isReady}
                    focusRequest={searchFocus}
                    onOpenMatch={onOpenMatch}
                    onReplaced={onReplaced}
                />
            </div>
            <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the sidebar"
                aria-valuenow={width}
                onPointerDown={startDrag}
                onDoubleClick={() => onWidthChange(EXPLORER_DEFAULT_WIDTH, true)}
                className={cn(
                    'absolute top-0 bottom-0 -right-[3px] w-[6px] z-10 cursor-col-resize transition-colors',
                    isDragging ? 'bg-[#3A5A8C]/60' : 'hover:bg-[#3A5A8C]/40'
                )}
            />
        </aside>
    )
}
