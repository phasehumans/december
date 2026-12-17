import React from 'react'

import { ArtifactsWorkspace, type ArtifactRequest } from './ArtifactsWorkspace'
import { ChangesWorkspace } from './ChangesWorkspace'
import { ComputerStreamProvider } from './computer/ComputerStream'
import { ComputerMiniWindow } from './ComputerMiniWindow'
import { DesktopWorkspace } from './DesktopWorkspace'
import { LazyEditorWorkspace } from './LazyEditorWorkspace'
import { PullRequestsWorkspace } from './PullRequestsWorkspace'
import { TerminalWorkspace } from './TerminalWorkspace'
import { WorkspaceHeaderViewTabs } from './WorkspaceHeaderViewTabs'

import type { ChangesFocus } from './ChangesWorkspace'
import type { EditorRequest } from './EditorWorkspace'
import type { WorkspaceTabId } from './WorkspaceHeaderViewTabs'
import type { GeneratedProjectFile, PreviewSessionStatus } from '@/features/preview/types'
import type { BackendProjectVersionSummary } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { useArtifactsCount } from '@/features/preview/hooks/useSessionArtifacts'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    clearWorkspaceTabRequest,
    onWorkspaceTabRequest,
    peekWorkspaceArtifact,
    peekWorkspaceChangesLine,
    peekWorkspaceChangesPath,
    peekWorkspaceFileLine,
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
    /** adds "path:7-8" to the session's prompt box (the Editor's "Add to chat") */
    onAddToChat?: (text: string) => void
    /** sends text to the session's chat as a message (the PR tab's "Fix with December") */
    onSendToChat?: (text: string) => Promise<boolean>
    /** the chat column is closed: the panel keeps a gap on its left too */
    isChatCollapsed?: boolean
}

// the tab each session was on. closing the panel unmounts it, so the tab is kept here and
// the panel opens on it again
const lastTabs = new Map<string, WorkspaceTabId>()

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
    onAddToChat,
    onSendToChat,
    isChatCollapsed = false,
}) => {
    const sessionId = projectId || previewSession?.previewId || undefined
    const [activeTab, setActiveTab] = React.useState<WorkspaceTabId>(
        () => (sessionId && lastTabs.get(sessionId)) || 'changes'
    )
    React.useEffect(() => {
        if (sessionId) lastTabs.set(sessionId, activeTab)
    }, [sessionId, activeTab])
    const initialMountRef = React.useRef(true)
    const prevFilePathRef = React.useRef<string | null>(activeGeneratedFilePath || null)
    const pullRequest = useAppStore((state) => state.pullRequest)
    // the file /open or "Open in Editor" asked the Editor tab for
    const [editorRequest, setEditorRequest] = React.useState<EditorRequest | null>(null)
    const editorRequestIdRef = React.useRef(0)
    // the file a chat row asked to see in Changes
    const [changesFocus, setChangesFocus] = React.useState<ChangesFocus | null>(null)
    const focusIdRef = React.useRef(0)
    // once shown, the request is dropped, so a later visit to Changes does not jump back
    const handleFocusApplied = React.useCallback((id: number) => {
        setChangesFocus((prev) => (prev?.id === id ? null : prev))
    }, [])
    // the artifact a "Shared" chat row asked to see
    const [artifactRequest, setArtifactRequest] = React.useState<ArtifactRequest | null>(null)
    const artifactRequestIdRef = React.useRef(0)
    const handleArtifactRequestApplied = React.useCallback((id: number) => {
        setArtifactRequest((prev) => (prev?.id === id ? null : prev))
    }, [])
    // the phone tabs read the same list (WorkspaceScreen passes the session id)
    const artifactCount = useArtifactsCount(sessionId)
    const workspaceCounts = useWorkspaceCounts()
    const tabCounts = React.useMemo(
        () => ({
            ...(workspaceCounts.changes > 0 ? { changes: String(workspaceCounts.changes) } : {}),
            ...(artifactCount > 0 ? { artifacts: String(artifactCount) } : {}),
        }),
        [workspaceCounts.changes, artifactCount]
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

    // a fixed set: Changes, Artifacts, Computer, Editor, Terminal, and the PR when the
    // session has one
    const openTabs = React.useMemo<WorkspaceTabId[]>(
        () => [
            'changes',
            'artifacts',
            'desktop',
            'editor',
            'shell',
            ...(pullRequest ? (['pull_requests'] as const) : []),
        ],
        [pullRequest]
    )
    // a tab that left the set (the PR) gives way to Changes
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

    const machine = useSessionMachine(projectId)
    const resumeMachine = machine.resume
    const handleResume = React.useCallback(() => void resumeMachine(), [resumeMachine])

    // DT2-B: a green dot on Computer while the agent uses the screen; DT3-A: its small window
    // on the other tabs. The tab never changes by itself
    const agentOnScreen = useAgentOnScreen(sessionId, isGenerating)
    const liveTabs = React.useMemo(
        () => (agentOnScreen.onScreen ? { desktop: true } : undefined),
        [agentOnScreen.onScreen]
    )
    const showComputer = React.useCallback(() => setActiveTab('desktop'), [])
    // the id the Computer tab knows its session by
    const computerId = previewSession?.previewId || projectId || sessionId || ''
    // AS1-B: a click on the Computer tab only shows it. A paused computer shows Resume; only
    // Test the app and Open on the computer (computerOpen.ts) wake it
    const pickTab = React.useCallback((tab: WorkspaceTabId) => setActiveTab(tab), [])

    // a pull request row, a chat row or the /diff command asked for a tab. the pull request
    // tab waits until the session's pull request is loaded. on a phone the phone tabs show
    // Changes, Artifacts, the Editor and the Terminal, so they take those requests
    const hasPullRequest = Boolean(pullRequest)
    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (!requested) return
            if (requested === 'pull_requests' && !hasPullRequest) return
            if (requested !== 'pull_requests' && readIsPhone()) return
            // the Chat tab is a phone tab: on a desktop the chat is always beside
            if (requested === 'chat') {
                clearWorkspaceTabRequest()
                return
            }
            if (requested === 'artifacts') {
                const target = peekWorkspaceArtifact()
                artifactRequestIdRef.current += 1
                setArtifactRequest(target ? { ...target, id: artifactRequestIdRef.current } : null)
                clearWorkspaceTabRequest()
                setActiveTab('artifacts')
                return
            }
            if (requested === 'file') {
                const path = peekWorkspaceFilePath()
                if (!path) return
                editorRequestIdRef.current += 1
                setEditorRequest({
                    path,
                    line: peekWorkspaceFileLine() ?? undefined,
                    id: editorRequestIdRef.current,
                })
                clearWorkspaceTabRequest()
                setActiveTab('editor')
                return
            }
            if (requested === 'changes') {
                const path = peekWorkspaceChangesPath()
                focusIdRef.current += 1
                // no path ("Review"): the tab opens where it is, with no old file request
                setChangesFocus(
                    path
                        ? { path, ...(peekWorkspaceChangesLine() ?? {}), id: focusIdRef.current }
                        : null
                )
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
                    setActiveTab={pickTab}
                    onBack={onBack}
                    availablePrs={availablePrs}
                    counts={tabCounts}
                    live={liveTabs}
                />

                {headerActions}
            </div>

            {/* RN2-B: the Computer tab and its small window show one stream, held here */}
            <ComputerStreamProvider sessionId={computerId} machineStatus={machine.status}>
                {agentOnScreen.showWindow && shownTab !== 'desktop' && sessionId && (
                    <ComputerMiniWindow
                        sessionId={sessionId}
                        machineStatus={machine.status}
                        lastStep={agentOnScreen.lastStep}
                        tab={shownTab}
                        onOpen={showComputer}
                    />
                )}

                <div
                    className={
                        shownTab === 'desktop'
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
                        isVisible={shownTab === 'desktop'}
                        machineStatus={machine.status}
                        onResume={handleResume}
                        isResuming={machine.isResuming}
                        onAskAgent={onAskAgent}
                    />
                </div>
            </ComputerStreamProvider>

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
                    isVisible={shownTab === 'shell'}
                    onAddToChat={onAddToChat}
                />
            </div>

            {shownTab === 'artifacts' && (
                <ArtifactsWorkspace
                    sessionId={sessionId}
                    request={artifactRequest}
                    onRequestApplied={handleArtifactRequestApplied}
                    onAskAgent={onAskAgent}
                    isWorking={isGenerating}
                />
            )}

            {shownTab === 'pull_requests' && (
                <PullRequestsWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    branch={sessionBranch}
                    onSendToChat={onSendToChat}
                />
            )}

            {/* kept in the page while other tabs show, so unsaved text stays */}
            <div
                className={
                    shownTab === 'editor' ? 'flex-1 min-h-0 flex flex-col w-full h-full' : 'hidden'
                }
            >
                <LazyEditorWorkspace
                    sessionId={previewSession?.previewId || projectId || undefined}
                    request={editorRequest}
                    isVisible={shownTab === 'editor'}
                    machineStatus={machine.status}
                    onResume={handleResume}
                    isResuming={machine.isResuming}
                    onAddToChat={onAddToChat}
                />
            </div>
        </div>
    )
}

export const OutputScreenMainContent = WorkspaceScreenMainContent
