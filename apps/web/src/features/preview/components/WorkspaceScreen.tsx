import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import React from 'react'
import { useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'

import { ArtifactsWorkspace } from './ArtifactsWorkspace'
import { ChangesWorkspace } from './ChangesWorkspace'
import { ComputerStreamProvider } from './computer/ComputerStream'
import { ComputerMiniWindow } from './ComputerMiniWindow'
import { DesktopWorkspace } from './DesktopWorkspace'
import { HeaderPinButton } from './HeaderPinButton'
import { LazyEditorWorkspace } from './LazyEditorWorkspace'
import { MobileSessionActionsSheet } from './MobileSessionActionsSheet'
import { MobileWorkspaceTabBar } from './MobileWorkspaceTabBar'
import { PullRequestsWorkspace } from './PullRequestsWorkspace'
import { TerminalWorkspace } from './TerminalWorkspace'
import { WorkspaceHeader } from './WorkspaceHeader'
import { WorkspaceHeaderActions } from './WorkspaceHeaderActions'
import { BASE_TAB_DEFS } from './WorkspaceHeaderViewTabs'
import { WorkspaceScreenMainContent } from './WorkspaceScreenMainContent'

import type { MobileWorkspaceTab } from '@/features/preview/hooks/useMobileWorkspaceTabs'
import type { WorkspaceScreenProps } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { getSlugForProfileTab } from '@/app/types'
import { OutOfCreditsModal } from '@/features/billing/components/OutOfCreditsModal'
import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { isBlockedByCredits, isLowOnCredits } from '@/features/billing/lib/creditsBlock'
import { ChatThread as ChatSidebar } from '@/features/chat/components/ChatThread'
import { useChatDraft } from '@/features/chat/lib/chatDraft'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { useModelSelection } from '@/features/home/model-selection'
import { MobileIconButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { isOwnKeysTarget } from '@/features/navigation/hooks/useAppShortcuts'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useMobileWorkspaceTabs } from '@/features/preview/hooks/useMobileWorkspaceTabs'
import { useOpenWorkspaceOnRequest } from '@/features/preview/hooks/useOpenWorkspaceOnRequest'
import { usePrefetchPullRequest } from '@/features/preview/hooks/usePullRequestReview'
import {
    useArtifactsCount,
    useOpenArtifactFromLink,
} from '@/features/preview/hooks/useSessionArtifacts'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import { useSessionMenu } from '@/features/preview/hooks/useSessionMenu'
import {
    pullRequestListOf,
    useSessionPullRequests,
} from '@/features/preview/hooks/useSessionPullRequests'
import { useSessionTabTitle } from '@/features/preview/hooks/useSessionTabTitle'
import { useWorkspaceScreenController } from '@/features/preview/hooks/useWorkspaceScreenController'
import {
    offeredPushedBranch,
    realPullRequestOf,
    toStoredPullRequest,
} from '@/features/preview/lib/pullRequestState'
import {
    CHAT_MAX_SHARE,
    CHAT_MIN_WIDTH,
    readWorkspaceLayout,
    rememberSessionTab,
    writeWorkspaceLayout,
} from '@/features/preview/lib/workspaceLayout'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'
import { ReportSessionDialog } from '@/features/profile/components/ProfileFeedbackModal'
import { sessionAPI } from '@/features/sessions/api/session'
import { getErrorMessage } from '@/features/sessions/hooks/useSessionListMutations'
import { useSessionTitleEvents } from '@/features/sessions/hooks/useSessionTitleEvents'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { NoticeStrip } from '@/shared/components/ui/NoticeStrip'
import { cssRect, toCssPx, viewportSize } from '@/shared/lib/pageZoom'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useConnectionLost } from '@/shared/lib/useConnectionLost'
import { readIsPhone, useIsPhone } from '@/shared/lib/useIsPhone'
import { useTimedMessage } from '@/shared/lib/useTimedMessage'
import { cn } from '@/shared/lib/utils'

// M1: text only, like the desktop tabs; the pull request tab is named after its number
const MOBILE_WORKSPACE_TABS: Record<MobileWorkspaceTab, { label: string }> = {
    chat: { label: 'Chat' },
    changes: { label: 'Changes' },
    artifacts: { label: 'Artifacts' },
    desktop: { label: 'Computer' },
    editor: { label: 'Editor' },
    shell: { label: 'Terminal' },
    // P1-A: the same name as the desktop tab; the row scrolls sideways
    pull_requests: { label: 'Pull requests' },
}

/** how long a hidden workspace panel takes to leave (WK2-B); the chat widens in the same time */
const PANEL_LEAVE_MS = 200

export const WorkspaceScreen: React.FC<WorkspaceScreenProps> = ({
    onBack,
    onPromptSubmit,
    onRuntimeError,
    showStructureOnly = false,
    onSelectVersion,
    onOpenFile,
}) => {
    const navigate = useNavigate()
    // one shallow selector: this re-renders when one of these changes, not on every store write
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
    } = useAppStore(
        useShallow((s) => ({
            messages: s.messages,
            generatedFiles: s.generatedFiles,
            currentGenerationFilePaths: s.currentGenerationFilePaths,
            activeGeneratedFilePath: s.activeGeneratedFilePath,
            generationPhase: s.generationPhase,
            activeOperation: s.activeOperation,
            isGenerating: s.isGenerating,
            activeProjectName: s.activeProjectName,
            activeProjectId: s.activeProjectId,
            projectVersions: s.projectVersions,
            activeProjectVersionId: s.activeProjectVersionId,
            isProjectOpening: s.isProjectOpening,
            previewSession: s.previewSession,
            previewSessionError: s.previewSessionError,
            importState: s.importState,
            projectType: s.projectType,
            isAuthenticated: s.isAuthenticated,
            showOutOfCreditsModal: s.showOutOfCreditsModal,
            setShowOutOfCreditsModal: s.setShowOutOfCreditsModal,
        }))
    )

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

    // the title the worker writes when the first run starts shows at once (SessionTitle)
    useSessionTitleEvents(projectId)

    const displayProjectName = currentSession?.title || projectName
    // WK6-B: the browser tab says which session this is and what it does
    useSessionTabTitle({
        title: displayProjectName,
        isWorking: isGenerating,
        needsAnswer: Boolean(currentSession?.needsAnswer),
    })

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
    // W1-A: no credits only shows the grey line; the card opens from the store flag (a send,
    // or Add credits on a chat error card), never by itself
    const isOutOfCredits = isBlockedByCredits({
        source: billingSource,
        unlimited,
        remainingInCents: overview !== undefined ? remainingInCents : undefined,
    })
    // a send that found no credits sets the flag; it ends with the session, so Home does
    // not open its Out of credits sheet for a send made here
    React.useEffect(() => () => setShowOutOfCreditsModal(false), [setShowOutOfCreditsModal])
    const showLowCreditsWarning = isLowOnCredits({
        source: billingSource,
        unlimited,
        remainingInCents: overview !== undefined ? remainingInCents : undefined,
    })

    const {
        activeTab,
        setActiveTab,
        setEditPrompt,
        isApplyingEdit,
        isChatSidebarCollapsed,
        setIsChatSidebarCollapsed,
        iframeRef,
        handleIframeMessage,
        handleApplyEdit,
        handleOpenInNewTab,
        handleRefreshPreview,
    } = useWorkspaceScreenController({
        sessionId: projectId,
        isGenerating,
        generatedFiles,
        activeGeneratedFilePath,
        generationPhase,
        activeOperation,
        onPromptSubmit,
        onRuntimeError,
        previewSession,
    })

    const connectionLost = useConnectionLost()

    // WK3-B: this browser remembers the width of the chat and whether the workspace is hidden
    const [chatWidth, setChatWidth] = React.useState<number | undefined>(
        () => readWorkspaceLayout().chatWidth
    )
    const [isResizingChat, setIsResizingChat] = React.useState(false)
    const [isPreviewPanelCollapsed, setIsPreviewPanelCollapsed] = React.useState(
        () => readWorkspaceLayout().isWorkspaceHidden
    )
    // WK2-B: a hidden panel stays 200 ms at the width it had, and fades while the chat
    // takes its room
    const [leavingPanelWidth, setLeavingPanelWidth] = React.useState<number | null>(null)
    const panelRef = React.useRef<HTMLDivElement | null>(null)
    const leaveTimerRef = React.useRef<number | null>(null)
    // a new number makes a new panel: one that opens on a tab while the old one still leaves
    const [panelKey, setPanelKey] = React.useState(0)
    const showPreviewPanel = React.useCallback(() => {
        if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
        leaveTimerRef.current = null
        setLeavingPanelWidth(null)
        setIsPreviewPanelCollapsed(false)
    }, [])
    const hidePreviewPanel = React.useCallback(() => {
        const panel = panelRef.current
        if (panel) {
            setLeavingPanelWidth(cssRect(panel).width)
            if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
            leaveTimerRef.current = window.setTimeout(() => {
                leaveTimerRef.current = null
                setLeavingPanelWidth(null)
            }, PANEL_LEAVE_MS)
        }
        setIsPreviewPanelCollapsed(true)
    }, [])
    const isPreviewPanelCollapsedRef = React.useRef(isPreviewPanelCollapsed)
    isPreviewPanelCollapsedRef.current = isPreviewPanelCollapsed
    const togglePreviewPanel = React.useCallback(() => {
        if (isPreviewPanelCollapsedRef.current) showPreviewPanel()
        else hidePreviewPanel()
    }, [showPreviewPanel, hidePreviewPanel])
    React.useEffect(
        () => () => {
            if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
        },
        []
    )
    // a chat row asked for a tab while the workspace panel is closed: open it
    useOpenWorkspaceOnRequest(isPreviewPanelCollapsed, showPreviewPanel)
    const chatWidthRef = React.useRef(chatWidth)

    React.useEffect(() => {
        chatWidthRef.current = chatWidth
    }, [chatWidth])

    // the width is written when a drag ends, not on every pixel of it
    React.useEffect(() => {
        if (isResizingChat) return
        writeWorkspaceLayout({ chatWidth, isWorkspaceHidden: isPreviewPanelCollapsed })
    }, [chatWidth, isPreviewPanelCollapsed, isResizingChat])

    const hasPullRequestRef = React.useRef(false)
    // WK1-B: Ctrl \ hides and shows the workspace. Alt 1 to 6 open its tabs: the open
    // panel takes those keys itself, and a hidden panel opens on the tab asked for.
    // the editor and the terminal keep every key while they have the focus
    React.useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat || event.isComposing) return
            if (readIsPhone() || isOwnKeysTarget(event.target)) return
            const mod = event.ctrlKey || event.metaKey
            if (mod && !event.altKey && !event.shiftKey && event.code === 'Backslash') {
                event.preventDefault()
                togglePreviewPanel()
                return
            }
            if (!event.altKey || mod || event.shiftKey) return
            if (!isPreviewPanelCollapsedRef.current) return
            const digit = /^Digit([1-6])$/.exec(event.code)
            if (!digit) return
            const index = Number(digit[1]) - 1
            // P1-A: the sixth tab is Pull requests, when the session has one
            const tab =
                BASE_TAB_DEFS[index]?.id ??
                (hasPullRequestRef.current ? ('pull_requests' as const) : undefined)
            if (!tab || !projectId) return
            event.preventDefault()
            rememberSessionTab(projectId, tab)
            // the panel that still leaves holds its old tab: a new one reads the tab asked for
            if (leaveTimerRef.current !== null) setPanelKey((key) => key + 1)
            showPreviewPanel()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [projectId, togglePreviewPanel, showPreviewPanel])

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
            const maxAllowedWidth = Math.floor(viewportSize().width * CHAT_MAX_SHARE)
            const newWidth = Math.min(
                Math.max(startWidth + deltaX, CHAT_MIN_WIDTH),
                maxAllowedWidth
            )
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

    // AR7-A: the phone's Artifacts tab, with the same count as the desktop one
    const artifactCount = useArtifactsCount(projectId)
    // a copied artifact link opens the Artifacts tab on that item
    useOpenArtifactFromLink(projectId)
    const {
        activeTab: mobileActiveTab,
        setActiveTab: setMobileActiveTab,
        changesFocus: mobileChangesFocus,
        onChangesFocusApplied: onMobileChangesFocusApplied,
        artifactRequest: mobileArtifactRequest,
        onArtifactRequestApplied: onMobileArtifactRequestApplied,
        editorRequest: mobileEditorRequest,
        addedTabs: mobileAddedTabs,
        addableTabs: mobileAddableTabs,
        addTab: addMobileTab,
        removeTab: removeMobileTab,
        tabs: mobileTabs,
    } = useMobileWorkspaceTabs(artifactCount, projectId)
    // DT2-B: the green dot on the Computer phone tab while the agent uses the screen
    const mobileAgentOnScreen = useAgentOnScreen(projectId, isGenerating)
    const mobileComputerLive = mobileAgentOnScreen.onScreen

    const handleOpenFileWrapper = React.useCallback(
        (path: string) => {
            setActiveTab('changes')
            setMobileActiveTab('changes')
            // the desktop tabs move only on a request, never because the agent wrote a file
            requestWorkspaceChanges(path)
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
            const typed = useChatDraft.getState().draft.trimEnd()
            setEditPrompt(typed ? `${typed} ${text} ` : `${text} `)
        },
        [setEditPrompt]
    )
    // the phone's Editor: the lines go in the prompt box, and the phone shows the chat
    const handleMobileAddToChat = React.useCallback(
        (text: string) => {
            handleAddToChat(text)
            setMobileActiveTab('chat')
        },
        [handleAddToChat, setMobileActiveTab]
    )

    // "Fix with December" in the PR tab: a chat message, the same path as typing it; the
    // phone shows the chat after it
    // true only when the text went to the chat: callers keep their pending comments otherwise.
    // Review R4: a send that fails throws, so the button that sent it can say so
    const handleSendToChat = React.useCallback(
        async (text: string): Promise<boolean> => {
            if (isOutOfCredits) {
                setShowOutOfCreditsModal(true)
                return false
            }
            try {
                await onPromptSubmit(text)
            } catch (error) {
                console.warn('[WorkspaceScreen] could not send the pull request task', error)
                throw error
            }
            setMobileActiveTab('chat')
            return true
        },
        [isOutOfCredits, onPromptSubmit, setMobileActiveTab, setShowOutOfCreditsModal]
    )

    const [isMobileUpdatingTag, setIsMobileUpdatingTag] = React.useState(false)
    // review R2: a failed rename, tag save or archive of the phone header says so
    const [sessionActionError, setSessionActionError] = useTimedMessage()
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
            setSessionActionError(getErrorMessage(err, 'Could not update the session'))
        } finally {
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }, [isMobileArchived, projectId, queryClient, setSessionActionError])

    // only a real pull request gets the chip and the row (no placeholder number)
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const realPullRequest = realPullRequestOf(storedPullRequest, currentSession)
    const mobilePrUrl = realPullRequest?.url ?? null
    const mobilePrLabel = mobilePrUrl ? `#${realPullRequest?.number}` : null
    // P1-A: the PR tab shows once the session has a pull request, with their count (T2-B)
    const prListQuery = useSessionPullRequests(projectId || undefined)
    const pullRequestCount = pullRequestListOf(prListQuery.data, storedPullRequest).length
    usePrefetchPullRequest(projectId || undefined, pullRequestCount > 0)
    const hasPullRequest = Boolean(realPullRequest) || pullRequestCount > 0
    hasPullRequestRef.current = hasPullRequest
    const shownMobileTabs = hasPullRequest
        ? [
              ...mobileTabs,
              {
                  id: 'pull_requests' as const,
                  count: pullRequestCount > 0 ? String(pullRequestCount) : null,
              },
          ]
        : mobileTabs
    // the list is read and there is none: forget the tab, so a pull request that opens later
    // does not take the user out of the chat
    const hasNoPullRequest = !hasPullRequest && Boolean(prListQuery.data) && !prListQuery.isFetching
    React.useEffect(() => {
        if (hasNoPullRequest && mobileActiveTab === 'pull_requests') setMobileActiveTab('chat')
    }, [hasNoPullRequest, mobileActiveTab, setMobileActiveTab])
    const shownMobileTab: MobileWorkspaceTab = shownMobileTabs.some(
        ({ id }) => id === mobileActiveTab
    )
        ? mobileActiveTab
        : 'chat'

    // phones: a back swipe on Changes, Artifacts, Computer, Terminal or the PR tab goes to Chat first,
    // and the next one leaves the session. the tabs share one history entry
    const isPhone = useIsPhone()
    const showChatTab = React.useCallback(() => setMobileActiveTab('chat'), [setMobileActiveTab])
    useBackToClose({ isOpen: isPhone && shownMobileTab !== 'chat', onClose: showChatTab })

    const handleOpenMobilePullRequest = () => {
        if (mobilePrUrl) window.open(mobilePrUrl, '_blank', 'noopener,noreferrer')
    }

    // a branch a run pushed with no pull request: "Create pull request" in the sheet
    const mobilePushedBranch = offeredPushedBranch(storedPullRequest, currentSession)
    const createMobilePullRequest = useCreatePullRequest(projectId)

    // the pull request of the session (or its pushed branch), read when the session opens
    // (prListQuery above), so the PR chip and "Create pull request" show without a run. a
    // live update from a run is newer than this read
    const prListData = prListQuery.data
    React.useEffect(() => {
        if (!prListData) return
        const store = useAppStore.getState()
        if (store.pullRequest) return
        const next = toStoredPullRequest(prListData)
        if (next) store.setPullRequest(next)
    }, [prListData])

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
            // review R2: the old title comes back and the failure shows
            useAppStore.getState().setActiveProjectName(displayProjectName ?? null)
            setSessionActionError(getErrorMessage(error, 'Could not rename the session'))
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
            setSessionActionError(getErrorMessage(error, 'Could not update the tags'))
        } finally {
            setIsMobileUpdatingTag(false)
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }

    // CY2-B: low credits is one grey line over the prompt box, with a way to add credits.
    // O1: out of credits is the same line (no sheet over the session); sending waits for credits
    const lowCreditsNotice =
        showLowCreditsWarning || isOutOfCredits ? (
            <NoticeStrip
                testId="low-credits-line"
                label={isOutOfCredits ? 'Out of credits' : 'Less than $0.10 left'}
                action="Add credits"
                onAction={() => navigate(`/settings/${getSlugForProfileTab('Billing')}`)}
            />
        ) : null
    // W1: no connection is the same line, and goes first. the browser has no way to try the
    // socket before its own wait ends, so the action loads the page again; with the browser
    // offline a reload gives an empty page, so the action waits
    const connectionNotice = connectionLost ? (
        <NoticeStrip
            testId="no-connection-line"
            label="No connection"
            action="Try again"
            onAction={() => window.location.reload()}
            disabled={connectionLost === 'network'}
        />
    ) : null
    const promptNotice = connectionNotice ?? lowCreditsNotice

    // the rest of the desktop ⋯ menu, for the phone sheet
    const mobileMenu = useSessionMenu(projectId)

    const mobileTitle = displayProjectName || 'New session'
    // a pinned session shows a pin after its title in the header; a click unpins (P5-A)
    const onUnpin = mobileMenu.isPinned && mobileMenu.sessionData ? mobileMenu.togglePin : undefined
    // the phone header says the agent works (green) or waits for an answer (amber), the same
    // colours as Running and Needs answer in the session lists
    const mobileRunState: 'running' | 'needs-answer' | null = isGenerating
        ? 'running'
        : currentSession?.needsAnswer
          ? 'needs-answer'
          : null
    const mobileRunDot = mobileRunState && (
        <span
            data-testid="mobile-run-dot"
            role="status"
            aria-label={mobileRunState === 'running' ? 'Running' : 'Needs answer'}
            className={cn(
                'w-1.5 h-1.5 rounded-full shrink-0',
                mobileRunState === 'running' ? 'bg-ok motion-safe:animate-pulse' : 'bg-[#E5B567]'
            )}
        />
    )

    return (
        <div className="w-full h-full bg-black text-white font-sans overflow-hidden relative">
            {/* one layout is built: CSS alone hid the other, which still ran its chat, its
                tabs and a second computer stream */}
            {isPhone && (
                <div className="md:hidden flex h-full min-h-0 flex-col bg-[#141414]">
                    <MobileTopBar
                        title={
                            <span className="inline-flex max-w-full items-center justify-center gap-1.5 align-middle">
                                {mobileRunDot}
                                <span className="min-w-0 inline-flex items-center gap-0.5">
                                    <span className="min-w-0 truncate">{mobileTitle}</span>
                                    {onUnpin && <HeaderPinButton onUnpin={onUnpin} isPhone />}
                                </span>
                            </span>
                        }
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

                    {/* Mobile Tabs Bar directly below Header: "+" adds Editor or Terminal */}
                    <MobileWorkspaceTabBar
                        tabs={shownMobileTabs}
                        activeTab={shownMobileTab}
                        labelOf={(id) => MOBILE_WORKSPACE_TABS[id].label}
                        // AS1-B: a tap on Computer only shows it (a paused computer shows Resume)
                        onSelect={setMobileActiveTab}
                        addedTabs={mobileAddedTabs}
                        addableTabs={mobileAddableTabs}
                        onAdd={addMobileTab}
                        onRemove={removeMobileTab}
                        // the Chat tab gets the dot too while the agent works and another tab shows
                        live={{
                            desktop: mobileComputerLive,
                            chat: isGenerating && shownMobileTab !== 'chat',
                        }}
                    />

                    {/* Mobile Workspace Content Area: the tabs take the chat's background on a phone */}
                    <div className="flex-1 min-h-0 overflow-hidden relative [--ws-bg:#141414]">
                        <ComputerStreamProvider
                            sessionId={projectId || previewSession?.previewId || ''}
                            machineStatus={machine.status}
                        >
                            {/* RN2-B: the Computer tab and its small window share one stream. C1-A +
                            C2-A: the window shows over the other tabs while the agent uses the
                            screen, not over Chat, which has its own screen steps */}
                            {mobileAgentOnScreen.showWindow &&
                                shownMobileTab !== 'desktop' &&
                                shownMobileTab !== 'chat' &&
                                projectId && (
                                    <ComputerMiniWindow
                                        sessionId={projectId}
                                        machineStatus={machine.status}
                                        lastStep={mobileAgentOnScreen.lastStep}
                                        onOpen={() => setMobileActiveTab('desktop')}
                                    />
                                )}
                            {/* Chat Tab */}
                            <div
                                className={
                                    shownMobileTab === 'chat'
                                        ? 'h-full min-h-0'
                                        : 'hidden h-full min-h-0'
                                }
                            >
                                <ChatSidebar
                                    notice={promptNotice}
                                    keepPlan={Boolean(currentSession?.freePlan)}
                                    mode="mobile"
                                    messages={messages}
                                    onPromptSubmit={(prompt, options) => {
                                        if (isOutOfCredits) return setShowOutOfCreditsModal(true)
                                        void onPromptSubmit(prompt, options)
                                    }}
                                    onBack={handleTriggerExit}
                                    isGenerating={isGenerating}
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
                                    isAuthenticated={isAuthenticated}
                                />
                            </div>

                            {/* Changes Tab */}
                            {shownMobileTab === 'changes' && (
                                <div className="h-full min-h-0 flex flex-col">
                                    <PanelErrorBoundary resetKey={projectId}>
                                        <ChangesWorkspace
                                            key={projectId ?? 'none'}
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
                                            key={projectId ?? 'none'}
                                            sessionId={
                                                projectId || previewSession?.previewId || undefined
                                            }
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

                            {/* the Terminal stays mounted while added, so You and its text stay */}
                            {mobileAddedTabs.includes('shell') && (
                                <div
                                    className={
                                        shownMobileTab === 'shell'
                                            ? 'h-full min-h-0 flex flex-col'
                                            : 'hidden h-full min-h-0 flex flex-col'
                                    }
                                >
                                    <PanelErrorBoundary resetKey={projectId}>
                                        <TerminalWorkspace
                                            key={projectId ?? 'none'}
                                            previewSessionId={
                                                projectId || previewSession?.previewId
                                            }
                                            machineStatus={machine.status}
                                            onResume={handleResume}
                                            isResuming={machine.isResuming}
                                            isVisible={shownMobileTab === 'shell'}
                                            onAddToChat={handleMobileAddToChat}
                                        />
                                    </PanelErrorBoundary>
                                </div>
                            )}

                            {/* the Editor stays mounted while added, so unsaved text is kept */}
                            {mobileAddedTabs.includes('editor') && (
                                <div
                                    className={
                                        shownMobileTab === 'editor'
                                            ? 'h-full min-h-0 flex flex-col'
                                            : 'hidden h-full min-h-0 flex flex-col'
                                    }
                                >
                                    <PanelErrorBoundary resetKey={projectId}>
                                        <LazyEditorWorkspace
                                            key={projectId ?? 'none'}
                                            sessionId={
                                                projectId || previewSession?.previewId || undefined
                                            }
                                            request={mobileEditorRequest}
                                            isVisible={shownMobileTab === 'editor'}
                                            machineStatus={machine.status}
                                            onResume={handleResume}
                                            isResuming={machine.isResuming}
                                            onAddToChat={handleMobileAddToChat}
                                        />
                                    </PanelErrorBoundary>
                                </div>
                            )}

                            {shownMobileTab === 'artifacts' && (
                                <div className="h-full min-h-0 flex flex-col">
                                    <PanelErrorBoundary resetKey={projectId}>
                                        <ArtifactsWorkspace
                                            key={projectId ?? 'none'}
                                            sessionId={projectId || undefined}
                                            request={mobileArtifactRequest}
                                            onRequestApplied={onMobileArtifactRequestApplied}
                                            onAskAgent={handleAskAgent}
                                            isWorking={isGenerating || isApplyingEdit}
                                        />
                                    </PanelErrorBoundary>
                                </div>
                            )}

                            {shownMobileTab === 'pull_requests' && (
                                <div className="h-full min-h-0 flex flex-col">
                                    <PanelErrorBoundary resetKey={projectId}>
                                        <PullRequestsWorkspace
                                            key={projectId ?? 'none'}
                                            sessionId={
                                                projectId || previewSession?.previewId || undefined
                                            }
                                            branch={currentSession?.prBranch}
                                            onSendToChat={handleSendToChat}
                                        />
                                    </PanelErrorBoundary>
                                </div>
                            )}
                        </ComputerStreamProvider>
                    </div>

                    <MobileSessionActionsSheet
                        isOpen={isMobileActionsOpen}
                        onClose={() => setIsMobileActionsOpen(false)}
                        title={displayProjectName || 'New session'}
                        tag={sessionTag || null}
                        prLabel={mobilePrLabel}
                        onOpenPullRequest={handleOpenMobilePullRequest}
                        onCreatePullRequest={
                            mobilePushedBranch
                                ? () => void createMobilePullRequest.create()
                                : undefined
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
                        onReport={() => mobileMenu.openDialog('report')}
                        onStop={mobileMenu.canStop ? mobileMenu.stopSession : undefined}
                        stopError={mobileMenu.stopError}
                        onDelete={mobileMenu.sessionData ? mobileMenu.openDelete : undefined}
                    />
                    {mobileMenu.modals}
                    <ErrorAlert
                        message={sessionActionError}
                        onClear={() => setSessionActionError(null)}
                    />
                </div>
            )}

            {!isPhone && (
                <div className="hidden md:flex flex-col w-full h-full overflow-hidden relative bg-[#141414]">
                    {/* chat column (title, tag, ⋯ on top) | workspace column (tabs on top) */}
                    <div className="flex-1 flex w-full min-h-0 overflow-hidden relative">
                        <ChatSidebar
                            notice={promptNotice}
                            keepPlan={Boolean(currentSession?.freePlan)}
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
                                    onTogglePreview={togglePreviewPanel}
                                    sessionTag={sessionTag}
                                    onUnpin={onUnpin}
                                />
                            }
                            messages={messages}
                            onPromptSubmit={(prompt, options) => {
                                if (isOutOfCredits) return setShowOutOfCreditsModal(true)
                                void onPromptSubmit(prompt, options)
                            }}
                            onBack={handleTriggerExit}
                            isGenerating={isGenerating}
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
                            onTogglePreview={togglePreviewPanel}
                            activeVersionId={activeVersionId}
                            isAuthenticated={isAuthenticated}
                        />

                        {/* Resizer Handle */}
                        {!isChatSidebarCollapsed && !isPreviewPanelCollapsed && (
                            // P1-B: the gap before the workspace panel is the handle. MO11-B: its
                            // whole line turns light under the mouse, and a double click sets
                            // the split back to 45%
                            <div
                                onMouseDown={handleResizeMouseDown}
                                onDoubleClick={() => setChatWidth(undefined)}
                                data-testid="chat-resizer"
                                className="w-2 cursor-col-resize h-full flex items-stretch justify-center shrink-0 z-30 group select-none"
                                title="Drag to resize, double-click to reset"
                            >
                                <div className="my-3 w-px rounded-full bg-transparent group-hover:w-[2px] group-hover:bg-[#5A5A5E] group-active:w-[2px] group-active:bg-[#8E8D8C] transition-[background-color,width] duration-100" />
                            </div>
                        )}

                        {/* Fullscreen overlay to capture mouse movements smoothly during resizing */}
                        {isResizingChat && (
                            <div className="fixed inset-0 z-[9999] cursor-col-resize select-none bg-transparent" />
                        )}

                        {(!isPreviewPanelCollapsed || leavingPanelWidth !== null) && (
                            // WK2-B: the panel fades and moves 14 px in the 200 ms the chat
                            // takes to change its width
                            <div
                                key={panelKey}
                                ref={panelRef}
                                data-testid="workspace-panel-frame"
                                data-leaving={isPreviewPanelCollapsed ? 'true' : undefined}
                                className={cn(
                                    'flex min-w-0 min-h-0',
                                    isPreviewPanelCollapsed
                                        ? 'absolute inset-y-0 right-0 z-[25] pointer-events-none animate-workspace-panel-out'
                                        : 'flex-1 animate-workspace-panel-in'
                                )}
                                style={
                                    isPreviewPanelCollapsed && leavingPanelWidth !== null
                                        ? { width: leavingPanelWidth }
                                        : undefined
                                }
                            >
                                <PanelErrorBoundary resetKey={projectId} className="flex-1 min-w-0">
                                    {/* built again for each session: no tab keeps the state of the
                                    session open before */}
                                    <WorkspaceScreenMainContent
                                        key={projectId ?? 'none'}
                                        activeTab={activeTab}
                                        setActiveTab={setActiveTab}
                                        headerActions={
                                            <WorkspaceHeaderActions
                                                projectId={projectId}
                                                isPreviewCollapsed={isPreviewPanelCollapsed}
                                                onTogglePreview={togglePreviewPanel}
                                                part="status"
                                            />
                                        }
                                        isPreviewCollapsed={isPreviewPanelCollapsed}
                                        onTogglePreview={togglePreviewPanel}
                                        onOpenInNewTab={handleOpenInNewTab}
                                        onBack={handleTriggerExit}
                                        generatedFiles={activeFilesToDisplay}
                                        isGenerating={isGenerating}
                                        iframeRef={iframeRef}
                                        onIframeMessage={handleIframeMessage}
                                        showStructureOnly={showStructureOnly}
                                        projectName={projectName}
                                        projectId={projectId}
                                        hasPullRequest={hasPullRequest}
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
                                        onSendToChat={handleSendToChat}
                                        isChatCollapsed={isChatSidebarCollapsed}
                                    />
                                </PanelErrorBoundary>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Report on an error card in the chat opens this, with the error attached */}
            <ReportSessionDialog />

            {/* M2-A: a send at $0 or Add credits opens the card; closing it keeps the session */}
            <OutOfCreditsModal
                isOpen={showOutOfCreditsModal}
                onClose={() => setShowOutOfCreditsModal(false)}
                doneLabel="Back to session"
            />
        </div>
    )
}

export const OutputScreen = WorkspaceScreen
