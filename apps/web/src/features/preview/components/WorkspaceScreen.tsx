import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, MessageSquare, MoreHorizontal, RotateCw } from 'lucide-react'
import React from 'react'
import { useNavigate } from 'react-router-dom'

import { ChangesWorkspace } from './ChangesWorkspace'
import { DesktopWorkspace } from './DesktopWorkspace'
import { MobileSessionActionsSheet } from './MobileSessionActionsSheet'
import { WorkspaceHeader } from './WorkspaceHeader'
import { WorkspaceScreenMainContent } from './WorkspaceScreenMainContent'

import type { WorkspaceScreenProps } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { OutOfCreditsModal } from '@/features/billing/components/OutOfCreditsModal'
import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { isBlockedByCredits, isLowOnCredits } from '@/features/billing/lib/creditsBlock'
import { ChatThread as ChatSidebar } from '@/features/chat/components/ChatThread'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { useModelSelection } from '@/features/home/model-selection'
import { MobileIconButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useWorkspaceScreenController } from '@/features/preview/hooks/useWorkspaceScreenController'
import { pushedBranchOf, toStoredPullRequest } from '@/features/preview/lib/pullRequestState'
import { sessionAPI } from '@/features/sessions/api/session'

type MobileWorkspaceTab = 'chat' | 'changes' | 'desktop'

const ChangesTabIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
    <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        className={className}
    >
        <rect x="2" y="2" width="12" height="12" rx="2" />
        <path d="M5.5 5.5h5" strokeLinecap="round" />
        <path d="M8 3v5" strokeLinecap="round" />
        <path d="M5.5 10.5h5" strokeLinecap="round" />
    </svg>
)

const DesktopTabIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
    <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        className={className}
    >
        <rect x="2" y="3" width="12" height="9" rx="1.5" />
        <path d="M4 5h2" strokeLinecap="round" />
        <path d="M10 9.5l3.2 3.2m-2.2 0h2.2v-2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
)

const MOBILE_WORKSPACE_TABS: Array<{
    id: MobileWorkspaceTab
    label: string
    icon: React.ReactNode
}> = [
    {
        id: 'chat',
        label: 'Chat',
        icon: <MessageSquare className="w-3.5 h-3.5" />,
    },
    {
        id: 'changes',
        label: 'Changes',
        icon: <ChangesTabIcon />,
    },
    {
        id: 'desktop',
        label: 'Desktop',
        icon: <DesktopTabIcon />,
    },
]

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
    const chatWidthRef = React.useRef(chatWidth)

    React.useEffect(() => {
        chatWidthRef.current = chatWidth
    }, [chatWidth])

    const handleResizeMouseDown = React.useCallback((e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setIsResizingChat(true)
        const startX = e.clientX
        const resizer = e.currentTarget as HTMLElement
        const chatElement = resizer.previousElementSibling as HTMLElement
        const measuredWidth = chatElement ? chatElement.getBoundingClientRect().width : 380
        const startWidth = chatWidthRef.current ?? measuredWidth

        const handleMouseMove = (moveEvent: MouseEvent) => {
            moveEvent.preventDefault()
            const deltaX = moveEvent.clientX - startX
            const maxAllowedWidth = Math.floor(window.innerWidth * 0.45)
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

    const handleOpenFileWrapper = React.useCallback(
        (path: string) => {
            setActiveTab('changes')
            setMobileActiveTab('changes')
            if (onOpenFile) {
                onOpenFile(path)
            }
        },
        [setActiveTab, onOpenFile]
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

    const [mobileActiveTab, setMobileActiveTab] = React.useState<MobileWorkspaceTab>('chat')

    // only a real pull request gets the chip and the row (no placeholder number)
    const mobilePrUrl = React.useMemo(() => {
        const prNumber = currentSession?.prNumber
        if (!prNumber) return null
        const repoUrl = currentSession?.repoUrl?.replace(/\.git$/, '').replace(/\/$/, '')
        if (repoUrl?.startsWith('https://github.com/')) return `${repoUrl}/pull/${prNumber}`
        const repoName = currentSession?.githubRepoName
        if (repoName?.includes('/')) return `https://github.com/${repoName}/pull/${prNumber}`
        return null
    }, [currentSession?.prNumber, currentSession?.repoUrl, currentSession?.githubRepoName])
    const mobilePrLabel = mobilePrUrl ? `#${currentSession?.prNumber}` : null

    const handleOpenMobilePullRequest = () => {
        if (mobilePrUrl) window.open(mobilePrUrl, '_blank', 'noopener,noreferrer')
    }

    // a branch a run pushed with no pull request: "Create pull request" in the sheet
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const mobilePushedBranch = mobilePrLabel ? null : pushedBranchOf(storedPullRequest)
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

    const mobileTitle = displayProjectName ? displayProjectName.toLowerCase() : 'new session'

    return (
        <div className="w-full h-full bg-black text-white font-sans overflow-hidden relative">
            {/* Mobile View */}
            <div className="md:hidden flex h-full min-h-0 flex-col bg-[#141414]">
                <MobileTopBar
                    title={mobileTitle}
                    className="border-b border-[#222225]"
                    right={
                        <MobileIconButton
                            label="Session actions"
                            onClick={() => setIsMobileActionsOpen(true)}
                        >
                            <MoreHorizontal className="w-[18px] h-[18px]" />
                        </MobileIconButton>
                    }
                />

                {/* Mobile Tabs Bar directly below Header */}
                <div className="shrink-0 bg-[#141414] border-b border-[#222225] px-3 py-1.5 z-30">
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar justify-start">
                        {MOBILE_WORKSPACE_TABS.map((tab) => {
                            const isActive = mobileActiveTab === tab.id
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
                                    <span
                                        className={`transition-colors flex items-center justify-center shrink-0 ${
                                            isActive
                                                ? 'text-white'
                                                : 'text-[#91908F] group-hover:text-[#EDEDED]'
                                        }`}
                                    >
                                        {tab.icon}
                                    </span>
                                    <span className="truncate">{tab.label}</span>
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* Mobile Workspace Content Area */}
                <div className="flex-1 min-h-0 overflow-hidden relative">
                    {/* Chat Tab */}
                    <div
                        className={
                            mobileActiveTab === 'chat' ? 'h-full min-h-0' : 'hidden h-full min-h-0'
                        }
                    >
                        <ChatSidebar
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
                    {mobileActiveTab === 'changes' && (
                        <div className="h-full min-h-0 flex flex-col">
                            <PanelErrorBoundary resetKey={projectId}>
                                <ChangesWorkspace />
                            </PanelErrorBoundary>
                        </div>
                    )}

                    {/* Desktop Tab */}
                    <div
                        className={
                            mobileActiveTab === 'desktop'
                                ? 'h-full min-h-0 flex flex-col'
                                : 'hidden h-full min-h-0 flex flex-col'
                        }
                    >
                        {/* Mobile Desktop Top Control Bar */}
                        <div className="h-9 px-3 bg-[#181818] border-b border-[#242323] flex items-center justify-between shrink-0">
                            <div className="flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                                <span className="text-[11.5px] font-medium text-[#D6D5C9]">
                                    Live Preview
                                </span>
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    onClick={handleRefreshPreview}
                                    className="p-1.5 rounded-md text-[#7B7A79] hover:text-[#D6D5C9] hover:bg-white/5 transition-colors cursor-pointer"
                                    title="Refresh Preview"
                                >
                                    <RotateCw className="w-3.5 h-3.5" />
                                </button>
                                <button
                                    onClick={handleOpenInNewTab}
                                    className="p-1.5 rounded-md text-[#7B7A79] hover:text-[#D6D5C9] hover:bg-white/5 transition-colors cursor-pointer"
                                    title="Open in New Tab"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </div>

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
                                />
                            </PanelErrorBoundary>
                        </div>
                    </div>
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
                />
            </div>

            <div className="hidden md:flex flex-col w-full h-full overflow-hidden relative bg-[#141414]">
                {/* Main Top Header spanning 100% full width */}
                <WorkspaceHeader
                    onBack={handleTriggerExit}
                    projectName={displayProjectName}
                    projectId={projectId}
                    versions={versions}
                    activeVersionId={activeVersionId}
                    isVersionLoading={isVersionLoading}
                    onSelectVersion={onSelectVersion}
                    isSidebarCollapsed={isChatSidebarCollapsed}
                    onToggleSidebar={() => setIsChatSidebarCollapsed(!isChatSidebarCollapsed)}
                    isPreviewCollapsed={isPreviewPanelCollapsed}
                    onTogglePreview={() => setIsPreviewPanelCollapsed(!isPreviewPanelCollapsed)}
                    sessionTag={sessionTag}
                />

                {/* Content Split Area below Main Top Header */}
                <div className="flex-1 flex w-full min-h-0 overflow-hidden relative">
                    <ChatSidebar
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
                        <div
                            onMouseDown={handleResizeMouseDown}
                            className="w-[1px] hover:w-1 bg-[#222225] hover:bg-[#3B82F6] active:bg-[#3B82F6] transition-all cursor-col-resize h-full flex items-center justify-center shrink-0 z-30 group select-none"
                            title="Drag to resize chat panel"
                        >
                            <div className="w-[1.5px] h-8 rounded-full bg-[#363539] group-hover:bg-white group-active:bg-white transition-colors" />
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
                                isChatSidebarCollapsed={isChatSidebarCollapsed}
                                onToggleSidebar={() =>
                                    setIsChatSidebarCollapsed(!isChatSidebarCollapsed)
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
                            />
                        </PanelErrorBoundary>
                    )}
                </div>
            </div>

            {/* low credits warning toast */}
            {showLowCreditsWarning && !isOutOfCredits && (
                <div className="absolute top-6 left-1/2 -translate-x-1/2 z-50 bg-amber-500/10 border border-amber-500/20 text-amber-500 px-4 py-2 rounded-xl text-sm font-medium shadow-xl flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    Low Credits! You have less than $0.10 remaining.
                </div>
            )}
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
