import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import React from 'react'
import { useNavigate } from 'react-router-dom'

import { ChangesWorkspace } from './ChangesWorkspace'
import { DesktopWorkspace } from './DesktopWorkspace'
import { MobileSessionActionsSheet } from './MobileSessionActionsSheet'
import { PullRequestsWorkspace } from './PullRequestsWorkspace'
import { TerminalWorkspace } from './TerminalWorkspace'
import { WorkspaceHeader } from './WorkspaceHeader'
import { WorkspaceHeaderActions } from './WorkspaceHeaderActions'
import { WorkspaceScreenMainContent } from './WorkspaceScreenMainContent'

import type { MobileWorkspaceTab } from '@/features/preview/hooks/useMobileWorkspaceTabs'
import type { WorkspaceScreenProps } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { getSlugForProfileTab } from '@/app/types'
import { OutOfCreditsModal } from '@/features/billing/components/OutOfCreditsModal'
import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { isBlockedByCredits, isLowOnCredits } from '@/features/billing/lib/creditsBlock'
import { ChatThread as ChatSidebar } from '@/features/chat/components/ChatThread'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { useModelSelection } from '@/features/home/model-selection'
import { MobileIconButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useMobileWorkspaceTabs } from '@/features/preview/hooks/useMobileWorkspaceTabs'
import { useOpenWorkspaceOnRequest } from '@/features/preview/hooks/useOpenWorkspaceOnRequest'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import { useSessionMenu } from '@/features/preview/hooks/useSessionMenu'
import { useWorkspaceScreenController } from '@/features/preview/hooks/useWorkspaceScreenController'
import {
    offeredPushedBranch,
    realPullRequestOf,
    toStoredPullRequest,
} from '@/features/preview/lib/pullRequestState'
import { sessionAPI } from '@/features/sessions/api/session'
import { cssRect, toCssPx, viewportSize } from '@/shared/lib/pageZoom'

// M1: text only, like the desktop tabs; the pull request tab is named after its number
const MOBILE_WORKSPACE_TABS: Record<MobileWorkspaceTab, { label: string }> = {
    chat: { label: 'Chat' },
    changes: { label: 'Changes' },
    desktop: { label: 'Computer' },
    shell: { label: 'Terminal' },
    pull_requests: { label: 'PR' },
}

export const WorkspaceScreen: React.FC<WorkspaceScreenProps> = ({
    onBack,
    onPromptSubmit,
    onRuntimeError,
    showStructureOnly = false,
    onSelectVersion,
    onOpenFile,
}) => {
    const navigate = useNavigate()
    const {
        messages,
        generatedFiles,
        currentGenerationFilePaths,
        activeGeneratedFilePath,
        generationPhase,
        activeOperation,
        isGenerating,
        activeProjectName: projectName,
        activeProjectId: projectId,
        projectVersions: versions,
        activeProjectVersionId: activeVersionId,
        isProjectOpening: isVersionLoading,
        previewSession,
        previewSessionError,
        importState,
        projectType = 'generated',
        isAuthenticated,
        showOutOfCreditsModal,
        setShowOutOfCreditsModal,
    } = useAppStore()

    const activeFilesToDisplay = React.useMemo(() => {
        if (!currentGenerationFilePaths || currentGenerationFilePaths.length === 0)
            return generatedFiles
        const filtered: Record<string, any> = {}
        for (const path of currentGenerationFilePaths) {
            if (generatedFiles[path]) filtered[path] = generatedFiles[path]
        }
        return filtered
    }, [generatedFiles, currentGenerationFilePaths])

    const queryClient = useQueryClient()
    const { data: currentSession } = useQuery({
        queryKey: ['session', projectId],
        queryFn: () => (projectId ? sessionAPI.getSession(projectId) : null),
        enabled: Boolean(projectId),
    })

    const displayProjectName = currentSession?.title || projectName

    const sessionTag = React.useMemo(() => {
        if (
            currentSession &&
            Array.isArray(currentSession.tags) &&
            currentSession.tags.length > 0
        ) {
            return currentSession.tags[0]
        }
        const matchingQueries = queryClient.getQueriesData<any>({ queryKey: ['sessions'] })
        for (const [, qData] of matchingQueries) {
            const list = Array.isArray(qData)
                ? qData
                : Array.isArray(qData?.sessions)
                  ? qData.sessions
                  : []
            const found = list.find((s: any) => s && s.id === projectId)
            if (found && Array.isArray(found.tags) && found.tags.length > 0) {
                return found.tags[0]
            }
        }
        if (activeVersionId) {
            return `#${activeVersionId.slice(0, 4)}`
        }
        return 'main'
    }, [currentSession, projectId, queryClient, activeVersionId])

    const { data: overview } = useBillingOverview(Boolean(isAuthenticated))

    const remainingInCents =
        overview?.creditBalance ??
        (overview as any)?.credits?.remainingInCents ??
        (overview ? 0 : 100)
    const unlimited = (overview as any)?.credits?.unlimited ?? false

    // a session on the user's own key is not blocked by the credit balance
    const billingSource = useModelSelection((state) => state.source)
    const isOutOfCredits =
        showOutOfCreditsModal ||
        isBlockedByCredits({
            source: billingSource,
            unlimited,
            remainingInCents: overview !== undefined ? remainingInCents : undefined,
        })
    const showLowCreditsWarning = isLowOnCredits({
        source: billingSource,
        unlimited,
        remainingInCents: overview !== undefined ? remainingInCents : undefined,
    })

    const {
        activeTab,
        setActiveTab,
        editPrompt,
        setEditPrompt,
        isApplyingEdit,
        isChatSidebarCollapsed,
        setIsChatSidebarCollapsed,
        executionTime,
        iframeRef,
        handleIframeMessage,
        handleApplyEdit,
        handleOpenInNewTab,
        handleRefreshPreview,
    } = useWorkspaceScreenController({
        isGenerating,
        generatedFiles,
        activeGeneratedFilePath,
        generationPhase,
        activeOperation,
        onPromptSubmit,
        onRuntimeError,
        previewSession,
    })

    const [chatWidth, setChatWidth] = React.useState<number | undefined>(undefined)
    const [isResizingChat, setIsResizingChat] = React.useState(false)
    const [isPreviewPanelCollapsed, setIsPreviewPanelCollapsed] = React.useState(false)
    // a chat row asked for a tab while the workspace panel is closed: open it
    const openPreviewPanel = React.useCallback(() => setIsPreviewPanelCollapsed(false), [])
    useOpenWorkspaceOnRequest(isPreviewPanelCollapsed, openPreviewPanel)
    const chatWidthRef = React.useRef(chatWidth)

    React.useEffect(() => {
        chatWidthRef.current = chatWidth
    }, [chatWidth])

    const handleResizeMouseDown = React.useCallback((e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setIsResizingChat(true)
        // all in CSS pixels: the page is zoomed on wide screens, and the width is written
        // into a style
        const startX = toCssPx(e.clientX)
        const resizer = e.currentTarget as HTMLElement
        const chatElement = resizer.previousElementSibling as HTMLElement
        const measuredWidth = chatElement ? cssRect(chatElement).width : 380
        const startWidth = chatWidthRef.current ?? measuredWidth

        const handleMouseMove = (moveEvent: MouseEvent) => {
            moveEvent.preventDefault()
            const deltaX = toCssPx(moveEvent.clientX) - startX
            const maxAllowedWidth = Math.floor(viewportSize().width * 0.55)
            const newWidth = Math.min(Math.max(startWidth + deltaX, 260), maxAllowedWidth)
            setChatWidth(newWidth)
        }

        const handleMouseUp = () => {
            setIsResizingChat(false)
            window.removeEventListener('mousemove', handleMouseMove)
            window.removeEventListener('mouseup', handleMouseUp)
        }

        window.addEventListener('mousemove', handleMouseMove)
        window.addEventListener('mouseup', handleMouseUp)
    }, [])

    const handleTriggerExit = React.useCallback(() => {
        if (onBack) onBack()
    }, [onBack])

    const {
        activeTab: mobileActiveTab,
        setActiveTab: setMobileActiveTab,
        changesFocus: mobileChangesFocus,
        onChangesFocusApplied: onMobileChangesFocusApplied,
        tabs: mobileTabs,
    } = useMobileWorkspaceTabs()

    const handleOpenFileWrapper = React.useCallback(
        (path: string) => {
            setActiveTab('changes')
            setMobileActiveTab('changes')
            if (onOpenFile) {
                onOpenFile(path)
            }
        },
        [setActiveTab, setMobileActiveTab, onOpenFile]
    )

    const machine = useSessionMachine(projectId)
    const resumeMachine = machine.resume
    const handleResume = React.useCallback(() => void resumeMachine(), [resumeMachine])

    // "Ask the agent to fix": the errors go in the prompt box, and the phone shows the chat
    const handleAskAgent = React.useCallback(
        (text: string) => {
            setEditPrompt(text)
            setMobileActiveTab('chat')
        },
        [setEditPrompt, setMobileActiveTab]
    )

    // the Editor's "Add to chat": the lines go after what is already typed
    const handleAddToChat = React.useCallback(
        (text: string) => {
            const typed = editPrompt.trimEnd()
            setEditPrompt(typed ? `${typed} ${text} ` : `${text} `)
        },
        [editPrompt, setEditPrompt]
    )

    const [isMobileUpdatingTag, setIsMobileUpdatingTag] = React.useState(false)
    const [isMobileActionsOpen, setIsMobileActionsOpen] = React.useState(false)

    const isMobileArchived = Boolean(currentSession?.isArchived)

    const handleToggleMobileArchive = React.useCallback(async () => {
        if (!projectId) return
        const nextArchived = !isMobileArchived

        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, isArchived: nextArchived } : { id: projectId, isArchived: nextArchived }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) =>
                    s && s.id === projectId ? { ...s, isArchived: nextArchived } : s
                )
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, isArchived: nextArchived } : s
                    ),
                }
            }
            return old
        })

        try {
            if (isMobileArchived) {
                await sessionAPI.unarchiveSession(projectId)
            } else {
                await sessionAPI.archiveSession(projectId)
            }
        } catch (err) {
            console.error('Failed to toggle archive', err)
        } finally {
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }, [isMobileArchived, projectId, queryClient])

    // only a real pull request gets the chip and the row (no placeholder number)
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const realPullRequest = realPullRequestOf(storedPullRequest, currentSession)
    const mobilePrUrl = realPullRequest?.url ?? null
    const mobilePrLabel = mobilePrUrl ? `#${realPullRequest?.number}` : null
    // PH1-B: the PR tab is there while the session has a pull request; else Chat shows
    const shownMobileTabs = mobileTabs.filter(
        ({ id }) => id !== 'pull_requests' || Boolean(realPullRequest)
    )
    const shownMobileTab: MobileWorkspaceTab = shownMobileTabs.some(
        ({ id }) => id === mobileActiveTab
    )
        ? mobileActiveTab
        : 'chat'

    const handleOpenMobilePullRequest = () => {
        if (mobilePrUrl) window.open(mobilePrUrl, '_blank', 'noopener,noreferrer')
    }

    // a branch a run pushed with no pull request: "Create pull request" in the sheet
    const mobilePushedBranch = offeredPushedBranch(storedPullRequest, currentSession)
    const createMobilePullRequest = useCreatePullRequest(projectId)

    // the pull request of a session on a repository (or its pushed branch), read when the
    // session opens, so the pull request tab and "Create pull request" show without a run
    const hasRepository = Boolean(currentSession?.githubRepoName)
    React.useEffect(() => {
        if (!projectId || !hasRepository) return
        let isCurrent = true
        sessionAPI
            .getSessionPullRequests(projectId)
            .then((res) => {
                const store = useAppStore.getState()
                // a live update from a run is newer than this read
                if (!isCurrent || store.pullRequest) return
                const next = toStoredPullRequest(res)
                if (next) store.setPullRequest(next)
            })
            .catch((error: unknown) => {
                console.warn('[WorkspaceScreen] could not read the pull request', error)
            })
        return () => {
            isCurrent = false
        }
    }, [projectId, hasRepository])

    const handleSaveMobileTitle = async (nextTitle: string) => {
        const trimmed = nextTitle.trim()
        if (!trimmed || trimmed === displayProjectName || !projectId) return

        useAppStore.getState().setActiveProjectName(trimmed)

        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, title: trimmed } : { id: projectId, title: trimmed }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) => (s && s.id === projectId ? { ...s, title: trimmed } : s))
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, title: trimmed } : s
                    ),
                }
            }
            return old
        })

        try {
            await sessionAPI.renameSession(projectId, trimmed)
        } catch (error) {
            console.error('Failed to rename session', error)
        } finally {
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }

    const handleSaveMobileTag = async (tags: string[]) => {
        if (!projectId) return
        setIsMobileUpdatingTag(true)

        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, tags } : { id: projectId, tags }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) => (s && s.id === projectId ? { ...s, tags } : s))
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, tags } : s
                    ),
                }
            }
            return old
        })

        try {
            await sessionAPI.updateSessionTags(projectId, tags)
        } catch (error) {
            console.error('Failed to update session tags', error)
        } finally {
            setIsMobileUpdatingTag(false)
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }

    // CY2-B: low credits is one grey line over the prompt box, with a way to add credits
    const lowCreditsNotice =
        showLowCreditsWarning && !isOutOfCredits ? (
            <div
                data-testid="low-credits-line"
                className="-mb-[18px] flex items-center justify-between gap-3 rounded-t-[17px] border border-[#262626] bg-[#171717] px-5 pt-[5px] pb-[23px] text-[12px] leading-4 font-medium text-[#7B7A79] font-sans"
            >
                <span className="truncate">Less than $0.10 left</span>
                <button
                    type="button"
                    onClick={() => navigate(`/settings/${getSlugForProfileTab('Billing')}`)}
                    className="shrink-0 text-[#D6D5D4] hover:text-white transition-colors cursor-pointer outline-none"
                >
                    Add credits
                </button>
            </div>
        ) : null

    // the rest of the desktop ⋯ menu, for the phone sheet
    const mobileMenu = useSessionMenu(projectId)

    const mobileTitle = displayProjectName ? displayProjectName.toLowerCase() : 'new session'

    return (
        <div className="w-full h-full bg-black text-white font-sans overflow-hidden relative">
            {/* Mobile View */}
            <div className="md:hidden flex h-full min-h-0 flex-col bg-[#141414]">
                <MobileTopBar
                    title={mobileTitle}
                    right={
                        <MobileIconButton
                            label="Session actions"
                            onClick={() => {
                                mobileMenu.onMenuOpen()
                                setIsMobileActionsOpen(true)
                            }}
                        >
                            <MoreHorizontal className="w-[18px] h-[18px]" />
                        </MobileIconButton>
                    }
                />

                {/* Mobile Tabs Bar directly below Header */}
                <div className="shrink-0 bg-[#141414] px-3 py-1.5 z-30">
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar justify-start">
                        {shownMobileTabs.map(({ id, count }) => {
                            const label =
                                id === 'pull_requests' && realPullRequest?.number
                                    ? `PR #${realPullRequest.number}`
                                    : MOBILE_WORKSPACE_TABS[id].label
                            const tab = { id, label }
                            const isActive = shownMobileTab === tab.id
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setMobileActiveTab(tab.id)}
                                    className={`group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-normal transition-colors outline-none select-none relative cursor-pointer border-none shrink-0 w-auto ${
                                        isActive
                                            ? 'bg-[#202020] text-white shadow-none font-medium'
                                            : 'bg-transparent text-[#91908F] hover:text-[#EDEDED] hover:bg-white/[0.04]'
                                    }`}
                                >
                                    <span className="truncate">{tab.label}</span>
                                    {count && (
                                        <span
                                            data-testid={`mobile-tab-count-${tab.id}`}
                                            className={`font-mono text-[11px] font-medium shrink-0 ${
                                                isActive ? 'text-[#B9B8B6]' : 'text-[#8E8D8C]'
                                            }`}
                                        >
                                            {count}
                                        </span>
                                    )}
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* Mobile Workspace Content Area: the tabs take the chat's background on a phone */}
                <div className="flex-1 min-h-0 overflow-hidden relative [--ws-bg:#141414]">
                    {/* Chat Tab */}
                    <div
                        className={
                            shownMobileTab === 'chat' ? 'h-full min-h-0' : 'hidden h-full min-h-0'
                        }
                    >
                        <ChatSidebar
                            notice={lowCreditsNotice}
                            mode="mobile"
                            messages={messages}
                            onPromptSubmit={(prompt, options) => {
                                if (isOutOfCredits) return
                                void onPromptSubmit(prompt, options)
                            }}
                            onBack={handleTriggerExit}
                            isGenerating={isGenerating}
                            executionTime={executionTime}
                            editPrompt={editPrompt}
                            setEditPrompt={setEditPrompt}
                            handleApplyEdit={() => {
                                void handleApplyEdit()
                            }}
                            isApplyingEdit={isApplyingEdit}
                            isCollapsed={false}
                            onClose={() => {}}
                            projectName={displayProjectName}
                            generatedFiles={activeFilesToDisplay}
                            projectType={projectType}
                            onOpenFile={handleOpenFileWrapper}
                            projectId={projectId}
                            activeVersionId={activeVersionId}
                        />
                    </div>

                    {/* Changes Tab */}
                    {shownMobileTab === 'changes' && (
                        <div className="h-full min-h-0 flex flex-col">
                            <PanelErrorBoundary resetKey={projectId}>
                                <ChangesWorkspace
                                    focus={mobileChangesFocus}
                                    onFocusApplied={onMobileChangesFocusApplied}
                                />
                            </PanelErrorBoundary>
                        </div>
                    )}

                    {/* Desktop Tab */}
                    <div
                        className={
                            shownMobileTab === 'desktop'
                                ? 'h-full min-h-0 flex flex-col'
                                : 'hidden h-full min-h-0 flex flex-col'
                        }
                    >
                        <div className="flex-1 min-h-0 relative">
                            <PanelErrorBoundary resetKey={projectId}>
                                <DesktopWorkspace
                                    sessionId={previewSession?.previewId || projectId || undefined}
                                    isGenerating={isGenerating}
                                    iframeRef={iframeRef}
                                    previewUrl={previewSession?.previewUrl}
                                    previewState={previewSession?.state ?? null}
                                    previewError={previewSession?.lastError ?? null}
                                    previewSessionError={
                                        importState.status === 'failed'
                                            ? importState.message || 'Import failed'
                                            : previewSessionError
                                    }
                                    projectType={projectType}
                                    projectId={projectId}
                                    isVisible={shownMobileTab === 'desktop'}
                                    machineStatus={machine.status}
                                    onResume={handleResume}
                                    isResuming={machine.isResuming}
                                    onAskAgent={handleAskAgent}
                                />
                            </PanelErrorBoundary>
                        </div>
                    </div>

                    {shownMobileTab === 'shell' && (
                        <div className="h-full min-h-0 flex flex-col">
                            <PanelErrorBoundary resetKey={projectId}>
                                <TerminalWorkspace
                                    previewSessionId={previewSession?.previewId || projectId}
                                    machineStatus={machine.status}
                                    onResume={handleResume}
                                    isResuming={machine.isResuming}
                                />
                            </PanelErrorBoundary>
                        </div>
                    )}

                    {shownMobileTab === 'pull_requests' && (
                        <div className="h-full min-h-0 flex flex-col">
                            <PanelErrorBoundary resetKey={projectId}>
                                <PullRequestsWorkspace
                                    sessionId={previewSession?.previewId || projectId || undefined}
                                    branch={currentSession?.prBranch}
                                />
                            </PanelErrorBoundary>
                        </div>
                    )}
                </div>

                <MobileSessionActionsSheet
                    isOpen={isMobileActionsOpen}
                    onClose={() => setIsMobileActionsOpen(false)}
                    title={displayProjectName || 'new session'}
                    tag={sessionTag || null}
                    prLabel={mobilePrLabel}
                    onOpenPullRequest={handleOpenMobilePullRequest}
                    onCreatePullRequest={
                        mobilePushedBranch ? () => void createMobilePullRequest.create() : undefined
                    }
                    isCreatingPullRequest={createMobilePullRequest.isPending}
                    createPullRequestError={createMobilePullRequest.error}
                    onRename={(nextTitle) => {
                        void handleSaveMobileTitle(nextTitle)
                    }}
                    onSaveTags={(tags) => {
                        void handleSaveMobileTag(tags)
                    }}
                    isSavingTags={isMobileUpdatingTag}
                    isArchived={isMobileArchived}
                    onToggleArchive={() => {
                        void handleToggleMobileArchive()
                    }}
                    isPinned={mobileMenu.isPinned}
                    onTogglePin={mobileMenu.sessionData ? mobileMenu.togglePin : undefined}
                    isLinkCopied={mobileMenu.isLinkCopied}
                    onCopyLink={mobileMenu.copyLink}
                    onNewInRepo={mobileMenu.onNewInRepo}
                    onInsights={() => mobileMenu.openDialog('insights')}
                    onFeedback={() => mobileMenu.openDialog('feedback')}
                    onReport={() => mobileMenu.openDialog('report')}
                    onStop={mobileMenu.canStop ? mobileMenu.stopSession : undefined}
                    stopError={mobileMenu.stopError}
                    onDelete={mobileMenu.sessionData ? mobileMenu.openDelete : undefined}
                />
                {mobileMenu.modals}
            </div>

            <div className="hidden md:flex flex-col w-full h-full overflow-hidden relative bg-[#141414]">
                {/* chat column (title, tag, ⋯ on top) | workspace column (tabs on top) */}
                <div className="flex-1 flex w-full min-h-0 overflow-hidden relative">
                    <ChatSidebar
                        notice={lowCreditsNotice}
                        header={
                            <WorkspaceHeader
                                projectName={displayProjectName}
                                projectId={projectId}
                                versions={versions}
                                activeVersionId={activeVersionId}
                                isVersionLoading={isVersionLoading}
                                onSelectVersion={onSelectVersion}
                                isSidebarCollapsed={isChatSidebarCollapsed}
                                onToggleSidebar={() =>
                                    setIsChatSidebarCollapsed(!isChatSidebarCollapsed)
                                }
                                isPreviewCollapsed={isPreviewPanelCollapsed}
                                onTogglePreview={() =>
                                    setIsPreviewPanelCollapsed(!isPreviewPanelCollapsed)
                                }
                                sessionTag={sessionTag}
                            />
                        }
                        messages={messages}
                        onPromptSubmit={(prompt, options) => {
                            if (isOutOfCredits) return
                            void onPromptSubmit(prompt, options)
                        }}
                        onBack={handleTriggerExit}
                        isGenerating={isGenerating}
                        executionTime={executionTime}
                        editPrompt={editPrompt}
                        setEditPrompt={setEditPrompt}
                        handleApplyEdit={() => {
                            void handleApplyEdit()
                        }}
                        isApplyingEdit={isApplyingEdit}
                        isCollapsed={isChatSidebarCollapsed}
                        onClose={() => setIsChatSidebarCollapsed(true)}
                        projectName={displayProjectName}
                        generatedFiles={activeFilesToDisplay}
                        projectType={projectType}
                        onOpenFile={handleOpenFileWrapper}
                        projectId={projectId}
                        customWidth={chatWidth}
                        isDragging={isResizingChat}
                        isPreviewCollapsed={isPreviewPanelCollapsed}
                        onTogglePreview={() => setIsPreviewPanelCollapsed(!isPreviewPanelCollapsed)}
                        activeVersionId={activeVersionId}
                    />

                    {/* Resizer Handle */}
                    {!isChatSidebarCollapsed && !isPreviewPanelCollapsed && (
                        // P1-B: the gap before the workspace panel is the handle; X1: grey
                        <div
                            onMouseDown={handleResizeMouseDown}
                            data-testid="chat-resizer"
                            className="w-2 cursor-col-resize h-full flex items-center justify-center shrink-0 z-30 group select-none"
                            title="Drag to resize chat panel"
                        >
                            <div className="w-[2px] h-8 rounded-full bg-transparent group-hover:bg-[#5A5A5E] group-active:bg-[#5A5A5E] transition-colors" />
                        </div>
                    )}

                    {/* Fullscreen overlay to capture mouse movements smoothly during resizing */}
                    {isResizingChat && (
                        <div className="fixed inset-0 z-[9999] cursor-col-resize select-none bg-transparent" />
                    )}

                    {!isPreviewPanelCollapsed && (
                        <PanelErrorBoundary resetKey={projectId} className="flex-1 min-w-0">
                            <WorkspaceScreenMainContent
                                activeTab={activeTab}
                                setActiveTab={setActiveTab}
                                headerActions={
                                    <WorkspaceHeaderActions
                                        projectId={projectId}
                                        isPreviewCollapsed={isPreviewPanelCollapsed}
                                        onTogglePreview={() =>
                                            setIsPreviewPanelCollapsed(!isPreviewPanelCollapsed)
                                        }
                                        part="status"
                                    />
                                }
                                isPreviewCollapsed={isPreviewPanelCollapsed}
                                onTogglePreview={() =>
                                    setIsPreviewPanelCollapsed(!isPreviewPanelCollapsed)
                                }
                                onOpenInNewTab={handleOpenInNewTab}
                                onBack={handleTriggerExit}
                                generatedFiles={activeFilesToDisplay}
                                activeGeneratedFilePath={activeGeneratedFilePath}
                                isGenerating={isGenerating}
                                iframeRef={iframeRef}
                                onIframeMessage={handleIframeMessage}
                                showStructureOnly={showStructureOnly}
                                projectName={projectName}
                                projectId={projectId}
                                sessionBranch={currentSession?.prBranch}
                                versions={versions}
                                activeVersionId={activeVersionId}
                                isVersionLoading={isVersionLoading}
                                onSelectVersion={onSelectVersion}
                                previewSession={previewSession}
                                previewSessionError={
                                    importState.status === 'failed'
                                        ? importState.message || 'Import failed'
                                        : previewSessionError
                                }
                                projectType={projectType}
                                onRefresh={handleRefreshPreview}
                                onAskAgent={handleAskAgent}
                                onAddToChat={handleAddToChat}
                                isChatCollapsed={isChatSidebarCollapsed}
                            />
                        </PanelErrorBoundary>
                    )}
                </div>
            </div>

            {/* out of credits upgrade card overlay */}
            <OutOfCreditsModal
                isOpen={isOutOfCredits}
                onClose={() => {
                    setShowOutOfCreditsModal(false)
                    handleTriggerExit()
                }}
            />
        </div>
    )
}

export const OutputScreen = WorkspaceScreen
