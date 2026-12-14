import { ChevronLeft } from 'lucide-react'
import React from 'react'

import { ComputerLiveDot } from './ComputerLiveDot'

import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Tooltip } from '@/shared/components/ui/Tooltip'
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
}

/** what each tab shows, in its tooltip */
const TAB_HINTS: Partial<Record<WorkspaceTabId, string>> = {
    changes: 'Files the agent changed',
    editor: 'Open and change files',
    desktop: "The session's computer, shared with the agent",
    shell: 'A shell in the computer',
    artifacts: 'Plans, screenshots and files the agent shared',
    pull_requests: "This session's pull request",
}

const ViewTabItem: React.FC<{
    def: WorkspaceTabDef
    count?: string
    live?: boolean
    isActive: boolean
    onSelect: () => void
}> = ({ def, count, live, isActive, onSelect }) => (
    <Tooltip content={TAB_HINTS[def.id] ?? def.label} position="bottom" align="start" usePortal>
        <div
            role="tab"
            aria-selected={isActive}
            onClick={onSelect}
            className={cn(
                'group flex items-center gap-1.5 px-2.5 py-1 rounded-md font-sans text-[13px] font-medium transition-colors outline-none select-none relative cursor-pointer border-none',
                isActive
                    ? 'bg-[#262626] text-white shadow-none'
                    : 'bg-transparent text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04]'
            )}
        >
            <span className="pointer-events-none truncate">{def.label}</span>
            {count && (
                <span
                    data-testid={`tab-count-${def.id}`}
                    className={cn(
                        'pointer-events-none font-mono text-[11px] font-medium shrink-0',
                        isActive ? 'text-[#B9B8B6]' : 'text-[#8E8D8C]'
                    )}
                >
                    {count}
                </span>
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
}) => {
    const allDefs = React.useMemo(() => [...BASE_TAB_DEFS, ...availablePrs], [availablePrs])

    return (
        <div className="flex items-center gap-1.5 relative">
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

            <div className="hidden md:flex items-center gap-1">
                {openTabs.map((tabId) => {
                    const def = allDefs.find((t) => t.id === tabId)
                    if (!def) return null
                    return (
                        <ViewTabItem
                            key={tabId}
                            def={def}
                            count={counts?.[tabId]}
                            live={live?.[tabId]}
                            isActive={activeTab === tabId}
                            onSelect={() => setActiveTab(tabId)}
                        />
                    )
                })}
            </div>
        </div>
    )
}
