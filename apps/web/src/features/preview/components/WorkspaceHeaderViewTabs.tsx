import { ChevronLeft } from 'lucide-react'
import React from 'react'

import { ComputerLiveDot } from './ComputerLiveDot'

import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cssRect } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

export type WorkspaceTabId =
    | 'changes'
    | 'editor'
    | 'desktop'
    | 'shell'
    | 'artifacts'
    | 'pull_requests'

export interface WorkspaceTabDef {
    id: WorkspaceTabId
    label: string
}

export const BASE_TAB_DEFS: WorkspaceTabDef[] = [
    { id: 'changes', label: 'Changes' },
    { id: 'artifacts', label: 'Artifacts' },
    { id: 'desktop', label: 'Computer' },
    { id: 'editor', label: 'Editor' },
    { id: 'shell', label: 'Terminal' },
]

interface WorkspaceHeaderViewTabsProps {
    openTabs: WorkspaceTabId[]
    activeTab: WorkspaceTabId
    setActiveTab: (tab: WorkspaceTabId) => void
    onBack?: () => void
    availablePrs?: WorkspaceTabDef[]
    /** a quiet count after a tab's label (Changes "2"); none when empty */
    counts?: Partial<Record<WorkspaceTabId, string>>
    /** DT2-B: a green dot after a tab's label (Computer while the agent uses the screen) */
    live?: Partial<Record<WorkspaceTabId, boolean>>
    /** WK7-B: the count of a tab with new things stays light until the tab is opened */
    unseen?: Partial<Record<WorkspaceTabId, boolean>>
}

/** how long a count that changed stays white (MO9) */
const COUNT_FLASH_MS = 900
const COUNT_ROLL_MS = 200

/** MO9: a count that changes rolls up, and is white for a moment */
const TabCount: React.FC<{
    tabId: WorkspaceTabId
    value: string
    isActive: boolean
    /** WK7-B: new since the tab was last open */
    isUnseen: boolean
}> = ({ tabId, value, isActive, isUnseen }) => {
    const shownRef = React.useRef(value)
    const [leaving, setLeaving] = React.useState<string | null>(null)
    const [isFlashing, setIsFlashing] = React.useState(false)

    // before the paint, so the new number is never shown still for a frame
    React.useLayoutEffect(() => {
        if (shownRef.current === value) return
        setLeaving(shownRef.current)
        shownRef.current = value
        setIsFlashing(true)
        const rollTimer = window.setTimeout(() => setLeaving(null), COUNT_ROLL_MS)
        const flashTimer = window.setTimeout(() => setIsFlashing(false), COUNT_FLASH_MS)
        return () => {
            window.clearTimeout(rollTimer)
            window.clearTimeout(flashTimer)
        }
    }, [value])

    return (
        <span
            data-testid={`tab-count-${tabId}`}
            data-unseen={isUnseen ? 'true' : undefined}
            className={cn(
                'pointer-events-none relative inline-flex shrink-0 overflow-hidden font-mono text-[11px] font-medium transition-colors duration-200',
                isFlashing
                    ? 'text-white'
                    : isUnseen
                      ? 'text-[#EDEDEF]'
                      : isActive
                        ? 'text-[#B9B8B6]'
                        : 'text-[#8E8D8C]'
            )}
        >
            {leaving !== null && (
                <span aria-hidden className="absolute inset-0 animate-count-out">
                    {leaving}
                </span>
            )}
            <span key={value} className={leaving !== null ? 'animate-count-in' : undefined}>
                {value}
            </span>
        </span>
    )
}

/** what each tab shows, in its tooltip */
const TAB_HINTS: Partial<Record<WorkspaceTabId, string>> = {
    changes: 'Files the agent changed',
    editor: 'Open and change files',
    desktop: "The session's computer, shared with the agent",
    shell: 'A shell in the computer',
    artifacts: 'Plans, screenshots and files the agent shared',
    pull_requests: "This session's pull requests",
}

const ViewTabItem: React.FC<{
    def: WorkspaceTabDef
    count?: string
    live?: boolean
    unseen?: boolean
    /** WK8-B: the tab's key, shown in its tooltip */
    shortcut?: string
    isActive: boolean
    /** MO8: the sliding mark is in place, so the tab itself has no grey */
    hasMark: boolean
    onSelect: () => void
    tabRef: (element: HTMLDivElement | null) => void
}> = ({ def, count, live, unseen, shortcut, isActive, hasMark, onSelect, tabRef }) => (
    <Tooltip
        content={TAB_HINTS[def.id] ?? def.label}
        shortcut={shortcut}
        position="bottom"
        align="start"
        usePortal
        closeOnClick
    >
        <div
            ref={tabRef}
            role="tab"
            aria-selected={isActive}
            onClick={onSelect}
            className={cn(
                'group flex items-center gap-1.5 px-2.5 py-1 rounded-md font-sans text-[13px] font-medium transition-colors outline-none select-none relative cursor-pointer border-none',
                isActive
                    ? cn('text-white shadow-none', hasMark ? 'bg-transparent' : 'bg-[#262626]')
                    : 'bg-transparent text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04] active:bg-white/[0.04]'
            )}
        >
            <span className="pointer-events-none truncate">{def.label}</span>
            {count && (
                <TabCount
                    tabId={def.id}
                    value={count}
                    isActive={isActive}
                    isUnseen={Boolean(unseen) && !isActive}
                />
            )}
            {live && <ComputerLiveDot />}
        </div>
    </Tooltip>
)

export const WorkspaceHeaderViewTabs: React.FC<WorkspaceHeaderViewTabsProps> = ({
    openTabs,
    activeTab,
    setActiveTab,
    onBack,
    availablePrs = [],
    counts,
    live,
    unseen,
}) => {
    const allDefs = React.useMemo(() => [...BASE_TAB_DEFS, ...availablePrs], [availablePrs])

    // MO8: one grey mark that slides to the open tab in 180 ms. it is measured from the
    // tab itself, so a count that grows moves it too; until the first measure the open
    // tab carries the grey
    const rowRef = React.useRef<HTMLDivElement | null>(null)
    const tabRefs = React.useRef<Partial<Record<WorkspaceTabId, HTMLDivElement | null>>>({})
    const [mark, setMark] = React.useState<{ left: number; width: number } | null>(null)
    const [canSlide, setCanSlide] = React.useState(false)
    const placeMark = React.useCallback(() => {
        const row = rowRef.current
        const tab = tabRefs.current[activeTab]
        const rowRect = row ? cssRect(row) : null
        const tabRect = tab ? cssRect(tab) : null
        if (!rowRect || !tabRect || tabRect.width <= 0) {
            setMark(null)
            return
        }
        const next = { left: tabRect.left - rowRect.left, width: tabRect.width }
        setMark((prev) =>
            prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5
                ? prev
                : next
        )
    }, [activeTab])
    React.useLayoutEffect(() => {
        placeMark()
    }, [placeMark, openTabs, counts, live])
    React.useEffect(() => {
        const row = rowRef.current
        if (!row || typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(placeMark)
        observer.observe(row)
        return () => observer.disconnect()
    }, [placeMark])
    // a tab opened with its key or from the chat can be past the edge of a narrow panel
    React.useEffect(() => {
        tabRefs.current[activeTab]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }, [activeTab])
    // the first place is not a slide
    const hasMark = mark !== null
    React.useEffect(() => {
        if (!hasMark) {
            setCanSlide(false)
            return undefined
        }
        const frame = window.requestAnimationFrame(() => setCanSlide(true))
        return () => window.cancelAnimationFrame(frame)
    }, [hasMark])

    return (
        // in a narrow panel the tab list scrolls sideways (no scrollbar), so the buttons after
        // it keep their width
        <div className="flex items-center gap-1.5 relative min-w-0 overflow-x-auto no-scrollbar [scrollbar-width:none]">
            <button
                onClick={onBack}
                aria-label="Back"
                className={cn(
                    iconButtonClass,
                    'md:hidden w-7 h-7 text-[#91908F] hover:text-white mr-1'
                )}
            >
                <ChevronLeft size={18} />
            </button>

            <div ref={rowRef} className="hidden md:flex items-center gap-1 relative shrink-0">
                {mark && (
                    <span
                        aria-hidden
                        data-testid="tab-mark"
                        className={cn(
                            'pointer-events-none absolute inset-y-0 rounded-md bg-[#262626]',
                            canSlide &&
                                'transition-[left,width] duration-[180ms] ease-out motion-reduce:transition-none'
                        )}
                        style={{ left: mark.left, width: mark.width }}
                    />
                )}
                {openTabs.map((tabId, index) => {
                    const def = allDefs.find((t) => t.id === tabId)
                    if (!def) return null
                    return (
                        <ViewTabItem
                            key={tabId}
                            def={def}
                            count={counts?.[tabId]}
                            live={live?.[tabId]}
                            unseen={unseen?.[tabId]}
                            shortcut={`Alt ${index + 1}`}
                            isActive={activeTab === tabId}
                            hasMark={hasMark}
                            onSelect={() => setActiveTab(tabId)}
                            tabRef={(element) => {
                                tabRefs.current[tabId] = element
                            }}
                        />
                    )
                })}
            </div>
        </div>
    )
}
