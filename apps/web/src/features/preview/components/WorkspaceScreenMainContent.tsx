import React from 'react'

import { ChangesWorkspace } from './ChangesWorkspace'
import { DesktopWorkspace } from './DesktopWorkspace'
import { FileWorkspace } from './FileWorkspace'
import { PullRequestsWorkspace } from './PullRequestsWorkspace'
import { TerminalWorkspace } from './TerminalWorkspace'
import { WorkspaceHeaderViewTabs } from './WorkspaceHeaderViewTabs'

import type { ChangesFocus } from './ChangesWorkspace'
import type { WorkspaceTabId } from './WorkspaceHeaderViewTabs'
import type { GeneratedProjectFile, PreviewSessionStatus } from '@/features/preview/types'
import type { BackendProjectVersionSummary } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    clearWorkspaceTabRequest,
    onWorkspaceTabRequest,
    peekWorkspaceChangesPath,
    peekWorkspaceFilePath,
    peekWorkspaceTabRequest,
} from '@/features/preview/lib/workspaceTabRequest'
import { readIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

interface WorkspaceScreenMainContentProps {
    /** the right end of the workspace header: PR and archive marks, the panel toggle */
    headerActions?: React.ReactNode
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
    /** puts text in the session's prompt box (the Computer's "Ask the agent to fix") */
    onAskAgent?: (text: string) => void
    /** the chat column is closed: the panel keeps a gap on its left too */
    isChatCollapsed?: boolean
}

export const WorkspaceScreenMainContent: React.FC<WorkspaceScreenMainContentProps> = ({
    headerActions,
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
    onAskAgent,
    isChatCollapsed = false,
}) => {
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
            ...(workspaceCounts.changes > 0 ? { changes: String(workspaceCounts.changes) } : {}),
        }),
        [workspaceCounts.changes]
    )
    const fileTab = React.useMemo(
        () =>
            openFilePath
                ? {
                      id: 'file' as const,
                      label: openFilePath.split('/').pop() || openFilePath,
                  }
                : undefined,
        [openFilePath]
    )

    const availablePrs = React.useMemo(() => {
        if (!pullRequest) return []
        return [
            {
                id: 'pull_requests' as const,
                label: pullRequest.prNumber ? `PR #${pullRequest.prNumber}` : 'PR',
            },
        ]
    }, [pullRequest])

    // a fixed set: Changes, Computer, Terminal, the PR when the session has one, and the
    // file /open shows
    const openTabs = React.useMemo<WorkspaceTabId[]>(
        () => [
            'changes',
            'desktop',
            'shell',
            ...(pullRequest ? (['pull_requests'] as const) : []),
            ...(openFilePath ? (['file'] as const) : []),
        ],
        [pullRequest, openFilePath]
    )
    // a tab that left the set (the PR, a closed file) gives way to Changes
    const shownTab: WorkspaceTabId = openTabs.includes(activeTab) ? activeTab : 'changes'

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

    // only the file tab closes
    const handleCloseFile = () => {
        setOpenFilePath(null)
        if (activeTab === 'file') setActiveTab('changes')
    }

    const machine = useSessionMachine(projectId)
    const resumeMachine = machine.resume
    const handleResume = React.useCallback(() => void resumeMachine(), [resumeMachine])

    // a pull request row, a chat row or the /diff command asked for a tab. the pull request
    // tab waits until the session's pull request is loaded. on a phone the phone tabs show
    // Changes, so they take those requests
    const hasPullRequest = Boolean(pullRequest)
    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (!requested) return
            if (requested === 'pull_requests' && !hasPullRequest) return
            if (requested === 'changes' && readIsPhone()) return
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
            setActiveTab(requested)
        }
        applyRequest()
        return onWorkspaceTabRequest(applyRequest)
    }, [hasPullRequest])

    return (
        // P1-B: the workspace is a rounded panel on the page, apart from the chat
        <div
            data-testid="workspace-panel"
            className={cn(
                'flex-1 flex flex-col min-w-0 min-h-0 mt-1.5 mr-2 mb-2 rounded-xl border border-[#232323] bg-[var(--ws-bg,#191919)] relative overflow-hidden',
                isChatCollapsed && 'ml-2'
            )}
        >
            <div className="h-8 flex items-center justify-between gap-3 pl-1.5 pr-1 shrink-0 z-[40]">
                <WorkspaceHeaderViewTabs
                    openTabs={openTabs}
                    activeTab={shownTab}
                    setActiveTab={setActiveTab}
                    onCloseFile={handleCloseFile}
                    onBack={onBack}
                    availablePrs={availablePrs}
                    fileTab={fileTab}
                    counts={tabCounts}
                />

                {headerActions}
            </div>

            <div
                className={
                    shownTab === 'desktop' ? 'flex-1 min-h-0 flex flex-col w-full h-full' : 'hidden'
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
                    isVisible={shownTab === 'desktop'}
                    machineStatus={machine.status}
                    onResume={handleResume}
                    isResuming={machine.isResuming}
                    onAskAgent={onAskAgent}
                />
            </div>

            {shownTab === 'changes' && (
                <ChangesWorkspace focus={changesFocus} onFocusApplied={handleFocusApplied} />
            )}

            <div
                className={
                    shownTab === 'shell' ? 'flex-1 min-h-0 flex flex-col w-full h-full' : 'hidden'
                }
            >
                <TerminalWorkspace
                    previewSessionId={previewSession?.previewId || projectId}
                    generatedFiles={generatedFiles}
                    machineStatus={machine.status}
                    onResume={handleResume}
                    isResuming={machine.isResuming}
                />
            </div>

            {shownTab === 'pull_requests' && (
                <PullRequestsWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    branch={sessionBranch}
                />
            )}

            {shownTab === 'file' && openFilePath && (
                <FileWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    path={openFilePath}
                />
            )}
        </div>
    )
}

export const OutputScreenMainContent = WorkspaceScreenMainContent
