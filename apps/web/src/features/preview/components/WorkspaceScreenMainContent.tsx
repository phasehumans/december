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
import { isOwnKeysTarget } from '@/features/navigation/hooks/useAppShortcuts'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { useArtifactsCount } from '@/features/preview/hooks/useSessionArtifacts'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import {
    pullRequestListOf,
    useSessionPullRequests,
} from '@/features/preview/hooks/useSessionPullRequests'
import { useUnseenTabCounts } from '@/features/preview/hooks/useUnseenTabCounts'
import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import { recallSessionTab, rememberSessionTab } from '@/features/preview/lib/workspaceLayout'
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
    isGenerating: boolean
    iframeRef: React.RefObject<HTMLIFrameElement>
    onIframeMessage: (event: MessageEvent) => void
    showStructureOnly: boolean
    projectName?: string | null
    projectId?: string | null
    /** the session has a pull request, as far as the page knows before the list is read */
    hasPullRequest?: boolean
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

/** a tab that shows: its content fades in over 120 ms (WK4-B). only opacity moves */
const SHOWN_TAB_CLASS = 'flex-1 min-h-0 flex flex-col w-full h-full animate-tab-in'

export const WorkspaceScreenMainContent: React.FC<WorkspaceScreenMainContentProps> = ({
    headerActions,
    onBack,
    generatedFiles,
    isGenerating,
    iframeRef,
    onIframeMessage,
    showStructureOnly,
    projectId,
    hasPullRequest: isPullRequestKnown = false,
    sessionBranch,
    previewSession,
    previewSessionError,
    projectType,
    onAskAgent,
    onAddToChat,
    onSendToChat,
    isChatCollapsed = false,
    isPreviewCollapsed = false,
}) => {
    const sessionId = projectId || previewSession?.previewId || undefined
    const [activeTab, setActiveTab] = React.useState<WorkspaceTabId>(
        () => (sessionId && recallSessionTab(sessionId)) || 'changes'
    )
    // another session opened in the same screen: it shows its own last tab, and the tab of
    // the session before is not written over it
    const [tabSessionId, setTabSessionId] = React.useState(sessionId)
    if (tabSessionId !== sessionId) {
        setTabSessionId(sessionId)
        if (tabSessionId && sessionId) setActiveTab(recallSessionTab(sessionId) || 'changes')
    }
    React.useEffect(() => {
        if (sessionId) rememberSessionTab(sessionId, activeTab)
    }, [sessionId, activeTab])
    const pullRequest = useAppStore((state) => state.pullRequest)
    // the file "Open in Editor" asked the Editor tab for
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
    // T2-B: "Pull requests" with a count, like Artifacts. the count is the session's pull
    // requests (an older server sends only the newest)
    const prSessionId = previewSession?.previewId || projectId || undefined
    const sessionPullRequests = useSessionPullRequests(prSessionId)
    const pullRequestCount = pullRequestListOf(sessionPullRequests.data, pullRequest).length
    const tabCounts = React.useMemo(
        () => ({
            ...(workspaceCounts.changes > 0 ? { changes: String(workspaceCounts.changes) } : {}),
            ...(artifactCount > 0 ? { artifacts: String(artifactCount) } : {}),
            ...(pullRequestCount > 0 ? { pull_requests: String(pullRequestCount) } : {}),
        }),
        [workspaceCounts.changes, artifactCount, pullRequestCount]
    )
    const availablePrs = React.useMemo(
        () => [{ id: 'pull_requests' as const, label: 'Pull requests' }],
        []
    )

    // a fixed set (T1-A): Changes, Artifacts, Computer, Editor, Terminal; Pull requests goes
    // last once the session has one (P1-A)
    const hasPullRequest = isPullRequestKnown || pullRequestCount > 0
    const openTabs = React.useMemo<WorkspaceTabId[]>(
        () => [
            'changes',
            'artifacts',
            'desktop',
            'editor',
            'shell',
            ...(hasPullRequest ? (['pull_requests'] as const) : []),
        ],
        [hasPullRequest]
    )
    // the list is read and there is none: forget the tab, so a pull request that opens later
    // does not take the user there
    const hasNoPullRequest =
        !hasPullRequest && Boolean(sessionPullRequests.data) && !sessionPullRequests.isFetching
    React.useEffect(() => {
        if (hasNoPullRequest && activeTab === 'pull_requests') setActiveTab('changes')
    }, [hasNoPullRequest, activeTab])
    // a remembered tab that is not in the set gives way to Changes
    const shownTab: WorkspaceTabId = openTabs.includes(activeTab) ? activeTab : 'changes'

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
    const computerId = projectId || previewSession?.previewId || sessionId || ''
    // AS1-B: a click on the Computer tab only shows it. A paused computer shows Resume; only
    // Test the app and Open on the computer (computerOpen.ts) wake it
    const pickTab = React.useCallback((tab: WorkspaceTabId) => setActiveTab(tab), [])

    // WK7-B: the count of Changes or Artifacts stays light when it grew while another tab
    // was open, until its tab is opened
    const unseenTabs = useUnseenTabCounts(
        shownTab,
        { changes: workspaceCounts.changes, artifacts: artifactCount },
        sessionId
    )

    // WK1-B: Alt 1 to 6 open the tabs in their order. the editor and the terminal keep
    // every key while they have the focus
    React.useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat || event.isComposing) return
            if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            if (readIsPhone() || isOwnKeysTarget(event.target)) return
            // a panel that is on its way out takes no keys: the screen opens a new one
            if (isPreviewCollapsed) return
            const digit = /^Digit([1-6])$/.exec(event.code)
            const tab = digit ? openTabs[Number(digit[1]) - 1] : undefined
            if (!tab) return
            event.preventDefault()
            setActiveTab(tab)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [openTabs, isPreviewCollapsed])

    // WK5-B: a list that has scrolled fades out under the tab row. scroll events do not
    // bubble, so the panel catches them on their way down
    const markScrolled = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
        const scroller = event.target
        if (!(scroller instanceof HTMLElement) || !scroller.hasAttribute('data-soft-edge')) return
        scroller.toggleAttribute('data-scrolled', scroller.scrollTop > 2)
    }, [])

    // a pull request row, or a chat row asked for a tab. on a phone the
    // phone tabs show every view (P-A: Pull requests too), so they take all requests
    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (!requested) return
            if (readIsPhone()) return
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
    }, [])

    return (
        // P1-B: the workspace is a rounded panel on the page, apart from the chat
        <div
            data-testid="workspace-panel"
            onScrollCapture={markScrolled}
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
                    unseen={unseenTabs}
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
                        onOpen={showComputer}
                    />
                )}

                <div className={shownTab === 'desktop' ? SHOWN_TAB_CLASS : 'hidden'}>
                    <DesktopWorkspace
                        sessionId={projectId || previewSession?.previewId || undefined}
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
                <div className={SHOWN_TAB_CLASS}>
                    <ChangesWorkspace focus={changesFocus} onFocusApplied={handleFocusApplied} />
                </div>
            )}

            <div className={shownTab === 'shell' ? SHOWN_TAB_CLASS : 'hidden'}>
                <TerminalWorkspace
                    previewSessionId={projectId || previewSession?.previewId}
                    generatedFiles={generatedFiles}
                    machineStatus={machine.status}
                    onResume={handleResume}
                    isResuming={machine.isResuming}
                    isVisible={shownTab === 'shell'}
                    onAddToChat={onAddToChat}
                />
            </div>

            {shownTab === 'artifacts' && (
                <div className={SHOWN_TAB_CLASS}>
                    <ArtifactsWorkspace
                        sessionId={sessionId}
                        request={artifactRequest}
                        onRequestApplied={handleArtifactRequestApplied}
                        onAskAgent={onAskAgent}
                        isWorking={isGenerating}
                    />
                </div>
            )}

            {shownTab === 'pull_requests' && (
                <div className={SHOWN_TAB_CLASS}>
                    <PullRequestsWorkspace
                        sessionId={projectId || previewSession?.previewId || undefined}
                        branch={sessionBranch}
                        onSendToChat={onSendToChat}
                    />
                </div>
            )}

            {/* kept in the page while other tabs show, so unsaved text stays */}
            <div className={shownTab === 'editor' ? SHOWN_TAB_CLASS : 'hidden'}>
                <LazyEditorWorkspace
                    sessionId={projectId || previewSession?.previewId || undefined}
                    request={editorRequest}
                    isVisible={shownTab === 'editor'}
                    machineStatus={machine.status}
                    onResume={handleResume}
                    isResuming={machine.isResuming}
                />
            </div>
        </div>
    )
}

export const OutputScreenMainContent = WorkspaceScreenMainContent
