import { Code2, GitPullRequest, Plus, TerminalSquare, X } from 'lucide-react'
import React from 'react'

import type {
    AddableMobileTab,
    MobileWorkspaceTab,
    MobileWorkspaceTabEntry,
} from '@/features/preview/hooks/useMobileWorkspaceTabs'

import { ComputerLiveDot } from '@/features/preview/components/ComputerLiveDot'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

const ADD_LABELS: Record<AddableMobileTab, string> = {
    editor: 'Editor',
    shell: 'Terminal',
    pull_requests: 'Pull requests',
}
const ADD_ICONS: Record<AddableMobileTab, React.ReactNode> = {
    editor: <Code2 className="h-4 w-4" />,
    shell: <TerminalSquare className="h-4 w-4" />,
    pull_requests: <GitPullRequest className="h-4 w-4" />,
}

const tabClass = (isActive: boolean) =>
    cn(
        'group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-normal transition-colors outline-none select-none relative cursor-pointer border-none shrink-0 w-auto',
        isActive
            ? 'bg-[#262626] text-white shadow-none font-medium'
            : 'bg-transparent text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04] active:bg-white/[0.04]'
    )

const AddRows: React.FC<{
    addable: AddableMobileTab[]
    onAdd: (id: AddableMobileTab) => void
}> = ({ addable, onAdd }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {addable.map((id) => (
                <SheetRow
                    key={id}
                    icon={ADD_ICONS[id]}
                    label={ADD_LABELS[id]}
                    onClick={() => closeThen(() => onAdd(id))}
                />
            ))}
        </>
    )
}

/**
 * The phone tab bar: Chat, Changes, Artifacts, Computer, the added Editor, Terminal and PR,
 * then "+" while one of them can still be added. The active added tab has a
 * small × that removes it.
 */
export const MobileWorkspaceTabBar: React.FC<{
    tabs: MobileWorkspaceTabEntry[]
    activeTab: MobileWorkspaceTab
    labelOf: (id: MobileWorkspaceTab) => string
    onSelect: (id: MobileWorkspaceTab) => void
    addedTabs: AddableMobileTab[]
    addableTabs: AddableMobileTab[]
    onAdd: (id: AddableMobileTab) => void
    onRemove: (id: AddableMobileTab) => void
    /** DT2-B: a green dot after a tab's label (Computer while the agent uses the screen) */
    live?: Partial<Record<MobileWorkspaceTab, boolean>>
}> = ({ tabs, activeTab, labelOf, onSelect, addedTabs, addableTabs, onAdd, onRemove, live }) => {
    const [isAddOpen, setIsAddOpen] = React.useState(false)
    const rowRef = React.useRef<HTMLDivElement | null>(null)
    // P1-A: "Pull requests" can push the row past a phone's width: the open tab stays in view
    React.useEffect(() => {
        const tab = rowRef.current?.querySelector<HTMLElement>(
            `[data-testid="mobile-tab-${activeTab}"]`
        )
        tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }, [activeTab])
    return (
        <div className="shrink-0 bg-[#141414] px-3 z-30">
            {/* the 6px above and under the tabs are inside the scrolling row: a row that
                scrolls cuts the tap area of its tabs, and the x takes taps 36px tall (A8).
                A25: 1px more on each side with no change of the layout, so a 26px tab takes
                taps 40px tall */}
            <div
                ref={rowRef}
                className="flex items-center gap-1 overflow-x-auto no-scrollbar justify-start py-[7px] -my-px"
            >
                {tabs.map(({ id, count }) => {
                    const isActive = activeTab === id
                    const label = labelOf(id)
                    const removable = isActive && (addedTabs as MobileWorkspaceTab[]).includes(id)
                    return (
                        <div key={id} className={cn(tabClass(isActive), 'p-0 gap-0')}>
                            <button
                                type="button"
                                data-testid={`mobile-tab-${id}`}
                                onClick={() => onSelect(id)}
                                className={cn(
                                    'relative tap-area [--tap:7px] [--tap-l:2px] [--tap-r:2px] inline-flex items-center gap-1.5 py-1 pl-2.5 outline-none cursor-pointer',
                                    removable ? 'pr-1 [--tap-r:0px]' : 'pr-2.5'
                                )}
                            >
                                <span className="truncate">{label}</span>
                                {count && (
                                    <span
                                        data-testid={`mobile-tab-count-${id}`}
                                        className={cn(
                                            'font-mono text-[11px] font-medium shrink-0',
                                            isActive ? 'text-[#B9B8B6]' : 'text-[#8E8D8C]'
                                        )}
                                    >
                                        {count}
                                    </span>
                                )}
                                {live?.[id] && <ComputerLiveDot />}
                            </button>
                            {removable && (
                                <button
                                    type="button"
                                    aria-label={`Remove ${label}`}
                                    onClick={() => onRemove(id as AddableMobileTab)}
                                    className={cn(
                                        iconButtonClass,
                                        'relative tap-area mr-1 h-5 w-5 text-[#8E8D8C] hover:text-white outline-none'
                                    )}
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            )}
                        </div>
                    )
                })}
                {addableTabs.length > 0 && (
                    <button
                        type="button"
                        aria-label="Add a tab"
                        aria-haspopup="dialog"
                        onClick={() => setIsAddOpen(true)}
                        className={cn(
                            iconButtonClass,
                            // A25: 24px to look at, 40px to tap; the last tab is 4px away
                            'relative tap-area [--tap-l:2px] [--tap-r:14px] h-6 w-6 shrink-0 text-[#91908F] hover:text-[#EDEDED] outline-none'
                        )}
                    >
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                )}
            </div>
            <BottomSheet
                isOpen={isAddOpen}
                onClose={() => setIsAddOpen(false)}
                ariaLabel="Add a tab"
            >
                <AddRows addable={addableTabs} onAdd={onAdd} />
            </BottomSheet>
        </div>
    )
}
