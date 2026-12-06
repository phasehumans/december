import { X, ChevronLeft } from 'lucide-react'
import React from 'react'

import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

export type WorkspaceTabId = 'changes' | 'desktop' | 'shell' | 'pull_requests' | 'file'

export interface WorkspaceTabDef {
    id: WorkspaceTabId
    label: string
}

export const BASE_TAB_DEFS: WorkspaceTabDef[] = [
    { id: 'changes', label: 'Changes' },
    { id: 'desktop', label: 'Computer' },
    { id: 'shell', label: 'Terminal' },
]

interface WorkspaceHeaderViewTabsProps {
    openTabs: WorkspaceTabId[]
    activeTab: WorkspaceTabId
    setActiveTab: (tab: WorkspaceTabId) => void
    /** closes the file tab of /open, the only tab that closes */
    onCloseFile: () => void
    onBack?: () => void
    availablePrs?: WorkspaceTabDef[]
    /** the file tab of /open */
    fileTab?: WorkspaceTabDef
    /** a quiet count after a tab's label (Changes "2"); none when empty */
    counts?: Partial<Record<WorkspaceTabId, string>>
}

/** what each tab shows, in its tooltip */
const TAB_HINTS: Partial<Record<WorkspaceTabId, string>> = {
    changes: 'Files the agent changed',
    desktop: "The agent's browser and the app preview",
    shell: 'A shell in the sandbox',
    pull_requests: "This session's pull request",
}

const ViewTabItem: React.FC<{
    def: WorkspaceTabDef
    count?: string
    isActive: boolean
    canClose: boolean
    onSelect: () => void
    onClose: () => void
}> = ({ def, count, isActive, canClose, onSelect, onClose }) => {
    const [isCloseHovered, setIsCloseHovered] = React.useState(false)
    return (
        <Tooltip
            content={TAB_HINTS[def.id] ?? def.label}
            position="bottom"
            align="start"
            usePortal
            disabled={isCloseHovered}
        >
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
                {canClose && (
                    <Tooltip
                        content={`Close ${def.label.toLowerCase()}`}
                        position="bottom"
                        usePortal
                    >
                        <button
                            type="button"
                            onMouseEnter={() => setIsCloseHovered(true)}
                            onMouseLeave={() => setIsCloseHovered(false)}
                            onClick={(e) => {
                                e.stopPropagation()
                                onClose()
                            }}
                            className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-[#91908F] hover:text-white cursor-pointer p-0.5 rounded hover:bg-white/10 ml-0.5 shrink-0"
                        >
                            <X className="w-3 h-3" />
                        </button>
                    </Tooltip>
                )}
            </div>
        </Tooltip>
    )
}

export const WorkspaceHeaderViewTabs: React.FC<WorkspaceHeaderViewTabsProps> = ({
    openTabs,
    activeTab,
    setActiveTab,
    onCloseFile,
    onBack,
    availablePrs = [],
    fileTab,
    counts,
}) => {
    const allDefs = React.useMemo(
        () => [...BASE_TAB_DEFS, ...availablePrs, ...(fileTab ? [fileTab] : [])],
        [availablePrs, fileTab]
    )

    return (
        <div className="flex items-center gap-1.5 relative">
            <button
                onClick={onBack}
                className="md:hidden p-1.5 text-[#91908F] hover:text-white mr-1 rounded-md hover:bg-white/5 transition-colors"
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
                            isActive={activeTab === tabId}
                            canClose={tabId === 'file'}
                            onSelect={() => setActiveTab(tabId)}
                            onClose={onCloseFile}
                        />
                    )
                })}
            </div>
        </div>
    )
}
