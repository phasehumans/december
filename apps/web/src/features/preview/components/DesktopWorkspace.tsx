import { ChevronDown } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { ComputerMenu, type ComputerMenuRow } from './computer/ComputerMenu'
import {
    ComputerCaption,
    ComputerCover,
    ComputerNote,
    ComputerPointerMark,
    ComputerPresencePill,
    ComputerSpinner,
    ComputerStartScreen,
    ComputerStateBox,
    ComputerStepScrub,
    ComputerStepsButton,
    ComputerTakeOver,
    computerCoverButtonClass,
    computerWallpaperButtonClass,
    computerWallpaperErrorClass,
    ComputerStepStrip,
    SelectAreaLayer,
} from './computer/ComputerParts'
import { WorkspaceSubBar } from './WorkspaceSubBar'

import type { BrowserStep, MachineStatus } from '@/features/preview/api/workspace'

import { useAppStore } from '@/app/store'
import { SCREEN_AREA_TEXT, requestAddToPrompt } from '@/features/chat/lib/promptRequest'
import { browserProfileAPI, screenAPI } from '@/features/preview/api/screen'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { useComputerMachine } from '@/features/preview/hooks/useComputerMachine'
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
    appPortUrl,
    appPortsOf,
    fitScreen,
    onComputerStepRequest,
    pointerPlace,
    screenArea,
    screenPicture,
    screenStartLimit,
    takeComputerStepRequest,
    updateComputerScreen,
} from '@/features/preview/lib/computerScreen'
import {
    onComputerStartRequest,
    takeComputerStartRequest,
} from '@/features/preview/lib/computerStartRequest'
import { AddCreditsModal } from '@/features/profile/components/AddCreditsModal'
import { sessionAPI } from '@/features/sessions/api/session'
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
    /** not used: the tab wakes the computer itself (AS1-B) so it can say why it could not */
    onResume?: () => void
    isResuming?: boolean
    /** puts text in the session's prompt box ("Ask the agent to fix") */
    onAskAgent?: (text: string) => void
    /** RC8-A: the tab alone in its own browser tab (/sessions/:id/computer) */
    popout?: boolean
}

/**
 * what the tab shows. The computer (the sandbox): paused, waking (AS1-B), starting, refused
 * (AS4-A), none yet (G3) or ended (G6). Its screen: starting, asleep, off, live or lost.
 * SW1-B: the tab is always the desktop; the app opens in the desktop's Chromium (BAR2-A)
 */
type ComputerView =
    | 'paused'
    | 'waking'
    | 'machine-starting'
    | 'refused'
    | 'no-machine'
    | 'ended'
    | 'screen-starting'
    | 'sleeping'
    | 'live'
    | 'lost'
    | 'off'

const MAX_ERRORS_IN_PROMPT = 10
const STRIP_STEPS = 10
/** CT4-B: the scrub line moves through every step the server keeps */
const ALL_STEPS = 300
const NOTE_MS = 3000
/** CT2-B: the caption fades this long after a step */
const CAPTION_MS = 3000
/** AS3-A: a click while the session is still loading waits this long for its status */
const START_REQUEST_WAIT_MS = 5000
const CONTROL_HINT = 'Keys go to the computer · Esc twice to leave'

const segClass = (active: boolean) =>
    cn(
        'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none',
        active ? 'bg-[#2A2928] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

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

const isFileDrag = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')

export const DesktopWorkspace: React.FC<DesktopWorkspaceProps> = ({
    sessionId,
    previewUrl,
    projectId,
    isGenerating = false,
    isVisible = true,
    machineStatus = 'none' as MachineStatus,
    onAskAgent,
    popout = false,
}) => {
    const effectiveSessionId = sessionId || projectId
    // the chat's prompt box knows the session by its own id
    const promptSessionId = projectId || sessionId
    const desktopViewport = useAppStore((state) => state.desktopViewport)
    const setDesktopViewport = useAppStore((state) => state.setDesktopViewport)
    const { ports: previewPorts, apps: portStates } = usePreviewPorts(effectiveSessionId)
    const isPhone = useIsPhone()
    const isLandscapePhone = useIsLandscapePhone()
    // CU10-A: a phone only watches
    const watchOnly = isPhone || isLandscapePhone
    const screen = useComputerScreenState(effectiveSessionId)
    const machine = useComputerMachine({ sessionId: promptSessionId, machineStatus })

    const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
    const [diagnosticsTab, setDiagnosticsTab] = useState<'console' | 'network'>('console')
    // TM4 + TM3-B: a localhost:port link in the Terminal opens in the desktop's Chromium
    const [pendingPort, setPendingPort] = useState<number | null>(null)
    useEffect(() => onComputerPortRequest((port) => setPendingPort(port)), [])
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
    const [isCreditsOpen, setIsCreditsOpen] = useState(false)
    const stageSize = useElementSize(stage)

    // Q #8: the tab is not mounted again for another session: nothing of the one before stays
    const shownSessionRef = React.useRef(effectiveSessionId)
    useEffect(() => {
        if (shownSessionRef.current === effectiveSessionId) return
        shownSessionRef.current = effectiveSessionId
        setPendingPort(null)
        setOpenStep(null)
        setIsStripOpen(false)
        setIsSelecting(false)
        setIsDiagnosticsOpen(false)
        setIsDragOver(false)
        setNote(null)
        setAllSteps([])
    }, [effectiveSessionId])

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

    // BAR2-A + G4: the app's ports, running ones first
    const appPorts = useMemo(
        () => appPortsOf(portStates, [previewPorts?.port ?? null, ...(previewPorts?.ports ?? [])]),
        [portStates, previewPorts]
    )
    const appUrl = useCallback(
        (port: number) => {
            const base = previewPorts?.previewUrl ?? previewUrl ?? null
            return (
                appPortUrl(base, port) ??
                (effectiveSessionId ? previewUrlForPort(effectiveSessionId, base, port) : '')
            )
        },
        [previewPorts, previewUrl, effectiveSessionId]
    )

    const isReady = machineStatus === 'ready'
    const lastPicture = screen.lastPicture || desktopViewport?.screenshot || null
    // the old picture feed of the agent's browser, while the real screen is off
    const feed = useScreenFeed(
        effectiveSessionId,
        isVisible && isReady && screen.status === 'off' && !screen.pausing
    )
    const isFeedLive = feed.status === 'live' && Boolean(feed.frame)

    // G6: the session had a computer (in this visit, or a picture or steps of one)
    const [sawMachineOf, setSawMachineOf] = useState<string | null>(null)
    useEffect(() => {
        if (machineStatus !== 'none' && effectiveSessionId) setSawMachineOf(effectiveSessionId)
    }, [machineStatus, effectiveSessionId])
    const hadMachine =
        (Boolean(effectiveSessionId) && sawMachineOf === effectiveSessionId) ||
        Boolean(lastPicture) ||
        allSteps.length > 0

    const hasControl = screen.control === 'user' && !watchOnly
    const watch = isVisible && stageSize.width > 0 && stageSize.height > 0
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

    // Q #5: a start that says starting for 2 min has failed; Try again starts it once more
    const isScreenStarting = isReady && screen.status === 'starting'
    const [startRound, setStartRound] = useState(0)
    const [isStartStuck, setIsStartStuck] = useState(false)
    useEffect(() => {
        setIsStartStuck(false)
        if (!isScreenStarting) return
        const timer = setTimeout(() => setIsStartStuck(true), screenStartLimit.ms)
        return () => clearTimeout(timer)
    }, [isScreenStarting, effectiveSessionId, startRound])

    let view: ComputerView
    if (isReady) {
        // E #3: the screen went off for a pause: Paused at once, before SandboxStatus PAUSED
        if (screen.status === 'off' && screen.pausing) view = 'paused'
        else if (screen.status === 'starting') view = 'screen-starting'
        else if (screen.status === 'sleeping') view = 'sleeping'
        else if (screen.status === 'off') view = 'off'
        else if (computer.connection === 'lost') view = 'lost'
        else view = 'live'
    } else if (machine.phase === 'waking') view = 'waking'
    else if (machine.phase === 'starting' || machineStatus === 'starting') {
        view = 'machine-starting'
    } else if (machine.refusal) view = 'refused'
    else if (machineStatus === 'paused') view = 'paused'
    else view = hadMachine ? 'ended' : 'no-machine'

    const isStream = view === 'live' || view === 'lost'
    const isConnected = view === 'live' && computer.connection === 'connected'
    const canAct = isConnected && !watchOnly

    // AS1-B + AS3-A: a click on the Computer tab (or Test the app, Open on the computer) wakes a
    // paused computer at once; a page load on the tab never does
    const [startRequestAt, setStartRequestAt] = useState<number | null>(null)
    useEffect(() => {
        const take = () => {
            if (takeComputerStartRequest([effectiveSessionId, promptSessionId])) {
                setStartRequestAt(Date.now())
            }
        }
        take()
        return onComputerStartRequest(take)
    }, [effectiveSessionId, promptSessionId])
    const { wake: wakeMachine, clearRefusal } = machine
    useEffect(() => {
        if (startRequestAt === null) return
        if (machineStatus === 'paused') {
            setStartRequestAt(null)
            // AS4-A: a new click asks again; nothing retries by itself
            clearRefusal()
            void wakeMachine()
            return
        }
        if (machineStatus !== 'none') {
            setStartRequestAt(null)
            return
        }
        // the session may still be loading: its status comes in a moment
        const timer = setTimeout(() => setStartRequestAt(null), START_REQUEST_WAIT_MS)
        return () => clearTimeout(timer)
    }, [startRequestAt, machineStatus, wakeMachine, clearRefusal])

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

    // DT7-A: the hint when control starts, said on the screen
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
    const consoleErrors = desktopViewport?.consoleErrors || []
    const networkErrors = desktopViewport?.networkErrors || []
    const totalErrors = consoleErrors.length + networkErrors.length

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

    // TM4: the port the Terminal asked for opens in the desktop's Chromium once it is live
    useEffect(() => {
        if (pendingPort === null || !isConnected || !effectiveSessionId) return
        const port = pendingPort
        setPendingPort(null)
        void runAction(
            () => screenAPI.openPort(effectiveSessionId, port),
            `Could not open :${port}`
        )
    }, [pendingPort, isConnected, effectiveSessionId, runAction])

    // DV2-B: whether logins of this repo are kept (Forget logins)
    const [loginsSaved, setLoginsSaved] = useState<{ sessionId: string; saved: boolean } | null>(
        null
    )
    const loginsReadRef = React.useRef<string | null>(null)
    useEffect(() => {
        if (!effectiveSessionId || !isVisible) return
        if (loginsReadRef.current === effectiveSessionId) return
        loginsReadRef.current = effectiveSessionId
        let isCurrent = true
        browserProfileAPI
            .get(effectiveSessionId)
            .then((state) => {
                if (isCurrent) {
                    setLoginsSaved({ sessionId: effectiveSessionId, saved: Boolean(state?.saved) })
                }
            })
            .catch((error: unknown) => {
                console.warn('[computer] could not read the kept logins', error)
            })
        return () => {
            isCurrent = false
        }
    }, [effectiveSessionId, isVisible])
    const hasSavedLogins =
        loginsSaved?.sessionId === effectiveSessionId && Boolean(loginsSaved?.saved)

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
    // IM5-B: a file dragged anywhere over the tab shows the drop target on the screen
    const dropHandlers = canDrop
        ? {
              onDragEnter: (event: React.DragEvent) => {
                  if (isFileDrag(event)) setIsDragOver(true)
              },
              onDragOver: (event: React.DragEvent) => {
                  if (!isFileDrag(event)) return
                  event.preventDefault()
                  setIsDragOver(true)
              },
              onDragLeave: (event: React.DragEvent) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setIsDragOver(false)
                  }
              },
              onDrop: (event: React.DragEvent) => void handleDrop(event),
          }
        : {}
    // a drag that ends outside the window leaves no target behind
    useEffect(() => {
        if (!isDragOver) return
        const clear = () => setIsDragOver(false)
        window.addEventListener('dragend', clear)
        window.addEventListener('drop', clear)
        return () => {
            window.removeEventListener('dragend', clear)
            window.removeEventListener('drop', clear)
        }
    }, [isDragOver])

    const copyText = useCallback(
        (text: string) =>
            void runAction(() => navigator.clipboard.writeText(text), 'Could not copy', 'Copied'),
        [runAction]
    )

    // DT11-A, DT12-A, BAR2-A: the ⋯ menu
    const menuGroups: ComputerMenuRow[][] = []
    if (effectiveSessionId) {
        const sid = effectiveSessionId
        // BAR2-A + SW2-A + G4: the app first. A phone opens it in its own browser (ONE4-B)
        if (isReady && appPorts.length > 0) {
            const running = appPorts.filter((app) => app.running)
            const appRows: ComputerMenuRow[] = running.map((app) => ({
                id: `open-${app.port}`,
                label: `Open app :${app.port}`,
                onClick: watchOnly
                    ? () => void window.open(appUrl(app.port), '_blank', 'noopener,noreferrer')
                    : () =>
                          void runAction(
                              () => screenAPI.openPort(sid, app.port),
                              `Could not open :${app.port}`
                          ),
            }))
            for (const app of appPorts.filter((item) => !item.running)) {
                appRows.push({
                    id: `stopped-${app.port}`,
                    label: `App :${app.port} · not running`,
                    disabled: true,
                })
            }
            for (const app of running) {
                if (!watchOnly) {
                    appRows.push({
                        id: `browser-${app.port}`,
                        label: `Open :${app.port} in your browser`,
                        onClick: () =>
                            void window.open(appUrl(app.port), '_blank', 'noopener,noreferrer'),
                    })
                }
                appRows.push({
                    id: `copy-${app.port}`,
                    label: running.length > 1 ? `Copy link :${app.port}` : 'Copy link',
                    onClick: () => copyText(appUrl(app.port)),
                })
            }
            menuGroups.push(appRows)
        }
        if (
            isReady &&
            !screen.pausing &&
            (screen.status === 'off' || screen.status === 'sleeping')
        ) {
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
        if (isReady)
            menuGroups.push([{ id: 'downloads', label: 'Downloads', opensDownloads: true }])
        // DV2-B: keep the screen's Chromium logins for the next sessions of this repo
        const logins: ComputerMenuRow[] = []
        if (isConnected) {
            logins.push({
                id: 'keep-logins',
                label: 'Keep logins',
                confirmLabel: 'Keep logins for this repo? Click again',
                onClick: () =>
                    void runAction(
                        async () => {
                            await browserProfileAPI.save(sid)
                            setLoginsSaved({ sessionId: sid, saved: true })
                        },
                        'Could not keep the logins',
                        'Logins kept'
                    ),
            })
        }
        if (hasSavedLogins) {
            logins.push({
                id: 'forget-logins',
                label: 'Forget logins',
                confirmLabel: 'Forget logins? Click again',
                onClick: () =>
                    void runAction(
                        async () => {
                            await browserProfileAPI.forget(sid)
                            setLoginsSaved({ sessionId: sid, saved: false })
                        },
                        'Could not forget the logins',
                        'Logins forgotten'
                    ),
            })
        }
        menuGroups.push(logins)
        // BAR1: the console and network errors open from here, not from the bar
        if (totalErrors > 0) {
            menuGroups.push([
                {
                    id: 'errors',
                    label: isDiagnosticsOpen
                        ? 'Hide errors'
                        : `${totalErrors} ${totalErrors === 1 ? 'error' : 'errors'}`,
                    onClick: () => setIsDiagnosticsOpen((open) => !open),
                },
            ])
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
                    // Q #2: Starting before the call; the server's live event may come before
                    // its answer, so the answer never sets the state back
                    onClick: () => {
                        updateComputerScreen(sid, { status: 'starting', step: null })
                        void runAction(async () => {
                            try {
                                await screenAPI.restart(sid, 'screen')
                            } catch (error) {
                                // GET /screen says what the screen is now
                                updateComputerScreen(sid, { status: 'unknown', step: null })
                                throw error
                            }
                        }, 'Could not restart the screen')
                    },
                },
            ])
        }
    }
    const hasMenu = Boolean(effectiveSessionId) && menuGroups.some((group) => group.length > 0)

    const stillPicture = isFeedLive ? feed.frame!.src : lastPicture
    const shownPicture = openStep ? openStep.src : stillPicture
    const hasStartFailure = Boolean(screen.startError || computer.startError)
    // an off screen of a running computer shows the December wallpaper, not the last picture,
    // while it starts by itself or when the start failed
    const isOffWallpaper =
        view === 'off' && !openStep && (computer.isStartPending || hasStartFailure || !shownPicture)
    const isAsleepWallpaper = view === 'sleeping' && !sleepPicture && !lastPicture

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
    // G5: the agent works on the screen now: a thin blue frame and its step at the bottom
    const agentActing = pointerShown && agent.onScreen && Boolean(pointer || agent.lastStep)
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

    const startButton = (testId?: string) => (
        <button
            type="button"
            data-testid={testId}
            onClick={() => void machine.start()}
            className={computerCoverButtonClass}
        >
            Start computer
        </button>
    )

    const renderStream = () => (
        <div
            ref={setScreenFrame}
            data-testid="computer-screen"
            data-control={hasControl ? 'user' : 'agent'}
            data-agent-acting={agentActing || undefined}
            className={cn(
                'relative shrink-0 m-auto bg-black overflow-hidden',
                hasMargin && 'rounded-[3px]',
                hasControl && 'outline outline-2 -outline-offset-2 outline-[#87B2F4]',
                !hasControl &&
                    agentActing &&
                    'outline outline-2 -outline-offset-2 outline-[#0066F5]'
            )}
            style={{ width: box.width, height: box.height }}
            {...zoom.handlers}
        >
            <div className="absolute inset-0" style={zoom.style}>
                <div
                    ref={setVncBox}
                    data-testid="computer-vnc"
                    className={cn('absolute inset-0', openStep && 'invisible')}
                />
                {/* RC2-A: the arrow with its "December" pill; no place yet: the pill alone */}
                {pointerShown && hasPointerPlace && (
                    <ComputerPointerMark pointer={pointer} screenSize={computer.screenSize} />
                )}
            </div>
            {pointerShown && !hasPointerPlace && agent.onScreen && <ComputerPresencePill />}
            {pointerShown && captionText && !watchOnly && (
                <ComputerCaption
                    text={captionText}
                    isShown={agentActing || captionStepId === pointerStepId}
                />
            )}
            {canTakeOver && (
                <ComputerTakeOver
                    isBusy={computer.isControlPending}
                    onTakeOver={() => void computer.setControl('user')}
                />
            )}
            {/* G1 + IM2-B: the last picture (or the wallpaper) while the stream opens */}
            {view === 'live' && !isConnected && !openStep && (
                <ComputerCover picture={lastPicture} testId="computer-connecting">
                    <ComputerSpinner />
                    <span>{computer.hasConnected ? 'Reconnecting' : 'Connecting'}</span>
                </ComputerCover>
            )}
            {/* G2: the stream closed and its retries are over */}
            {view === 'lost' && !openStep && (
                <ComputerCover picture={lastPicture} testId="computer-lost">
                    <span>Connection lost</span>
                    <button
                        type="button"
                        onClick={computer.reconnect}
                        className={computerCoverButtonClass}
                    >
                        Reconnect
                    </button>
                </ComputerCover>
            )}
            {openStep && (
                <div className="absolute inset-0 z-[13] bg-black">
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

    const controlSwitch = !watchOnly && (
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
                    !hasControl && !isConnected && 'opacity-50',
                    computer.controlError && 'text-[#F87171]'
                )}
            >
                You
            </button>
        </div>
    )

    // BAR1: the bar has Agent | You and ⋯, nothing else; the state is said on the screen
    const bar = (Boolean(controlSwitch) || hasMenu) && (
        <WorkspaceSubBar
            status={null}
            label=""
            leading={controlSwitch}
            className={cn(
                'z-20',
                hasControl && 'bg-[#15233A]',
                isFullScreen && 'absolute inset-x-0 top-0 z-40 h-7 bg-[#191919]/85 backdrop-blur-sm'
            )}
        >
            <span className="flex-1" />
            {hasMenu && effectiveSessionId && (
                <ComputerMenu
                    groups={menuGroups}
                    isPhone={isPhone}
                    loadDownloads={() => screenAPI.downloads(effectiveSessionId)}
                    downloadUrl={(name) => screenAPI.downloadUrl(effectiveSessionId, name)}
                />
            )}
        </WorkspaceSubBar>
    )

    const renderRefusal = () => {
        const refusal = machine.refusal!
        return (
            <ComputerStateBox size={box} title={refusal.text} testId="computer-refused">
                {refusal.kind === 'no_credits' && (
                    <button
                        type="button"
                        onClick={() => setIsCreditsOpen(true)}
                        className={computerWallpaperButtonClass}
                    >
                        Add credits
                    </button>
                )}
                {refusal.kind === 'sandbox_limit' && (
                    <a
                        href="/sessions"
                        className={cn(computerWallpaperButtonClass, 'inline-flex items-center')}
                    >
                        Stop another session
                    </a>
                )}
                {refusal.kind === 'other' && (
                    <button
                        type="button"
                        onClick={() =>
                            void (machineStatus === 'paused' ? machine.wake() : machine.start())
                        }
                        className={computerWallpaperButtonClass}
                    >
                        Try again
                    </button>
                )}
            </ComputerStateBox>
        )
    }

    const renderStage = () => {
        switch (view) {
            case 'waking':
            case 'machine-starting': {
                // AS1-B: the start screen with words; Cancel when this tab asked for it
                const isWaking = view === 'waking'
                return (
                    <ComputerStateBox
                        size={box}
                        title={isWaking ? 'Waking your computer…' : 'Starting your computer…'}
                        testId={isWaking ? 'computer-waking' : 'desktop-starting'}
                    >
                        {machine.phase !== 'idle' && (
                            <button
                                type="button"
                                onClick={() => void machine.cancel()}
                                disabled={machine.isCancelling}
                                className={computerWallpaperButtonClass}
                            >
                                Cancel
                            </button>
                        )}
                        {machine.cancelError && (
                            <span className={computerWallpaperErrorClass}>
                                {machine.cancelError}
                            </span>
                        )}
                    </ComputerStateBox>
                )
            }
            case 'refused':
                return renderRefusal()
            case 'paused':
                // a page load on a paused computer: one click wakes it (AS3-A)
                return (
                    <ComputerCover picture={lastPicture} size={box} testId="desktop-paused">
                        <span>The computer is paused</span>
                        {/* while it still pauses, a resume would find it running */}
                        {machineStatus === 'paused' && (
                            <button
                                type="button"
                                onClick={() => void machine.wake()}
                                className={computerCoverButtonClass}
                            >
                                Resume
                            </button>
                        )}
                    </ComputerCover>
                )
            case 'no-machine':
                // G3 + AS2-B: no machine yet; one button really starts one
                return (
                    <ComputerStateBox size={box} title="No computer yet" testId="computer-none">
                        <button
                            type="button"
                            onClick={() => void machine.start()}
                            className={computerWallpaperButtonClass}
                        >
                            Start computer
                        </button>
                    </ComputerStateBox>
                )
            case 'sleeping': {
                const busy = computer.isStartPending
                const dimPicture = sleepPicture || lastPicture
                if (!dimPicture) {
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
                    <ComputerCover picture={dimPicture} size={box} testId="desktop-sleeping">
                        <span>The screen is asleep</span>
                        <button
                            type="button"
                            onClick={() => void computer.start()}
                            disabled={busy}
                            className={computerCoverButtonClass}
                        >
                            {busy ? 'Waking…' : 'Wake'}
                        </button>
                        {computer.startError && (
                            <span className="text-[12px] text-[#F87171]">
                                {computer.startError}
                            </span>
                        )}
                    </ComputerCover>
                )
            }
            case 'screen-starting':
                if (isStartStuck) {
                    return (
                        <ComputerStateBox
                            size={box}
                            title="The screen did not start."
                            testId="computer-off"
                        >
                            <button
                                type="button"
                                onClick={() => {
                                    setStartRound((round) => round + 1)
                                    void computer.start()
                                }}
                                className={computerWallpaperButtonClass}
                            >
                                Try again
                            </button>
                        </ComputerStateBox>
                    )
                }
                return <ComputerStartScreen step={screen.step} size={box} />
            case 'live':
            case 'lost':
                return renderStream()
            case 'ended':
                // G6: the session's computer stopped; a step picked in the strip shows plain
                if (!openStep) {
                    return (
                        <ComputerCover picture={lastPicture} size={box} testId="computer-ended">
                            <span>Session ended · computer stopped</span>
                            {startButton()}
                        </ComputerCover>
                    )
                }
                return renderPicture()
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
                return renderPicture()
        }
    }

    /** the last picture or a step's picture, read only */
    const renderPicture = () => (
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

    // the views drawn in the screen's own box (the size of the live stream)
    const isBoxView =
        view === 'screen-starting' ||
        view === 'waking' ||
        view === 'machine-starting' ||
        view === 'refused' ||
        view === 'paused' ||
        view === 'no-machine' ||
        (view === 'ended' && !openStep) ||
        isOffWallpaper ||
        view === 'sleeping'

    const showStrip =
        steps.length > 0 && (isStream || view === 'off' || view === 'ended' || view === 'sleeping')
    // DT13-A: a phone turned sideways shows the screen alone
    const isPhoneFullScreen = isLandscapePhone && isStream

    // CT3-B: on a desktop the strip is folded under "N steps"; a phone keeps it open (Q3)
    const canFold = showStrip && !watchOnly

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
                {...dropHandlers}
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
                {note && <ComputerNote text={note.text} tone={note.tone} />}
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
                {/* CT4-B: which step the scrub line shows, on the screen (BAR1) */}
                {openStep && openIndex >= 0 && (
                    <div
                        data-testid="computer-step-place"
                        className="pointer-events-none absolute left-2.5 top-2.5 z-30 rounded-[7px] bg-[#111114]/85 px-2 py-[3px] text-[11.5px] text-[#EDEDEF]"
                    >
                        Step {openIndex + 1} of {allSteps.length}
                    </div>
                )}
            </div>

            {showStrip && !canFold && !isPhoneFullScreen && (
                <ComputerStepStrip
                    steps={steps}
                    pictures={stepPictures}
                    openStepId={openStep?.id ?? null}
                    onPick={handlePickStep}
                />
            )}

            {totalErrors > 0 && isDiagnosticsOpen && (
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

            {isCreditsOpen && <AddCreditsModal onClose={() => setIsCreditsOpen(false)} />}
        </div>
    )
}
