import { Check, ChevronDown, Copy, ExternalLink, RotateCw } from 'lucide-react'
import React, { useEffect, useMemo, useState } from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'
import { WorkspaceSubBar, type SubBarStatus } from './WorkspaceSubBar'

import type { BrowserStep, MachineStatus } from '@/features/preview/api/workspace'

import { useAppStore } from '@/app/store'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { usePreviewPorts, previewUrlForPort } from '@/features/preview/hooks/usePreviewPorts'
import { useScreenFeed } from '@/features/preview/hooks/useScreenFeed'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { cn } from '@/shared/lib/utils'

export interface DesktopWorkspaceProps {
    sessionId?: string
    previewUrl?: string | null
    previewState?: string | null
    previewError?: any | null
    previewSessionError?: string | null
    isGenerating?: boolean
    projectType?: string
    projectId?: string
    iframeRef?: React.RefObject<HTMLIFrameElement | null>
    onMessage?: (e: MessageEvent) => void
    fullscreen?: boolean
    /** the tab is on screen: only then the live picture is watched */
    isVisible?: boolean
    /** the session's computer: off, starting, paused or ready */
    machineStatus?: MachineStatus
    onResume?: () => void
    isResuming?: boolean
    /** puts text in the session's prompt box ("Ask the agent to fix") */
    onAskAgent?: (text: string) => void
}

/** what the main view shows: the agent's browser, or the app on one port */
type ViewPick = 'browser' | number | null

const MAX_ERRORS_IN_PROMPT = 10

const segClass = (active: boolean) =>
    cn(
        'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none',
        active ? 'bg-[#2A2928] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

const timeAgo = (at?: number) =>
    typeof at === 'number' && at > 0 ? formatRelativeTime(new Date(at).toISOString()) : null

export const DesktopWorkspace: React.FC<DesktopWorkspaceProps> = ({
    sessionId,
    previewUrl,
    projectId,
    iframeRef,
    isVisible = true,
    machineStatus = 'none',
    onResume,
    isResuming = false,
    onAskAgent,
}) => {
    const effectiveSessionId = sessionId || projectId
    const desktopViewport = useAppStore((state) => state.desktopViewport)
    const setDesktopViewport = useAppStore((state) => state.setDesktopViewport)
    const previewPorts = usePreviewPorts(effectiveSessionId)
    const screen = useScreenFeed(effectiveSessionId, isVisible && machineStatus !== 'none')

    const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
    const [diagnosticsTab, setDiagnosticsTab] = useState<'console' | 'network'>('console')
    const [copied, setCopied] = useState(false)
    const [pick, setPick] = useState<ViewPick>(null)
    const [isPortMenuOpen, setIsPortMenuOpen] = useState(false)
    const [steps, setSteps] = useState<BrowserStep[]>([])
    // a step picked in the strip: its picture shows until it is picked again
    const [openStep, setOpenStep] = useState<{ id: string; src: string | null } | null>(null)

    useEffect(() => {
        if (!effectiveSessionId) return

        let isSubscribed = true
        sessionAPI
            .getSessionDesktopViewport(effectiveSessionId)
            .then((viewport) => {
                if (isSubscribed && viewport) {
                    setDesktopViewport(viewport)
                }
            })
            .catch(() => {
                // Intentionally swallowed: Initial viewport fetch fallback handled
            })

        return () => {
            isSubscribed = false
        }
    }, [effectiveSessionId, setDesktopViewport])

    // the strip of the agent's last steps: read when the tab shows and after each new step
    const stepKey = desktopViewport?.stepId ?? desktopViewport?.timestamp ?? null
    useEffect(() => {
        if (!effectiveSessionId || !isVisible) return
        let isCurrent = true
        workspaceAPI
            .getBrowserSteps(effectiveSessionId)
            .then((next) => {
                if (isCurrent) setSteps(next.slice(-10))
            })
            .catch((error: unknown) => {
                console.warn('[DesktopWorkspace] could not read the browser steps', error)
            })
        return () => {
            isCurrent = false
        }
    }, [effectiveSessionId, isVisible, stepKey])

    // the app's ports: from /preview-port, or the one preview link a preview session has
    const previewTargets = useMemo(() => {
        const ports = new Set<number>()
        if (previewPorts?.port) ports.add(previewPorts.port)
        for (const port of previewPorts?.ports ?? []) ports.add(port)
        if (typeof pick === 'number') ports.add(pick)
        if (effectiveSessionId && ports.size > 0) {
            return [...ports]
                .sort((a, b) => a - b)
                .map((port) => ({
                    port,
                    url: previewUrlForPort(
                        effectiveSessionId,
                        previewPorts?.previewUrl ?? previewUrl,
                        port
                    ),
                }))
        }
        return previewUrl ? [{ port: null as number | null, url: previewUrl }] : []
    }, [previewPorts, previewUrl, pick, effectiveSessionId])

    const isBrowsing = screen.status === 'live' && Boolean(screen.frame)
    const lastPicture = desktopViewport?.screenshot || null
    const hasBrowser = isBrowsing || Boolean(lastPicture)

    // the view: what the user picked, else the agent's browser when it has a picture, else
    // the app when it runs
    const pickedTarget =
        typeof pick === 'number' ? previewTargets.find((t) => t.port === pick) : undefined
    const previewTarget =
        pick === 'browser'
            ? undefined
            : (pickedTarget ??
              (pick === null &&
              !hasBrowser &&
              machineStatus !== 'paused' &&
              machineStatus !== 'starting'
                  ? previewTargets[0]
                  : undefined))
    const isPreview = Boolean(previewTarget)
    const isPaused = !isBrowsing && machineStatus === 'paused'
    const isStarting = !isBrowsing && machineStatus === 'starting'

    const browserUrl = desktopViewport?.url || ''
    const activeUrl = isPreview ? previewTarget!.url : browserUrl
    const lastPictureAgo = timeAgo(desktopViewport?.timestamp)

    const consoleErrors = desktopViewport?.consoleErrors || []
    const networkErrors = desktopViewport?.networkErrors || []
    const totalErrors = consoleErrors.length + networkErrors.length

    let status: SubBarStatus = 'off'
    let label = 'Off'
    if (isPreview) {
        status = 'live'
        label = 'Preview'
    } else if (isBrowsing) {
        status = 'live'
        label = 'Agent is browsing'
    } else if (isPaused) {
        label = 'Paused'
    } else if (isStarting) {
        status = 'waiting'
        label = 'Starting'
    } else if (lastPicture) {
        // CP3-B: the page's title goes in the bar, not on the picture
        label = desktopViewport?.title ? `Last picture · ${desktopViewport.title}` : 'Last picture'
    }

    const handleCopyUrl = async () => {
        if (!activeUrl) return
        try {
            await navigator.clipboard.writeText(activeUrl)
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
        } catch {
            // Intentionally swallowed: Clipboard copy fallback handled
        }
    }

    const handleOpenInNewTab = () => {
        if (activeUrl) window.open(activeUrl, '_blank', 'noopener,noreferrer')
    }

    const handleRefresh = () => {
        if (iframeRef?.current && previewTarget) {
            iframeRef.current.src = previewTarget.url
        }
    }

    const handlePickStep = (step: BrowserStep) => {
        if (openStep?.id === step.id) {
            setOpenStep(null)
            return
        }
        setOpenStep({ id: step.id, src: null })
        if (!effectiveSessionId) return
        workspaceAPI
            .getBrowserStepScreenshot(effectiveSessionId, step.id)
            .then((src) => {
                setOpenStep((prev) => (prev?.id === step.id ? { id: step.id, src } : prev))
            })
            .catch((error: unknown) => {
                console.warn('[DesktopWorkspace] could not read the step picture', error)
                setOpenStep((prev) => (prev?.id === step.id ? null : prev))
            })
    }

    const handleAskToFix = () => {
        if (!onAskAgent) return
        const lines = [...consoleErrors, ...networkErrors].slice(0, MAX_ERRORS_IN_PROMPT)
        const where = browserUrl ? ` on ${browserUrl}` : ''
        onAskAgent(`Fix these errors${where}:\n${lines.map((line) => `- ${line}`).join('\n')}`)
    }

    const portLabel = (port: number | null) => (port ? `:${port}` : 'App')
    const showSwitch = previewTargets.length > 0 && hasBrowser
    const shownPicture = openStep ? openStep.src : isBrowsing ? screen.frame!.src : lastPicture
    // SB1-C: paused, starting or nothing open is said once, by the screen; no bar over it
    const isStateScreen = !isPreview && (isPaused || isStarting || !(shownPicture || openStep))

    return (
        <div
            data-testid="desktop-workspace"
            className="flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--ws-bg,#191919)] text-[#EDEDEF] select-none font-sans overflow-hidden"
        >
            {!isStateScreen && (
                <WorkspaceSubBar status={status} label={label} className="z-20">
                    <span className="flex-1" />
                    {isPaused && lastPicture && lastPictureAgo && !isPreview ? (
                        <span className="text-[12px] text-[#8E8D8C] whitespace-nowrap">
                            Last picture {lastPictureAgo}
                        </span>
                    ) : (
                        activeUrl && (
                            <div className="min-w-0 flex items-center gap-1.5 text-[12px] text-[#8E8D8C]">
                                <span
                                    data-testid="desktop-address-bar"
                                    className="truncate select-text max-w-[320px]"
                                    title={activeUrl}
                                >
                                    {activeUrl}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleCopyUrl}
                                    className="p-1 rounded text-[#8E8D8C] hover:text-white hover:bg-white/5 transition-colors cursor-pointer shrink-0"
                                    title="Copy URL"
                                >
                                    {copied ? (
                                        <Check className="w-3 h-3 text-[#4ADE80]" />
                                    ) : (
                                        <Copy className="w-3 h-3" />
                                    )}
                                </button>
                            </div>
                        )
                    )}

                    <div className="flex items-center gap-1 shrink-0">
                        {totalErrors > 0 && !isPreview && (
                            <button
                                type="button"
                                onClick={() => setIsDiagnosticsOpen((prev) => !prev)}
                                className={cn(
                                    'px-1.5 py-0.5 rounded text-[12px] text-[#F87171] hover:bg-white/5 transition-colors cursor-pointer',
                                    isDiagnosticsOpen && 'bg-white/5'
                                )}
                                title="Console and network errors"
                            >
                                {totalErrors} {totalErrors === 1 ? 'error' : 'errors'}
                            </button>
                        )}

                        {showSwitch && (
                            <div
                                data-testid="computer-view-switch"
                                className="relative flex items-center bg-[#1E1E1E] p-0.5 rounded text-[11px]"
                            >
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPick('browser')
                                        setIsPortMenuOpen(false)
                                    }}
                                    className={segClass(!isPreview)}
                                >
                                    Browser
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (isPreview && previewTargets.length > 1) {
                                            setIsPortMenuOpen((open) => !open)
                                            return
                                        }
                                        setPick(previewTargets[0]?.port ?? null)
                                        setOpenStep(null)
                                    }}
                                    className={cn(
                                        segClass(isPreview),
                                        'inline-flex items-center gap-0.5'
                                    )}
                                >
                                    {portLabel(
                                        previewTarget?.port ?? previewTargets[0]?.port ?? null
                                    )}
                                    {previewTargets.length > 1 && (
                                        <ChevronDown className="w-3 h-3" />
                                    )}
                                </button>
                                {isPortMenuOpen && (
                                    <div
                                        role="menu"
                                        className="absolute right-0 top-full mt-1 min-w-[96px] bg-[#1A1A1C] border border-[#2A2A2D] rounded-lg shadow-2xl z-50 p-1 flex flex-col"
                                    >
                                        {previewTargets.map((target) => (
                                            <button
                                                key={target.port ?? 'app'}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                    setPick(target.port)
                                                    setIsPortMenuOpen(false)
                                                }}
                                                className="px-2 py-1 rounded-md text-left text-[12px] text-[#D6D5D4] hover:bg-[#252528] cursor-pointer"
                                            >
                                                {portLabel(target.port)}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {isPreview && (
                            <Tooltip content="Refresh" position="bottom" align="end">
                                <button
                                    type="button"
                                    onClick={handleRefresh}
                                    className="p-1.5 text-[#8E8D8C] hover:text-white rounded hover:bg-white/5 transition-colors cursor-pointer"
                                >
                                    <RotateCw className="w-3.5 h-3.5" />
                                </button>
                            </Tooltip>
                        )}

                        {activeUrl && (
                            <Tooltip content="Open in new tab" position="bottom" align="end">
                                <button
                                    type="button"
                                    onClick={handleOpenInNewTab}
                                    className="p-1.5 text-[#8E8D8C] hover:text-white rounded hover:bg-white/5 transition-colors cursor-pointer"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                            </Tooltip>
                        )}
                    </div>
                </WorkspaceSubBar>
            )}

            <div className="flex-1 relative min-h-0 bg-[var(--ws-bg,#191919)] flex flex-col items-center justify-center overflow-auto p-4">
                {isPreview ? (
                    <iframe
                        ref={iframeRef}
                        data-testid="desktop-preview-iframe"
                        src={previewTarget!.url}
                        className="w-full h-full border-0 bg-white rounded-md"
                        title="Computer Preview"
                    />
                ) : isPaused ? (
                    <div data-testid="desktop-paused" className="relative flex h-full w-full">
                        {lastPicture && (
                            <img
                                src={lastPicture}
                                alt=""
                                className="absolute inset-0 m-auto max-w-full max-h-full object-contain opacity-15 select-none"
                            />
                        )}
                        <WorkspaceEmptyState
                            art="paused"
                            title="The computer is paused"
                            className="bg-transparent relative"
                        >
                            {onResume && (
                                <button
                                    type="button"
                                    onClick={onResume}
                                    disabled={isResuming}
                                    className={cn(
                                        listActionButtonClass,
                                        'disabled:opacity-60 disabled:cursor-default'
                                    )}
                                >
                                    {isResuming ? 'Resuming…' : 'Resume'}
                                </button>
                            )}
                        </WorkspaceEmptyState>
                    </div>
                ) : isStarting ? (
                    <div data-testid="desktop-starting" className="flex h-full w-full">
                        <WorkspaceEmptyState
                            art="starting"
                            title="Starting the computer…"
                            className="bg-transparent"
                        />
                    </div>
                ) : shownPicture || openStep ? (
                    <div className="relative max-w-full max-h-full flex flex-col items-center justify-center">
                        <div className="relative border border-[#2B2A2D] rounded-lg shadow-2xl overflow-hidden bg-black max-w-full">
                            {shownPicture ? (
                                <img
                                    data-testid={
                                        isBrowsing && !openStep
                                            ? 'desktop-live-frame'
                                            : 'desktop-screenshot-image'
                                    }
                                    src={shownPicture}
                                    alt="The agent's browser"
                                    className="max-w-full h-auto max-h-[calc(100vh/var(--zoom)-220px)] object-contain block select-none"
                                />
                            ) : (
                                <div className="w-[480px] max-w-full aspect-[16/10] bg-[#1A1A1A] motion-safe:animate-pulse" />
                            )}
                        </div>
                    </div>
                ) : (
                    <div data-testid="desktop-empty-placeholder" className="flex h-full w-full">
                        {/* nothing open yet: the browser drawing and one title (D3-A) */}
                        <WorkspaceEmptyState
                            art="browser"
                            title="Nothing open yet"
                            className="bg-transparent"
                        />
                    </div>
                )}
            </div>

            {/* the agent's last steps: pick one to see its picture, pick it again for live */}
            {!isPreview && !isPaused && !isStarting && steps.length > 0 && (
                <div
                    data-testid="browser-steps"
                    className="shrink-0 flex items-center gap-1.5 px-3 py-2 border-t border-[#222225] overflow-x-auto no-scrollbar"
                >
                    {steps.map((step, index) => {
                        const isOpen = openStep?.id === step.id
                        const isLatest = !openStep && index === steps.length - 1
                        return (
                            <button
                                key={step.id}
                                type="button"
                                onClick={() => handlePickStep(step)}
                                aria-pressed={isOpen}
                                title={step.url || step.label}
                                className={cn(
                                    'shrink-0 max-w-[160px] truncate px-2 py-1 rounded-md text-[11.5px] transition-colors cursor-pointer outline-none',
                                    isOpen || isLatest
                                        ? 'bg-[#262626] text-[#EDEDEF]'
                                        : 'text-[#8E8D8C] hover:text-[#D6D5D4] hover:bg-white/[0.04]'
                                )}
                            >
                                {step.label || step.action}
                            </button>
                        )
                    })}
                </div>
            )}

            {totalErrors > 0 && isDiagnosticsOpen && !isPreview && (
                <div
                    data-testid="desktop-diagnostics-drawer"
                    className="h-44 border-t border-[#262626] bg-[var(--ws-bg,#191919)] flex flex-col shrink-0"
                >
                    <div className="h-9 px-3 flex items-center gap-3 text-[11.5px]">
                        <button
                            type="button"
                            onClick={() => setDiagnosticsTab('console')}
                            className={cn(
                                'transition-colors cursor-pointer',
                                diagnosticsTab === 'console'
                                    ? 'text-[#EDEDEF]'
                                    : 'text-[#8E8D8C] hover:text-white'
                            )}
                        >
                            Console {consoleErrors.length}
                        </button>
                        <button
                            type="button"
                            onClick={() => setDiagnosticsTab('network')}
                            className={cn(
                                'transition-colors cursor-pointer',
                                diagnosticsTab === 'network'
                                    ? 'text-[#EDEDEF]'
                                    : 'text-[#8E8D8C] hover:text-white'
                            )}
                        >
                            Network {networkErrors.length}
                        </button>
                        <span className="flex-1" />
                        {onAskAgent && (
                            <button
                                type="button"
                                onClick={handleAskToFix}
                                className="rounded-md border border-[#383736] px-2 py-0.5 text-[11.5px] font-medium text-[#D6D5C9] hover:bg-[#242323] transition-colors cursor-pointer"
                            >
                                Ask the agent to fix
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setIsDiagnosticsOpen(false)}
                            aria-label="Close errors"
                            className="text-[#71717A] hover:text-white p-1 rounded hover:bg-white/5 transition-colors cursor-pointer"
                        >
                            <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11.5px] leading-[1.6] select-text">
                        {(diagnosticsTab === 'console' ? consoleErrors : networkErrors).map(
                            (line, i) => (
                                <div key={i} className={cn('break-all', 'text-[#F87171]')}>
                                    {line}
                                </div>
                            )
                        )}
                        {(diagnosticsTab === 'console' ? consoleErrors : networkErrors).length ===
                            0 && <div className="text-[#71717A] py-1">None</div>}
                    </div>
                </div>
            )}
        </div>
    )
}
