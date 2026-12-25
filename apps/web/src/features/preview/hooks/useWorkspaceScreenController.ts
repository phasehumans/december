import React from 'react'

import type {
    GeneratedProjectFile,
    OutputOperation,
    PreviewRuntimeError,
    PreviewSessionStatus,
    PreviewTab,
} from '@/features/preview/types'

import { openChatDraft, useChatDraft } from '@/features/chat/lib/chatDraft'

interface UseWorkspaceScreenControllerArgs {
    /** the open session: its unsent text is kept under this id */
    sessionId?: string | null
    isGenerating: boolean
    generatedFiles?: Record<string, GeneratedProjectFile>
    activeGeneratedFilePath?: string | null
    generationPhase?: 'thinking' | 'building' | 'done' | null
    activeOperation?: OutputOperation | null
    onPromptSubmit: (prompt: string) => Promise<void> | void
    onRuntimeError?: (error: PreviewRuntimeError) => Promise<void> | void
    previewSession?: PreviewSessionStatus | null
}

export const useWorkspaceScreenController = ({
    sessionId,
    isGenerating,
    activeOperation,
    onPromptSubmit,
    onRuntimeError,
    previewSession,
}: UseWorkspaceScreenControllerArgs) => {
    const [activeTab, setActiveTab] = React.useState<PreviewTab>('preview')
    // the box text is in useChatDraft, so a key press does not re-render the workspace
    const setEditPrompt = useChatDraft((s) => s.setDraft)
    // a closed workspace leaves an empty box for the next one, as when it was state here
    React.useEffect(() => () => useChatDraft.getState().setDraft(''), [])
    // W4-A: the unsent text of this session comes back with it
    React.useEffect(() => (sessionId ? openChatDraft(sessionId) : undefined), [sessionId])
    const [isApplyingEdit, setIsApplyingEdit] = React.useState(false)
    const [isChatSidebarCollapsed, setIsChatSidebarCollapsed] = React.useState(false)
    const iframeRef = React.useRef<HTMLIFrameElement>(null)
    const hasSwitchedToCodeForBuildRef = React.useRef(false)

    React.useEffect(() => {
        if (!isGenerating) {
            setIsApplyingEdit(false)
            return
        }

        hasSwitchedToCodeForBuildRef.current = false
        setActiveTab((prev) => (activeOperation === 'build' || !activeOperation ? 'preview' : prev))
    }, [activeOperation, isGenerating])

    React.useEffect(() => {
        if (!isGenerating && previewSession?.backendStatus === 'ready') {
            setActiveTab('preview')
        }
    }, [isGenerating, previewSession?.backendStatus])

    const handleIframeMessage = React.useCallback(
        (event: MessageEvent) => {
            if (event.data?.type === 'runtime-error' && onRuntimeError) {
                void onRuntimeError({
                    message: event.data.message,
                    stack: event.data.stack,
                })
            }
        },
        [onRuntimeError]
    )

    const handleApplyEdit = React.useCallback(async () => {
        const nextPrompt = useChatDraft.getState().draft.trim()

        if (!nextPrompt) {
            return
        }

        setIsApplyingEdit(true)
        let didApply = false

        try {
            await Promise.resolve(onPromptSubmit(nextPrompt))
            didApply = true
        } finally {
            setIsApplyingEdit(false)

            if (didApply) {
                setEditPrompt('')
            }
        }
    }, [onPromptSubmit, setEditPrompt])

    const handleOpenInNewTab = () => {
        if (previewSession?.previewUrl) {
            window.open(previewSession.previewUrl, '_blank', 'noopener,noreferrer')
        }
    }

    const handleRefreshPreview = React.useCallback(() => {
        window.dispatchEvent(new CustomEvent('december-preview-refresh-triggered'))
        if (iframeRef.current) {
            try {
                if (iframeRef.current.contentWindow) {
                    iframeRef.current.contentWindow.location.reload()
                }
            } catch {
                if (iframeRef.current.src) {
                    const src = iframeRef.current.src
                    iframeRef.current.src = ''
                    iframeRef.current.src = src
                }
            }
        }
    }, [])

    return {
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
    }
}

export const useOutputScreenController = useWorkspaceScreenController
