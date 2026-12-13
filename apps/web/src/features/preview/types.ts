import type { PromptInputSubmitOptions } from '@/features/home/types'
import type { BackendProjectVersionSummary } from '@/features/sessions/api/session'
import type { RefObject } from 'react'

export type PreviewTab = 'preview' | 'code' | 'terminal'
export type GeneratedFileStatus = 'queued' | 'building' | 'done' | 'error'
export type OutputOperation = 'build' | 'edit' | 'fix'
export type PreviewRuntimeLifecycleState =
    | 'WaitingForRunnableVersion'
    | 'Bootstrapping'
    | 'Installing'
    | 'Starting'
    | 'Healthy'
    | 'Rebuilding'
    | 'Failed'
    | 'Stopped'
export type PreviewRuntimeBackendStatus = 'ready' | 'rebuilding' | 'failed'
export type PreviewRuntimeErrorClass =
    | 'temporary_partial_generation'
    | 'stable_compile_runtime'
    | 'dependency_install'
    | 'infra_runtime'

export interface GeneratedCode {
    html: string
    css: string
    js: string
}

export interface PreviewRuntimeError {
    message: string
    stack?: string | null
}

export interface PreviewSessionError {
    class: PreviewRuntimeErrorClass
    code: string
    message: string
    detail?: string | null
    retryable: boolean
}

export interface PreviewSessionStatus {
    previewId: string
    projectId: string
    state: PreviewRuntimeLifecycleState
    backendStatus: PreviewRuntimeBackendStatus
    currentVersion?: string | null
    healthyVersion?: string | null
    previewUrl?: string | null
    lastError?: PreviewSessionError | null
    updatedAt: string
}

export interface GeneratedProjectFile {
    path: string
    content: string
    status: GeneratedFileStatus
    purpose?: string
    generator?: string
}

export interface WorkspaceScreenProps {
    onBack?: (options?: { replace?: boolean }) => void
    /** the options are what the session prompt box shows: speed, plan first, skills */
    onPromptSubmit: (prompt: string, options?: PromptInputSubmitOptions) => Promise<void> | void
    onRuntimeError?: (error: PreviewRuntimeError) => Promise<void> | void
    showStructureOnly?: boolean
    onSelectVersion?: (versionId: string) => void
    onOpenFile?: (path: string) => void
}

export type OutputScreenProps = WorkspaceScreenProps

export interface WorkspaceHeaderProps {
    activeTab: PreviewTab
    setActiveTab: (tab: PreviewTab) => void
    isSidebarCollapsed: boolean
    onToggleSidebar: () => void
    isPreviewCollapsed?: boolean
    onTogglePreview?: () => void
    onOpenNewTab: () => void
    projectName?: string | null
    projectId?: string | null
    versions?: BackendProjectVersionSummary[]
    activeVersionId?: string | null
    isVersionLoading?: boolean
    onSelectVersion?: (versionId: string) => void
    onRefresh?: () => void
    sessionTag?: string | null
    /** set when the session is pinned: the header shows a pin after the title that unpins */
    onUnpin?: () => void
}

export type OutputHeaderProps = WorkspaceHeaderProps

export interface PreviewAreaProps {
    isGenerating: boolean
    onMessage: (event: MessageEvent) => void
    iframeRef: RefObject<HTMLIFrameElement>
    fullscreen?: boolean
    showStructureOnly?: boolean
    previewUrl?: string | null
    previewState?: PreviewRuntimeLifecycleState | null
    previewError?: PreviewSessionError | null
    previewSessionError?: string | null
    projectType?: 'generated' | 'github' | 'zip'
    projectId?: string | null
}

export interface PreviewWindowProps {
    code: string
    status: 'thinking' | 'done' | 'error'
    isSidebarCollapsed: boolean
    onToggleSidebar: () => void
}

/** the ports of the session's app (GET /session/:id/preview-port, PreviewPortDetected) */
export interface PreviewPorts {
    sessionId: string
    port: number | null
    ports: number[]
    previewUrl: string | null
}

export interface BrowserViewportData {
    url?: string
    title?: string
    action?: string
    screenshot?: string
    screenshotPath?: string
    consoleErrors?: string[]
    networkErrors?: string[]
    timestamp?: number
    /** the browser step this picture belongs to (GET /session/:id/browser-steps) */
    stepId?: string
    /** the step in a few words: "Opened /login" */
    label?: string
}
