import { Maximize2, Minimize2 } from 'lucide-react'
import React from 'react'

import { ChangesWorkspace } from './ChangesWorkspace'
import { DesktopWorkspace } from './DesktopWorkspace'
import { FileWorkspace } from './FileWorkspace'
import { PlanChecklistPanel } from './PlanChecklistPanel'
import { PullRequestsWorkspace } from './PullRequestsWorkspace'
import { TerminalWorkspace } from './TerminalWorkspace'
import { FileTabIcon, WorkspaceHeaderViewTabs } from './WorkspaceHeaderViewTabs'

import type { ChangesFocus } from './ChangesWorkspace'
import type { WorkspaceTabId } from './WorkspaceHeaderViewTabs'
import type { GeneratedProjectFile, PreviewSessionStatus } from '@/features/preview/types'
import type { BackendProjectVersionSummary } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    clearWorkspaceTabRequest,
    onWorkspaceTabRequest,
    peekWorkspaceChangesPath,
    peekWorkspaceFilePath,
    peekWorkspaceTabRequest,
} from '@/features/preview/lib/workspaceTabRequest'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { readIsPhone } from '@/shared/lib/useIsPhone'

interface WorkspaceScreenMainContentProps {
    isChatSidebarCollapsed: boolean
    onToggleSidebar: () => void
    isPreviewCollapsed?: boolean
    onTogglePreview?: () => void
    onOpenInNewTab: () => void
    onBack?: () => void
    generatedFiles?: Record<string, GeneratedProjectFile>
    activeGeneratedFilePath?: string | null
    isGenerating: boolean
    iframeRef: React.RefObject<HTMLIFrameElement>
    onIframeMessage: (event: MessageEvent) => void
    showStructureOnly: boolean
    projectName?: string | null
    projectId?: string | null
    /** the saved branch of the session, for the pull request tab */
    sessionBranch?: string | null
    versions?: BackendProjectVersionSummary[]
    activeVersionId?: string | null
    isVersionLoading?: boolean
    onSelectVersion?: (versionId: string) => void
    previewSession?: PreviewSessionStatus | null
    previewSessionError?: string | null
    projectType?: 'generated' | 'github' | 'zip'
    onRefresh?: () => void
}

export const WorkspaceScreenMainContent: React.FC<WorkspaceScreenMainContentProps> = ({
    isChatSidebarCollapsed,
    onToggleSidebar,
    onBack,
    generatedFiles,
    activeGeneratedFilePath,
    isGenerating,
    iframeRef,
    onIframeMessage,
    showStructureOnly,
    projectId,
    sessionBranch,
    previewSession,
    previewSessionError,
    projectType,
}) => {
    const [openTabs, setOpenTabs] = React.useState<WorkspaceTabId[]>([
        'plan',
        'changes',
        'desktop',
        'shell',
    ])
    const [activeTab, setActiveTab] = React.useState<WorkspaceTabId>('changes')
    const initialMountRef = React.useRef(true)
    const prevFilePathRef = React.useRef<string | null>(activeGeneratedFilePath || null)
    const pullRequest = useAppStore((state) => state.pullRequest)
    // the file that /open shows in the file tab
    const [openFilePath, setOpenFilePath] = React.useState<string | null>(null)
    // the file a chat row asked to see in Changes
    const [changesFocus, setChangesFocus] = React.useState<ChangesFocus | null>(null)
    const focusIdRef = React.useRef(0)
    // once shown, the request is dropped, so a later visit to Changes does not jump back
    const handleFocusApplied = React.useCallback((id: number) => {
        setChangesFocus((prev) => (prev?.id === id ? null : prev))
    }, [])
    const workspaceCounts = useWorkspaceCounts()
    const tabCounts = React.useMemo(
        () => ({
            ...(workspaceCounts.plan ? { plan: workspaceCounts.plan } : {}),
            ...(workspaceCounts.changes > 0 ? { changes: String(workspaceCounts.changes) } : {}),
        }),
        [workspaceCounts.plan, workspaceCounts.changes]
    )
    const fileTab = React.useMemo(
        () =>
            openFilePath
                ? {
                      id: 'file' as const,
                      label: openFilePath.split('/').pop() || openFilePath,
                      icon: <FileTabIcon />,
                  }
                : undefined,
        [openFilePath]
    )

    const availablePrs = React.useMemo(() => {
        if (!pullRequest) return []
        return [
            {
                id: 'pull_requests' as const,
                label: pullRequest.prNumber ? `PR #${pullRequest.prNumber}` : 'Pull requests',
                icon: (
                    <svg
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        className="w-3.5 h-3.5 text-[#8E8D8C]"
                    >
                        <circle cx="5" cy="4" r="1.5" />
                        <circle cx="5" cy="12" r="1.5" />
                        <circle cx="11" cy="6" r="1.5" />
                        <path
                            d="M5 5.5v5M11 7.5v1.5a3 3 0 0 1-3 3H6.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </svg>
                ),
            },
        ]
    }, [pullRequest])

    React.useEffect(() => {
        if (initialMountRef.current) {
            initialMountRef.current = false
            return
        }
        if (activeGeneratedFilePath && activeGeneratedFilePath !== prevFilePathRef.current) {
            prevFilePathRef.current = activeGeneratedFilePath
            setActiveTab('changes')
        }
    }, [activeGeneratedFilePath])

    const handleCloseTab = (tabId: WorkspaceTabId) => {
        if (openTabs.length <= 1) return
        if (tabId === 'file') setOpenFilePath(null)
        const nextTabs = openTabs.filter((id) => id !== tabId)
        setOpenTabs(nextTabs)
        if (activeTab === tabId) {
            const closingIndex = openTabs.indexOf(tabId)
            const fallbackTab = nextTabs[closingIndex] || nextTabs[closingIndex - 1] || nextTabs[0]
            setActiveTab(fallbackTab)
        }
    }

    const handleAddTab = (tabId: WorkspaceTabId) => {
        if (!openTabs.includes(tabId)) {
            setOpenTabs((prev) => [...prev, tabId])
        }
        setActiveTab(tabId)
    }

    // a pull request row, a chat row or the /diff command asked for a tab. the pull request
    // tab waits until the session's pull request is loaded. on a phone the phone tabs show
    // Changes and Plan, so they take those requests
    const hasPullRequest = Boolean(pullRequest)
    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (!requested) return
            if (requested === 'pull_requests' && !hasPullRequest) return
            if ((requested === 'changes' || requested === 'plan') && readIsPhone()) return
            if (requested === 'file') {
                const path = peekWorkspaceFilePath()
                if (!path) return
                setOpenFilePath(path)
            }
            if (requested === 'changes') {
                const path = peekWorkspaceChangesPath()
                focusIdRef.current += 1
                // no path ("Review"): the tab opens where it is, with no old file request
                setChangesFocus(path ? { path, id: focusIdRef.current } : null)
            }
            clearWorkspaceTabRequest()
            setOpenTabs((prev) => (prev.includes(requested) ? prev : [...prev, requested]))
            setActiveTab(requested)
        }
        applyRequest()
        return onWorkspaceTabRequest(applyRequest)
    }, [hasPullRequest])

    return (
        <div className="flex-1 flex flex-col h-full bg-[#141414] relative overflow-hidden min-h-0">
            <div className="h-10 flex items-center justify-between px-3 bg-[#141414] shrink-0 z-[40]">
                <WorkspaceHeaderViewTabs
                    openTabs={openTabs}
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                    onCloseTab={handleCloseTab}
                    onAddTab={handleAddTab}
                    onReorderTabs={setOpenTabs}
                    onBack={onBack}
                    availablePrs={availablePrs}
                    fileTab={fileTab}
                    counts={tabCounts}
                />

                <Tooltip
                    content={isChatSidebarCollapsed ? 'Show chat' : 'Expand workspace (hide chat)'}
                    position="bottom"
                    align="end"
                >
                    <button
                        type="button"
                        onClick={onToggleSidebar}
                        className="p-1.5 text-[#91908F] hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer outline-none"
                    >
                        {isChatSidebarCollapsed ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    </button>
                </Tooltip>
            </div>

            <div
                className={
                    activeTab === 'desktop'
                        ? 'flex-1 min-h-0 flex flex-col w-full h-full'
                        : 'hidden'
                }
            >
                <DesktopWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    isGenerating={isGenerating}
                    iframeRef={iframeRef}
                    previewUrl={previewSession?.previewUrl}
                    previewState={previewSession?.state ?? null}
                    previewError={previewSession?.lastError ?? null}
                    previewSessionError={previewSessionError}
                    projectType={projectType}
                    projectId={projectId}
                />
            </div>

            {activeTab === 'changes' && (
                <ChangesWorkspace focus={changesFocus} onFocusApplied={handleFocusApplied} />
            )}

            <div
                className={
                    activeTab === 'shell' ? 'flex-1 min-h-0 flex flex-col w-full h-full' : 'hidden'
                }
            >
                <TerminalWorkspace
                    previewSessionId={previewSession?.previewId || projectId}
                    generatedFiles={generatedFiles}
                />
            </div>

            {activeTab === 'pull_requests' && (
                <PullRequestsWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    branch={sessionBranch}
                />
            )}

            {activeTab === 'plan' && <PlanChecklistPanel />}

            {activeTab === 'file' && openFilePath && (
                <FileWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    path={openFilePath}
                />
            )}
        </div>
    )
}

export const OutputScreenMainContent = WorkspaceScreenMainContent
