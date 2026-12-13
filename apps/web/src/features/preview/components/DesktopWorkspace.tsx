import { Check, ChevronDown, Copy, ExternalLink, RotateCw } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { ComputerMenu, type ComputerMenuRow } from './computer/ComputerMenu'
import {
    ComputerCaption,
    ComputerNote,
    ComputerPointerMark,
    ComputerPresencePill,
    ComputerStartScreen,
    ComputerStateBox,
    ComputerStepScrub,
    ComputerStepsButton,
    ComputerTakeOver,
    computerWallpaperButtonClass,
    computerWallpaperErrorClass,
    ComputerStepStrip,
    SelectAreaLayer,
} from './computer/ComputerParts'
import { WorkspaceEmptyState } from './WorkspaceEmptyState'
import { WorkspaceSubBar, type SubBarStatus } from './WorkspaceSubBar'

import type { BrowserStep, MachineStatus } from '@/features/preview/api/workspace'

import { useAppStore } from '@/app/store'
import { SCREEN_AREA_TEXT, requestAddToPrompt } from '@/features/chat/lib/promptRequest'
import { screenAPI } from '@/features/preview/api/screen'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import {
    useComputerScreen,
    useComputerScreenState,
    useControlKeys,
} from '@/features/preview/hooks/useComputerScreen'
import { useIsLandscapePhone, usePinchZoom } from '@/features/preview/hooks/usePinchZoom'
import { usePreviewPorts, previewUrlForPort } from '@/features/preview/hooks/usePreviewPorts'
import { useScreenFeed } from '@/features/preview/hooks/useScreenFeed'
import { sendScreenSize, useScreenFit } from '@/features/preview/hooks/useScreenFit'
import { readStepPicture, useStepPictures } from '@/features/preview/hooks/useStepPictures'
import { onComputerPortRequest } from '@/features/preview/lib/computerPortRequest'
import {
    SCREEN_FILE_MAX_BYTES,
    SCREEN_FILE_MAX_MB,
    SCREEN_SIZE_PRESETS,
    fitScreen,
    onComputerStepRequest,
    pointerPlace,
    screenArea,
    screenPicture,
    takeComputerStepRequest,
    updateComputerScreen,
} from '@/features/preview/lib/computerScreen'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { useIsPhone } from '@/shared/lib/useIsPhone'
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
    /** RC8-A: the tab alone in its own browser tab (/sessions/:id/computer) */
    popout?: boolean
}

/** what the main view shows: the agent's computer, or the app on one port */
type ViewPick = 'browser' | number | null

/**
 * what the tab shows: the app's port, a state screen, or the real screen (live, lost). ended:
 * the sandbox is gone, the last pictures stay (DT14-A)
 */
type ComputerView =
    | 'preview'
    | 'paused'
    | 'machine-starting'
    | 'screen-starting'
    | 'sleeping'
    | 'live'
    | 'lost'
    | 'off'
    | 'ended'

const MAX_ERRORS_IN_PROMPT = 10
const STRIP_STEPS = 10
/** CT4-B: the scrub line moves through every step the server keeps */
const ALL_STEPS = 300
const NOTE_MS = 3000
/** CT2-B: the caption fades this long after a step */
const CAPTION_MS = 3000
const CONTROL_HINT = 'Keys go to the computer · Esc twice to leave'

const segClass = (active: boolean) =>
    cn(
        'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none',
        active ? 'bg-[#2A2928] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

const iconButtonClass =
    'p-1.5 text-[#8E8D8C] hover:text-white rounded hover:bg-white/5 transition-colors cursor-pointer'

const timeAgo = (at?: number) =>
    typeof at === 'number' && at > 0 ? formatRelativeTime(new Date(at).toISOString()) : null

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

/** keys typed in a field, or on the screen the user controls, are not the tab's */
const isOwnKeyTarget = (target: EventTarget | null) => {
    const element = target as HTMLElement | null
    if (!element || typeof element.closest !== 'function') return false
    return Boolean(
        element.isContentEditable ||
        element.closest('input, textarea, select, [data-control="user"], [role="menu"]')
    )
}

/** the size of an element, read again when it changes */
const useElementSize = (element: HTMLElement | null) => {
    const [size, setSize] = useState({ width: 0, height: 0 })
    useEffect(() => {
        if (!element) return
        const read = (width: number, height: number) =>
            setSize((prev) =>
                prev.width === width && prev.height === height ? prev : { width, height }
            )
        const rect = element.getBoundingClientRect()
        read(rect.width, rect.height)
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect
            if (box) read(box.width, box.height)
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [element])
    return size
}

export const DesktopWorkspace: React.FC<DesktopWorkspaceProps> = ({
    sessionId,
    previewUrl,
    projectId,
    iframeRef,
    isGenerating = false,
    isVisible = true,
    machineStatus = 'none' as MachineStatus,
    onResume,
    isResuming = false,
    onAskAgent,
    popout = false,
}) => {
    const effectiveSessionId = sessionId || projectId
    // the chat's prompt box knows the session by its own id
    const promptSessionId = projectId || sessionId
    const desktopViewport = useAppStore((state) => state.desktopViewport)
    const setDesktopViewport = useAppStore((state) => state.setDesktopViewport)
    const previewPorts = usePreviewPorts(effectiveSessionId)
    const isPhone = useIsPhone()
    const isLandscapePhone = useIsLandscapePhone()
    // CU10-A: a phone only watches
    const watchOnly = isPhone || isLandscapePhone
    const screen = useComputerScreenState(effectiveSessionId)

    const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
    const [diagnosticsTab, setDiagnosticsTab] = useState<'console' | 'network'>('console')
    const [copied, setCopied] = useState(false)
    const [pick, setPick] = useState<ViewPick>(null)
    // TM4 + TM3-B: a localhost:port link or "Open in Computer" in the Terminal shows that port
    useEffect(() => onComputerPortRequest((port) => setPick(port)), [])
    const [isPortMenuOpen, setIsPortMenuOpen] = useState(false)
    // every step the server keeps (CT4-B); the strip shows 10 of them
    const [allSteps, setAllSteps] = useState<BrowserStep[]>([])
    // a step picked in the strip: its picture shows until it is picked again
    const [openStep, setOpenStep] = useState<{ id: string; src: string | null } | null>(null)
    // CT3-B: the strip is folded under an "N steps" button
    const [isStripOpen, setIsStripOpen] = useState(false)
    // DT6-A, SZ2-B: Fit (the screen takes the tab's shape, SZ1-C), or real pixels in ⋯
    const [scale, setScale] = useState<'fit' | 'real'>('fit')
    // SZ3-C: the browser's full screen on this tab alone
    const [root, setRoot] = useState<HTMLDivElement | null>(null)
    const [isFullScreen, setIsFullScreen] = useState(false)
    const [stage, setStage] = useState<HTMLDivElement | null>(null)
    const [vncBox, setVncBox] = useState<HTMLDivElement | null>(null)
    const [screenFrame, setScreenFrame] = useState<HTMLDivElement | null>(null)
    const [isSelecting, setIsSelecting] = useState(false)
    const [isCropping, setIsCropping] = useState(false)
    const [isDragOver, setIsDragOver] = useState(false)
    const [uploading, setUploading] = useState(0)
    const [note, setNote] = useState<{ text: string; tone: 'blue' | 'plain' } | null>(null)
    const stageSize = useElementSize(stage)

    const showNote = useCallback((text: string, tone: 'blue' | 'plain' = 'plain') => {
        setNote({ text, tone })
    }, [])
    useEffect(() => {
        if (!note) return
        const timer = setTimeout(() => setNote(null), NOTE_MS)
        return () => clearTimeout(timer)
    }, [note])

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
    const stepKey = `${desktopViewport?.stepId ?? desktopViewport?.timestamp ?? ''}:${
        screen.pointer?.stepId ?? ''
    }`
    useEffect(() => {
        if (!effectiveSessionId || !isVisible) return
        let isCurrent = true
        workspaceAPI
            .getBrowserSteps(effectiveSessionId, ALL_STEPS)
            .then((next) => {
                if (isCurrent) setAllSteps(next)
            })
            .catch((error: unknown) => {
                console.warn('[DesktopWorkspace] could not read the browser steps', error)
            })
        return () => {
            isCurrent = false
        }
    }, [effectiveSessionId, isVisible, stepKey])
    const openIndex = openStep ? allSteps.findIndex((step) => step.id === openStep.id) : -1
    // the strip: the last 10 steps, or the 10 up to the step the scrub line is on
    const stripEnd =
        openIndex >= 0 && openIndex < allSteps.length - STRIP_STEPS
            ? Math.max(openIndex + 1, STRIP_STEPS)
            : allSteps.length
    const steps = useMemo(
        () => allSteps.slice(Math.max(0, stripEnd - STRIP_STEPS), stripEnd),
        [allSteps, stripEnd]
    )
    const stepPictures = useStepPictures(effectiveSessionId, steps)

    // DT10-A: an asleep screen shows the picture the server kept when it went to sleep
    const [sleepPicture, setSleepPicture] = useState<string | null>(null)
    useEffect(() => {
        const stepId = screen.sleepStepId
        if (!effectiveSessionId || !stepId) {
            setSleepPicture(null)
            return
        }
        let isCurrent = true
        void readStepPicture(effectiveSessionId, stepId).then((src) => {
            if (isCurrent) setSleepPicture(src)
        })
        return () => {
            isCurrent = false
        }
    }, [effectiveSessionId, screen.sleepStepId])

    const showStep = useCallback(
        (stepId: string) => {
            setOpenStep({ id: stepId, src: null })
            if (!effectiveSessionId) return
            void readStepPicture(effectiveSessionId, stepId).then((src) => {
                setOpenStep((prev) => {
                    if (prev?.id !== stepId) return prev
                    return src ? { id: stepId, src } : null
                })
            })
        },
        [effectiveSessionId]
    )

    // a chat step row asks to open the Computer on its step (task J, DT4-A); the strip opens
    // with it, so the scrub line and Live are there
    useEffect(() => {
        if (!effectiveSessionId) return
        const take = () => {
            const stepId = takeComputerStepRequest(effectiveSessionId)
            if (!stepId) return
            showStep(stepId)
            setIsStripOpen(true)
        }
        take()
        return onComputerStepRequest(take)
    }, [effectiveSessionId, showStep])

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

    const isReady = machineStatus === 'ready'
    const lastPicture = screen.lastPicture || desktopViewport?.screenshot || null
    // the real screen runs, starts or sleeps: it is the Computer's main view
    const hasScreen =
        isReady &&
        (screen.status === 'live' ||
            screen.status === 'starting' ||
            screen.status === 'sleeping' ||
            (screen.status === 'unknown' && isVisible))
    // the old picture feed of the agent's browser, while the real screen is off
    const feed = useScreenFeed(effectiveSessionId, isVisible && isReady && screen.status === 'off')
    const isFeedLive = feed.status === 'live' && Boolean(feed.frame)
    const hasBrowser = hasScreen || isFeedLive || Boolean(lastPicture)

    // the view: what the user picked, else the computer when it has something, else the app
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

    const hasControl = screen.control === 'user' && !watchOnly
    const watch = isVisible && !isPreview && stageSize.width > 0 && stageSize.height > 0
    const computer = useComputerScreen({
        sessionId: effectiveSessionId,
        screen,
        machineStatus,
        active: isVisible,
        // the tab starts an off screen by itself (once per visit); the mini window never
        autoStart: true,
        watch,
        container: vncBox,
        viewOnly: !hasControl,
        scale: watchOnly ? 'fit' : scale,
        isPhone: watchOnly,
    })

    let view: ComputerView
    if (isPreview) view = 'preview'
    else if (machineStatus === 'paused') view = 'paused'
    else if (machineStatus === 'starting') view = 'machine-starting'
    else if (!isReady) view = 'ended'
    else if (screen.status === 'starting') view = 'screen-starting'
    else if (screen.status === 'sleeping') view = 'sleeping'
    else if (screen.status === 'off') view = 'off'
    else if (computer.connection === 'lost') view = 'lost'
    else view = 'live'

    const isStream = view === 'live' || view === 'lost'
    const isConnected = view === 'live' && computer.connection === 'connected'
    const canAct = isConnected && !watchOnly

    // DT2-B: the agent uses the screen (a step in the last 20 s, or its turn runs)
    const agent = useAgentOnScreen(effectiveSessionId, isGenerating)
    const pointer = screen.pointer

    // SZ1-C: the screen takes the tab's shape, unless the user picked a size (Q1)
    const isUserSize = screen.size?.source === 'user'
    const screenFit = useScreenFit({
        sessionId: effectiveSessionId,
        enabled: isConnected && isVisible && !watchOnly,
        stage: stageSize,
        current: computer.screenSize,
        pickedByUser: isUserSize,
    })

    // SZ3-C: full screen on this tab alone; Esc (the browser's own) leaves
    useEffect(() => {
        if (!root || typeof document === 'undefined') return
        const read = () => setIsFullScreen(document.fullscreenElement === root)
        read()
        document.addEventListener('fullscreenchange', read)
        return () => document.removeEventListener('fullscreenchange', read)
    }, [root])
    const toggleFullScreen = useCallback(() => {
        if (!root) return
        if (document.fullscreenElement === root) {
            void document.exitFullscreen?.()
            return
        }
        const request = root.requestFullscreen?.()
        request?.catch((error: unknown) => {
            console.warn('[computer] full screen refused', error)
        })
    }, [root])

    // CT2-B: the step's words at the bottom of the screen, 3 s after each new step (not the
    // step the tab opened on)
    const firstStepIdRef = React.useRef(pointer?.stepId ?? null)
    const [captionStepId, setCaptionStepId] = useState<string | null>(null)
    const pointerStepId = pointer?.stepId ?? null
    useEffect(() => {
        if (!pointerStepId || pointerStepId === firstStepIdRef.current) return
        firstStepIdRef.current = null
        setCaptionStepId(pointerStepId)
        const timer = setTimeout(() => setCaptionStepId(null), CAPTION_MS)
        return () => clearTimeout(timer)
    }, [pointerStepId])
    const pointerIndex = pointer ? allSteps.findIndex((step) => step.id === pointer.stepId) : -1
    const captionText = pointer?.label
        ? pointerIndex >= 0
            ? `${pointer.label} · step ${pointerIndex + 1}`
            : pointer.label
        : ''

    // CT3-B / CT4-B: Esc closes the strip; the arrow keys move one step
    const closeStrip = useCallback(() => {
        setIsStripOpen(false)
        setOpenStep(null)
    }, [])
    const stripKeys = isStripOpen && !watchOnly
    useEffect(() => {
        if (!stripKeys) return
        const onKey = (event: KeyboardEvent) => {
            if (event.defaultPrevented || isOwnKeyTarget(event.target)) return
            if (event.key === 'Escape') {
                event.preventDefault()
                closeStrip()
                return
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            if (allSteps.length === 0) return
            event.preventDefault()
            const at = openIndex >= 0 ? openIndex : allSteps.length
            const next = event.key === 'ArrowLeft' ? Math.max(0, at - 1) : at + 1
            if (next >= allSteps.length) setOpenStep(null)
            else showStep(allSteps[next]!.id)
        }
        // before the workspace's own Esc (Focus), which listens on window
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [stripKeys, allSteps, openIndex, showStep, closeStrip])

    // DT7-A: the hint when control starts
    useEffect(() => {
        if (hasControl) showNote(CONTROL_HINT, 'blue')
    }, [hasControl, showNote])
    useControlKeys({
        active: hasControl && isConnected,
        element: screenFrame,
        onEscTwice: () => void computer.setControl('agent'),
        onPaste: (text) => {
            computer.pasteText(text)
        },
    })
    const zoom = usePinchZoom(watchOnly && isStream)

    const browserUrl = desktopViewport?.url || ''
    const activeUrl = isPreview ? previewTarget!.url : browserUrl
    const lastPictureAgo = timeAgo(desktopViewport?.timestamp)

    const consoleErrors = desktopViewport?.consoleErrors || []
    const networkErrors = desktopViewport?.networkErrors || []
    const totalErrors = consoleErrors.length + networkErrors.length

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
        showStep(step.id)
    }

    const handleAskToFix = () => {
        if (!onAskAgent) return
        const lines = [...consoleErrors, ...networkErrors].slice(0, MAX_ERRORS_IN_PROMPT)
        const where = browserUrl ? ` on ${browserUrl}` : ''
        onAskAgent(`Fix these errors${where}:\n${lines.map((line) => `- ${line}`).join('\n')}`)
    }

    /** RC12-A: the dragged box as a picture in the prompt box */
    const handleSelectDone = async (drag: { x1: number; y1: number; x2: number; y2: number }) => {
        const canvas = computer.canvas()
        const shown = vncBox?.getBoundingClientRect()
        const area = shown
            ? screenArea(drag, { width: shown.width, height: shown.height }, computer.screenSize)
            : null
        if (!canvas || !area || !promptSessionId) {
            setIsSelecting(false)
            return
        }
        setIsCropping(true)
        try {
            const file = await screenPicture.crop(canvas, area)
            if (!requestAddToPrompt(promptSessionId, file, SCREEN_AREA_TEXT)) {
                showNote('Open the chat to add it.')
            }
        } catch (error) {
            showNote(errorText(error, 'Could not cut the picture'))
        } finally {
            setIsCropping(false)
            setIsSelecting(false)
        }
    }

    /** RC5-A: files dropped on the screen go to its Desktop */
    const handleDrop = async (event: React.DragEvent) => {
        setIsDragOver(false)
        const files = Array.from<File>(event.dataTransfer?.files ?? [])
        if (files.length === 0 || !effectiveSessionId) return
        event.preventDefault()
        for (const file of files) {
            if (file.size > SCREEN_FILE_MAX_BYTES) {
                showNote(`${file.name} is over ${SCREEN_FILE_MAX_MB} MB.`)
                continue
            }
            setUploading((count) => count + 1)
            try {
                await screenAPI.putFile(effectiveSessionId, file)
            } catch (error) {
                showNote(errorText(error, `Could not put ${file.name} on the Desktop`))
            } finally {
                setUploading((count) => count - 1)
            }
        }
    }
    const canDrop = canAct && Boolean(effectiveSessionId)
    const isFileDrag = (event: React.DragEvent) =>
        Array.from(event.dataTransfer?.types ?? []).includes('Files')

    const runAction = useCallback(
        async (work: () => Promise<unknown>, fallback: string, done?: string) => {
            try {
                await work()
                if (done) showNote(done)
            } catch (error) {
                showNote(errorText(error, fallback))
            }
        },
        [showNote]
    )

    // DT11-A, DT12-A, CT1-B: the ⋯ menu
    const menuGroups: ComputerMenuRow[][] = []
    if (effectiveSessionId && isReady) {
        const sid = effectiveSessionId
        if (screen.status === 'off' || screen.status === 'sleeping') {
            menuGroups.push([
                {
                    id: 'start',
                    label: screen.status === 'sleeping' ? 'Wake' : 'Start screen',
                    onClick: () => void computer.start(),
                },
            ])
        }
        // DT6-A Fit / 100%, SZ3-C Full screen, RC8-A Pop out
        if (isStream && !watchOnly) {
            const viewRows: ComputerMenuRow[] = (['fit', 'real'] as const).map((option) => ({
                id: `scale-${option}`,
                label: option === 'fit' ? 'Fit' : '100%',
                checked: scale === option,
                onClick: () => setScale(option),
            }))
            viewRows.push({
                id: 'full-screen',
                label: isFullScreen ? 'Leave full screen' : 'Full screen',
                onClick: toggleFullScreen,
            })
            if (!popout) {
                viewRows.push({
                    id: 'pop-out',
                    label: 'Pop out',
                    onClick: () =>
                        void window.open(
                            `/sessions/${encodeURIComponent(sid)}/computer`,
                            '_blank',
                            'noopener'
                        ),
                })
            }
            menuGroups.push(viewRows)
        }
        // SZ1-C + Q1: the tab's shape, or a fixed size that stays until Fit the tab
        if (canAct) {
            const { width, height } = computer.screenSize
            menuGroups.push([
                {
                    id: 'screen-size',
                    label: 'Screen size',
                    children: [
                        {
                            id: 'size-fit',
                            label: 'Fit the tab',
                            checked: !isUserSize,
                            onClick: () =>
                                void runAction(
                                    () => screenFit.fitNow(),
                                    'Could not change the screen size'
                                ),
                        },
                        ...SCREEN_SIZE_PRESETS.map((preset) => ({
                            id: `size-${preset.width}x${preset.height}`,
                            label: `${preset.width} x ${preset.height}`,
                            checked:
                                isUserSize && width === preset.width && height === preset.height,
                            onClick: () =>
                                void runAction(
                                    () => sendScreenSize(sid, { ...preset, source: 'user' }),
                                    'Could not change the screen size'
                                ),
                        })),
                    ],
                },
            ])
        }
        const look: ComputerMenuRow[] = []
        if (canAct && !popout) {
            look.push({
                id: 'select',
                label: 'Select area',
                onClick: () => {
                    closeStrip()
                    setIsSelecting(true)
                },
            })
        }
        if (isConnected) {
            look.push(
                {
                    id: 'screenshot',
                    label: 'Screenshot to Artifacts',
                    onClick: () =>
                        void runAction(
                            () => screenAPI.screenshot(sid),
                            'Could not save the screenshot',
                            'Saved to Artifacts'
                        ),
                },
                {
                    id: 'clipboard',
                    label: 'Copy from computer',
                    onClick: () =>
                        void runAction(
                            async () => {
                                const text = await screenAPI.clipboard(sid)
                                await navigator.clipboard.writeText(text)
                            },
                            'Could not copy',
                            'Copied'
                        ),
                }
            )
        }
        menuGroups.push(look)
        menuGroups.push([{ id: 'downloads', label: 'Downloads', opensDownloads: true }])
        // CT6-C: the app in the screen's Chromium
        if (isConnected) {
            menuGroups.push(
                previewTargets
                    .filter((target): target is { port: number; url: string } =>
                        Boolean(target.port)
                    )
                    .map((target) => ({
                        id: `open-${target.port}`,
                        label: `Open :${target.port} in the desktop`,
                        onClick: () =>
                            void runAction(async () => {
                                await screenAPI.openPort(sid, target.port)
                                setPick('browser')
                            }, `Could not open :${target.port}`),
                    }))
            )
        }
        if (isStream) {
            menuGroups.push([
                {
                    id: 'restart-chromium',
                    label: 'Restart Chromium',
                    onClick: () =>
                        void runAction(
                            () => screenAPI.restart(sid, 'chromium'),
                            'Could not restart Chromium'
                        ),
                },
                {
                    id: 'restart-screen',
                    label: 'Restart screen',
                    onClick: () =>
                        void runAction(async () => {
                            await screenAPI.restart(sid, 'screen')
                            updateComputerScreen(sid, { status: 'starting', step: null })
                        }, 'Could not restart the screen'),
                },
            ])
        }
    }

    // CT6-C: Desktop | App :3000
    const portLabel = (port: number | null) => (port ? `App :${port}` : 'App')
    // the switch also leads back from the app to Start screen
    const showSwitch = previewTargets.length > 0 && (hasBrowser || isReady)
    const stillPicture = isFeedLive ? feed.frame!.src : lastPicture
    const shownPicture = openStep ? openStep.src : stillPicture
    const hasStartFailure = Boolean(screen.startError || computer.startError)
    // an off screen of a running computer shows the December wallpaper, not the last picture,
    // while it starts by itself or when the start failed
    const isOffWallpaper =
        view === 'off' && !openStep && (computer.isStartPending || hasStartFailure || !shownPicture)
    const isAsleepWallpaper = view === 'sleeping' && !sleepPicture && !lastPicture
    // SB1-C: paused, starting, asleep or nothing open is said once, by the screen; no bar
    const isStateScreen =
        isOffWallpaper ||
        view === 'paused' ||
        view === 'machine-starting' ||
        view === 'screen-starting' ||
        view === 'sleeping' ||
        ((view === 'off' || view === 'ended') && !(shownPicture || openStep))

    let status: SubBarStatus = 'off'
    let label = 'Off'
    if (view === 'preview') {
        status = 'live'
        label = 'Preview'
    } else if (view === 'live') {
        if (hasControl) {
            status = 'control'
            label = 'You have control'
        } else if (computer.connection !== 'connected') {
            status = 'waiting'
            label = 'Connecting'
        } else {
            status = 'live'
            // CT1-B: the last step's words while the agent works
            label =
                agent.onScreen && pointer?.label
                    ? pointer.label
                    : isGenerating
                      ? 'Agent is using the computer'
                      : 'Live'
        }
    } else if (view === 'lost') {
        status = 'error'
        label = 'Connection lost'
    } else if (view === 'off' && isFeedLive) {
        status = 'live'
        label = 'Agent is browsing'
    } else if (lastPicture) {
        // CP3-B: the page's title goes in the bar, not on the picture
        label = desktopViewport?.title ? `Last picture · ${desktopViewport.title}` : 'Last picture'
    }
    // CT4-B: a step picture in the scrub line says which
    if (openStep && openIndex >= 0 && view !== 'preview') {
        status = 'off'
        label = `Step ${openIndex + 1} of ${allSteps.length}`
    }
    // CT1-B: the screen's Chromium page when known, else nothing
    const address = isStream ? browserUrl || desktopViewport?.title || '' : activeUrl

    // SZ2-B: the screen fills the stage edge to edge; a phone keeps its margin (Q3)
    const hasMargin = watchOnly && !isLandscapePhone
    const box =
        !watchOnly && scale === 'real'
            ? computer.screenSize
            : fitScreen(
                  {
                      width: Math.max(0, stageSize.width - (hasMargin ? 32 : 0)),
                      height: Math.max(0, stageSize.height - (hasMargin ? 32 : 0)),
                  },
                  computer.screenSize
              )
    const pointerShown = isConnected && !hasControl && !openStep
    const hasPointerPlace = Boolean(pointerPlace(pointer, computer.screenSize))
    // CT5-B: an idle screen offers Take over on hover; never while the agent works
    const canTakeOver =
        isConnected &&
        !watchOnly &&
        !hasControl &&
        !openStep &&
        !isSelecting &&
        !isStripOpen &&
        !agent.onScreen &&
        !isGenerating

    const renderStream = () => (
        <div
            ref={setScreenFrame}
            data-testid="computer-screen"
            data-control={hasControl ? 'user' : 'agent'}
            className={cn(
                'relative shrink-0 m-auto bg-black overflow-hidden',
                hasMargin && 'rounded-[3px]',
                hasControl && 'outline outline-2 -outline-offset-2 outline-[#87B2F4]'
            )}
            style={{ width: box.width, height: box.height }}
            onDragOver={(event) => {
                if (!canDrop || !isFileDrag(event)) return
                event.preventDefault()
                setIsDragOver(true)
            }}
            onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setIsDragOver(false)
                }
            }}
            onDrop={(event) => {
                if (!canDrop) return
                void handleDrop(event)
            }}
            {...zoom.handlers}
        >
            <div className="absolute inset-0" style={zoom.style}>
                <div
                    ref={setVncBox}
                    data-testid="computer-vnc"
                    className={cn('absolute inset-0', openStep && 'invisible')}
                />
                {!isConnected && lastPicture && !openStep && (
                    <img
                        src={lastPicture}
                        alt=""
                        className="absolute inset-0 h-full w-full object-contain opacity-40 select-none"
                    />
                )}
                {/* RC2-A: the arrow with its "December" pill; no place yet: the pill alone */}
                {pointerShown && hasPointerPlace && (
                    <ComputerPointerMark pointer={pointer} screenSize={computer.screenSize} />
                )}
            </div>
            {pointerShown && !hasPointerPlace && agent.onScreen && <ComputerPresencePill />}
            {pointerShown && captionText && !watchOnly && (
                <ComputerCaption text={captionText} isShown={captionStepId === pointerStepId} />
            )}
            {canTakeOver && (
                <ComputerTakeOver
                    isBusy={computer.isControlPending}
                    onTakeOver={() => void computer.setControl('user')}
                />
            )}
            {openStep && (
                <div className="absolute inset-0 bg-black">
                    {openStep.src ? (
                        <img
                            data-testid="desktop-screenshot-image"
                            src={openStep.src}
                            alt="The agent's screen at this step"
                            className="h-full w-full object-contain select-none"
                        />
                    ) : (
                        <div className="h-full w-full bg-[#1A1A1A] motion-safe:animate-pulse" />
                    )}
                </div>
            )}
            {isSelecting && (
                <SelectAreaLayer
                    isBusy={isCropping}
                    onDone={(drag) => void handleSelectDone(drag)}
                    onCancel={() => setIsSelecting(false)}
                />
            )}
            {(isDragOver || uploading > 0) && (
                <div
                    data-testid="computer-drop-zone"
                    className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-[#87B2F4] bg-[#0B1220]/70 text-[13px] font-medium text-[#CFE0FF]"
                >
                    {uploading > 0 ? 'Putting it on the Desktop…' : 'Drop to put on the Desktop'}
                </div>
            )}
        </div>
    )

    const controlSwitch = isStream && !watchOnly && (
        // DT1-B: who has the screen, one click either way; not on a phone (CU10-A)
        <div
            data-testid="computer-control-switch"
            className="flex items-center bg-[#1E1E1E] p-0.5 rounded text-[11px] shrink-0"
        >
            <button
                type="button"
                aria-pressed={!hasControl}
                disabled={computer.isControlPending || !hasControl}
                onClick={() => void computer.setControl('agent')}
                className={cn(segClass(!hasControl), 'disabled:cursor-default')}
            >
                Agent
            </button>
            <button
                type="button"
                aria-pressed={hasControl}
                title={computer.controlError ?? undefined}
                disabled={computer.isControlPending || hasControl || !isConnected}
                onClick={() => void computer.setControl('user')}
                className={cn(
                    'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none disabled:cursor-default',
                    hasControl ? 'bg-[#1F3354] text-[#CFE0FF]' : 'text-[#8E8D8C] hover:text-white',
                    computer.controlError && 'text-[#F87171]'
                )}
            >
                You
            </button>
        </div>
    )

    // CT1-B: left, who has the screen and what happens now; right, the address, the app
    // switch and ⋯
    const bar = !isStateScreen && (
        <WorkspaceSubBar
            status={status}
            label={label}
            leading={controlSwitch}
            className={cn(
                'z-20',
                hasControl && 'bg-[#15233A]',
                isFullScreen && 'absolute inset-x-0 top-0 z-40 h-7 bg-[#191919]/85 backdrop-blur-sm'
            )}
        >
            <span className="flex-1" />
            {view === 'ended' && lastPictureAgo && shownPicture && (
                <span className="text-[12px] text-[#8E8D8C] whitespace-nowrap">
                    {lastPictureAgo}
                </span>
            )}
            {address && (
                <div className="min-w-0 flex items-center gap-1.5 text-[12px] text-[#8E8D8C]">
                    <span
                        data-testid="desktop-address-bar"
                        className="truncate select-text max-w-[320px]"
                        title={address}
                    >
                        {address}
                    </span>
                    {activeUrl && (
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
                    )}
                </div>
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

                {view === 'lost' && (
                    <button
                        type="button"
                        onClick={computer.reconnect}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[12px] text-[#8E8D8C] hover:bg-white/5 hover:text-white transition-colors cursor-pointer outline-none"
                        title="Reconnect to the screen"
                    >
                        <RotateCw className="w-3 h-3" />
                        <span>Reconnect</span>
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
                            Desktop
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                if (isPreview && previewTargets.length > 1) {
                                    setIsPortMenuOpen((open) => !open)
                                    return
                                }
                                setPick(previewTargets[0]?.port ?? null)
                                closeStrip()
                            }}
                            className={cn(segClass(isPreview), 'inline-flex items-center gap-0.5')}
                        >
                            {portLabel(previewTarget?.port ?? previewTargets[0]?.port ?? null)}
                            {previewTargets.length > 1 && <ChevronDown className="w-3 h-3" />}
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
                        <button type="button" onClick={handleRefresh} className={iconButtonClass}>
                            <RotateCw className="w-3.5 h-3.5" />
                        </button>
                    </Tooltip>
                )}

                {isPreview && activeUrl && (
                    <Tooltip content="Open in new tab" position="bottom" align="end">
                        <button
                            type="button"
                            onClick={() => window.open(activeUrl, '_blank', 'noopener,noreferrer')}
                            className={iconButtonClass}
                        >
                            <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                    </Tooltip>
                )}

                {menuGroups.some((group) => group.length > 0) && effectiveSessionId && (
                    <ComputerMenu
                        groups={menuGroups}
                        isPhone={isPhone}
                        loadDownloads={() => screenAPI.downloads(effectiveSessionId)}
                        downloadUrl={(name) => screenAPI.downloadUrl(effectiveSessionId, name)}
                    />
                )}
            </div>
        </WorkspaceSubBar>
    )

    const renderStage = () => {
        switch (view) {
            case 'preview':
                return (
                    <iframe
                        ref={iframeRef}
                        data-testid="desktop-preview-iframe"
                        src={previewTarget!.url}
                        className="w-full h-full border-0 bg-white rounded-md"
                        title="Computer Preview"
                    />
                )
            case 'paused':
            case 'sleeping': {
                const isAsleep = view === 'sleeping'
                const action = isAsleep ? () => void computer.start() : onResume
                const busy = isAsleep ? computer.isStartPending : isResuming
                const dimPicture = isAsleep ? sleepPicture || lastPicture : lastPicture
                if (isAsleep && !dimPicture) {
                    return (
                        <ComputerStateBox
                            size={box}
                            title="The screen is asleep"
                            testId="desktop-sleeping"
                        >
                            <button
                                type="button"
                                onClick={() => void computer.start()}
                                disabled={busy}
                                className={computerWallpaperButtonClass}
                            >
                                {busy ? 'Waking…' : 'Wake'}
                            </button>
                            {computer.startError && (
                                <span className={computerWallpaperErrorClass}>
                                    {computer.startError}
                                </span>
                            )}
                        </ComputerStateBox>
                    )
                }
                return (
                    <div
                        data-testid={isAsleep ? 'desktop-sleeping' : 'desktop-paused'}
                        className="relative flex h-full w-full"
                    >
                        {dimPicture && (
                            <img
                                data-testid="desktop-dim-picture"
                                src={dimPicture}
                                alt=""
                                className="absolute inset-0 m-auto max-w-full max-h-full object-contain opacity-15 select-none"
                            />
                        )}
                        <WorkspaceEmptyState
                            art="paused"
                            title={isAsleep ? 'The screen is asleep' : 'The computer is paused'}
                            className="bg-transparent relative"
                        >
                            {action && (
                                <button
                                    type="button"
                                    onClick={action}
                                    disabled={busy}
                                    className={cn(
                                        listActionButtonClass,
                                        'disabled:opacity-60 disabled:cursor-default'
                                    )}
                                >
                                    {isAsleep
                                        ? busy
                                            ? 'Waking…'
                                            : 'Wake'
                                        : busy
                                          ? 'Resuming…'
                                          : 'Resume'}
                                </button>
                            )}
                            {isAsleep && computer.startError && (
                                <span className="text-[12px] text-[#F87171]">
                                    {computer.startError}
                                </span>
                            )}
                        </WorkspaceEmptyState>
                    </div>
                )
            }
            case 'machine-starting':
                return (
                    <div data-testid="desktop-starting" className="flex h-full w-full">
                        <WorkspaceEmptyState
                            art="starting"
                            title="Starting the computer…"
                            className="bg-transparent"
                        />
                    </div>
                )
            case 'screen-starting':
                return <ComputerStartScreen step={screen.step} size={box} />
            case 'live':
            case 'lost':
                return renderStream()
            default:
                // off on a running computer: the wallpaper while it starts by itself, or
                // why it did not start (Try again), or Start screen
                if (isOffWallpaper) {
                    if (computer.isStartPending) {
                        return <ComputerStartScreen step={null} size={box} />
                    }
                    const failure = screen.startError
                    const title =
                        failure?.text ??
                        (computer.startError ? 'The screen did not start.' : undefined)
                    const canTry = failure?.kind !== 'no_screen'
                    return (
                        <ComputerStateBox size={box} title={title} testId="computer-off">
                            {canTry && effectiveSessionId && (
                                <button
                                    type="button"
                                    onClick={() => void computer.start()}
                                    className={computerWallpaperButtonClass}
                                >
                                    {title ? 'Try again' : 'Start screen'}
                                </button>
                            )}
                            {computer.startError && (
                                <span className={computerWallpaperErrorClass}>
                                    {computer.startError}
                                </span>
                            )}
                        </ComputerStateBox>
                    )
                }
                // off or ended: the last picture (read only), or the drawing
                if (shownPicture || openStep) {
                    return (
                        <div className="relative max-w-full max-h-full flex flex-col items-center justify-center">
                            <div className="relative border border-[#2B2A2D] rounded-lg shadow-2xl overflow-hidden bg-black max-w-full">
                                {shownPicture ? (
                                    <img
                                        data-testid={
                                            isFeedLive && !openStep
                                                ? 'desktop-live-frame'
                                                : 'desktop-screenshot-image'
                                        }
                                        src={shownPicture}
                                        alt="The agent's screen"
                                        className="max-w-full h-auto max-h-[calc(100vh/var(--zoom)-220px)] object-contain block select-none"
                                    />
                                ) : (
                                    <div className="w-[480px] max-w-full aspect-[16/10] bg-[#1A1A1A] motion-safe:animate-pulse" />
                                )}
                            </div>
                        </div>
                    )
                }
                return (
                    <div data-testid="desktop-empty-placeholder" className="flex h-full w-full">
                        {/* nothing open yet: the browser drawing and one title (D3-A) */}
                        <WorkspaceEmptyState
                            art="browser"
                            title="Nothing open yet"
                            className="bg-transparent"
                        >
                            {effectiveSessionId && (
                                <button
                                    type="button"
                                    onClick={() => void computer.start()}
                                    disabled={computer.isStartPending}
                                    className={cn(
                                        listActionButtonClass,
                                        'disabled:opacity-60 disabled:cursor-default'
                                    )}
                                >
                                    {computer.isStartPending ? 'Starting…' : 'Start screen'}
                                </button>
                            )}
                            {computer.startError && (
                                <span className="text-[12px] text-[#F87171]">
                                    {computer.startError}
                                </span>
                            )}
                        </WorkspaceEmptyState>
                    </div>
                )
        }
    }

    // the views drawn in the screen's own box (the size of the live stream)
    const isBoxView = view === 'screen-starting' || isOffWallpaper || isAsleepWallpaper

    const showStrip =
        steps.length > 0 && (isStream || view === 'off' || view === 'ended' || view === 'sleeping')
    // DT13-A: a phone turned sideways shows the screen alone
    const isPhoneFullScreen = isLandscapePhone && isStream

    // CT3-B: on a desktop the strip is folded under "N steps"; a phone keeps it open (Q3)
    const canFold = showStrip && !watchOnly && !isPreview

    return (
        <div
            ref={setRoot}
            data-testid="desktop-workspace"
            data-full-screen={isFullScreen || undefined}
            className="relative flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--ws-bg,#191919)] text-[#EDEDEF] select-none font-sans overflow-hidden"
        >
            {!isPhoneFullScreen && bar}

            <div
                className={cn(
                    'flex-1 relative min-h-0',
                    isPhoneFullScreen && 'fixed inset-0 z-[300] bg-black'
                )}
            >
                <div
                    ref={setStage}
                    data-testid="computer-stage"
                    className={cn(
                        'absolute inset-0 bg-[var(--ws-bg,#191919)] flex overflow-auto',
                        isStream || isBoxView
                            ? hasMargin && 'p-4'
                            : 'flex-col items-center justify-center p-4',
                        isPhoneFullScreen && 'bg-black'
                    )}
                >
                    {renderStage()}
                </div>
                {note && isStream && <ComputerNote text={note.text} tone={note.tone} />}
                {canFold && !isStripOpen && (
                    <ComputerStepsButton
                        count={allSteps.length || steps.length}
                        isOpen={false}
                        onClick={() => setIsStripOpen(true)}
                    />
                )}
                {canFold && isStripOpen && (
                    <>
                        {/* a click on the screen closes the strip */}
                        <div
                            data-testid="computer-strip-catcher"
                            className="absolute inset-0 z-[15]"
                            onClick={closeStrip}
                        />
                        <div
                            data-testid="computer-strip-overlay"
                            className="absolute inset-x-0 bottom-0 z-20 bg-[#141414]/92 backdrop-blur-sm border-t border-[#262626]"
                        >
                            {allSteps.length > 0 && (
                                <ComputerStepScrub
                                    count={allSteps.length}
                                    index={openIndex >= 0 ? openIndex : null}
                                    onPick={(index) => {
                                        const step = allSteps[index]
                                        if (!step) return
                                        if (index === allSteps.length - 1 && !openStep) return
                                        showStep(step.id)
                                    }}
                                    onLive={() => setOpenStep(null)}
                                />
                            )}
                            <ComputerStepStrip
                                steps={steps}
                                pictures={stepPictures}
                                openStepId={openStep?.id ?? null}
                                onPick={handlePickStep}
                                className="pt-0"
                            />
                        </div>
                    </>
                )}
            </div>
            {note && !isStream && (
                <div className="shrink-0 px-3 py-1 text-[12px] text-[#8E8D8C]" role="status">
                    {note.text}
                </div>
            )}

            {showStrip && !canFold && !isPhoneFullScreen && (
                <ComputerStepStrip
                    steps={steps}
                    pictures={stepPictures}
                    openStepId={openStep?.id ?? null}
                    onPick={handlePickStep}
                />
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
