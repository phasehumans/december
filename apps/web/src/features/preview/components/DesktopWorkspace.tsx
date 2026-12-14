import { ChevronDown } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { ComputerMenu, type ComputerMenuRow } from './computer/ComputerMenu'
import {
    ComputerBackdrop,
    ComputerNote,
    ComputerPointerMark,
    ComputerPresencePill,
    ComputerStartScreen,
    ComputerStateCard,
    ComputerStepPictures,
    ComputerStepSlider,
    ComputerSwitch,
    ComputerTakeOver,
    computerCardButtonClass,
    computerCardLinkClass,
    computerLineButtonClass,
    computerWallpaperButtonClass,
    computerWallpaperErrorClass,
    groupSteps,
    SelectAreaLayer,
    type ComputerBackdropTone,
    type StepGroup,
} from './computer/ComputerParts'
import {
    ComputerChip,
    ComputerFloatingBar,
    ComputerKeyRow,
    ComputerPanArrows,
    ComputerStepList,
    ComputerStepsPanel,
    ComputerTurnButton,
} from './computer/ComputerPhone'
import {
    ComputerScreenSlot,
    WithComputerStream,
    useComputerStream,
    useComputerViewer,
} from './computer/ComputerStream'
import { WorkspaceSubBar } from './WorkspaceSubBar'

import type { BrowserStep, MachineStatus } from '@/features/preview/api/workspace'
import type { ListArtKind } from '@/features/sessions/components/ListParts'

import { useAppStore } from '@/app/store'
import { SCREEN_AREA_TEXT, requestAddToPrompt } from '@/features/chat/lib/promptRequest'
import { browserProfileAPI, screenAPI } from '@/features/preview/api/screen'
import { workspaceAPI } from '@/features/preview/api/workspace'
import { useAgentOnScreen } from '@/features/preview/hooks/useComputerActivity'
import { useComputerMachine } from '@/features/preview/hooks/useComputerMachine'
import { useControlKeys } from '@/features/preview/hooks/useComputerScreen'
import { useAutoHide, useControlZoom, usePhoneZoom } from '@/features/preview/hooks/usePhoneZoom'
import { useIsLandscapePhone } from '@/features/preview/hooks/usePinchZoom'
import { usePreviewPorts, previewUrlForPort } from '@/features/preview/hooks/usePreviewPorts'
import { useScreenFeed } from '@/features/preview/hooks/useScreenFeed'
import { sendScreenSize, useScreenFit } from '@/features/preview/hooks/useScreenFit'
import { readStepPicture, useStepPictures } from '@/features/preview/hooks/useStepPictures'
import { onComputerPortRequest } from '@/features/preview/lib/computerPortRequest'
import {
    SCREEN_FILE_MAX_BYTES,
    SCREEN_FILE_MAX_MB,
    SCREEN_SIZE_LIMITS,
    SCREEN_SIZE_PRESETS,
    SCREEN_TAB_MAX_WIDTH,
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
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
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
/** CT4-B: the line moves through every step the server keeps */
const ALL_STEPS = 300
const NOTE_MS = 3000
/** AS3-A: a click while the session is still loading waits this long for its status */
const START_REQUEST_WAIT_MS = 5000
/** TO1-B: how long "Click You to use the computer" stays in the line */
const HINT_MS = 3000
/** the pictures read before the row says which ones are in view */
const FIRST_PICTURES = 10
/** MB1-B: upright on a phone the picture takes at most this part of the tab's height */
const PHONE_PICTURE_PART = 0.55
/**
 * MB2-B + MB3-C: while a phone watches, noVNC's canvas fills its box by CSS. noVNC sizes the
 * canvas from its box's rect on the page, so under the zoom's transform or in the turned view
 * it would get a wrong size (usePhoneZoom.ts). Never while the user has the screen
 */
const PHONE_WATCH_CANVAS_CLASS = '[&_canvas]:h-full! [&_canvas]:w-full!'
/** MB2-B: a move of the zoomed view that the tab makes (a double tap, the follow) glides */
const ZOOM_GLIDE_CLASS =
    'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out'

/**
 * RN3 + CS1-B: a passing state (the stream opens, or opens again) says nothing for `ms`: most
 * drops end before that and are never seen. "Try now" comes after `tryNowMs` of waiting. An
 * object so tests can shorten them
 */
export const computerQuiet = { ms: 1_500, tryNowMs: 10_000, reopenMs: 6_000 }

/** true once `value` has held for `waitMs`; false again as soon as it ends */
const useDelayedFlag = (value: boolean, waitMs: number) => {
    const [flag, setFlag] = useState(false)
    useEffect(() => {
        if (!value) {
            setFlag(false)
            return
        }
        const timer = setTimeout(() => setFlag(true), waitMs)
        return () => clearTimeout(timer)
    }, [value, waitMs])
    return value && flag
}

/**
 * what shows over the screen's box in a state: the picture behind (the last one, or the
 * wallpaper when `picture` is null) and, after the quiet time, one doodle card (DL-A)
 */
interface StateLook {
    tone: ComputerBackdropTone
    picture: string | null
    pictureTestId?: string
    /** the words of the line under the screen */
    line: string
    lineTone?: 'red'
    card?: {
        testId: string
        art: ListArtKind
        title: string
        sub?: string
        error?: string | null
        isPassing?: boolean
        actions?: React.ReactNode
    }
}

/** SP2: the steps read from the server, with the newer ones that came as events meanwhile */
const mergeSteps = (fetched: BrowserStep[], local: BrowserStep[]) => {
    const known = new Set(fetched.map((step) => step.id))
    const newest = fetched[fetched.length - 1]?.at ?? 0
    const extra = local.filter((step) => !known.has(step.id) && step.at >= newest)
    return extra.length > 0 ? [...fetched, ...extra] : fetched
}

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

const DesktopWorkspaceView: React.FC<DesktopWorkspaceProps> = ({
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
    // the phone layout (upright or sideways). MB4-B: a phone can take the screen too, so this
    // says nothing about control: only the layout, and what stays the desktop's (Select area,
    // Pop out, Full screen, files dropped on the screen, Screen size, the slider line)
    const isPhoneLayout = isPhone || isLandscapePhone
    const isPortraitPhone = isPhone && !isLandscapePhone
    // MB3-C: the sideways view on a phone held upright (rotation locked): the screen turned
    // 90 degrees with CSS. It only watches: noVNC reads a touch on a turned canvas wrong
    const [isTurned, setIsTurned] = useState(false)
    const isRotated = isTurned && isPortraitPhone
    // MB3-B: the step list and the ⋯ menu of the sideways view (its bar stays while one is open)
    const [isSideListOpen, setIsSideListOpen] = useState(false)
    const [isSideMenuOpen, setIsSideMenuOpen] = useState(false)
    // RN2-B: the session's one stream, held above the tabs
    const stream = useComputerStream()
    const { screen, computer, scale, setScale } = stream
    const machine = useComputerMachine({ sessionId: promptSessionId, machineStatus })

    const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false)
    const [diagnosticsTab, setDiagnosticsTab] = useState<'console' | 'network'>('console')
    // TM4 + TM3-B: a localhost:port link in the Terminal opens in the desktop's Chromium
    const [pendingPort, setPendingPort] = useState<number | null>(null)
    useEffect(() => onComputerPortRequest((port) => setPendingPort(port)), [])
    // every step the server keeps (CT4-B)
    const [allSteps, setAllSteps] = useState<BrowserStep[]>([])
    // a step picked in the strip: its picture shows until it is picked again
    // `seen`: how many steps there were when the look back began (ST3-B: "2 new")
    const [openStep, setOpenStep] = useState<{
        id: string
        src: string | null
        seen: number
    } | null>(null)
    // ST2-G: Steps turns the line under the screen into the slider and opens the pictures
    const [isStripOpen, setIsStripOpen] = useState(false)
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
    // TO1-B: a click on a screen the agent has: the switch flashes, the line says how
    const [nudge, setNudge] = useState(0)
    const [isHintShown, setIsHintShown] = useState(false)
    // the groups of the pictures row that are in view (their pictures are read)
    const [pictureRange, setPictureRange] = useState<{ first: number; last: number } | null>(null)
    const stageSize = useElementSize(stage)
    // shown, and with room: false for the copy of the tab in the layout that CSS hides
    const isOnPage = isVisible && stageSize.width > 0 && stageSize.height > 0
    // MB1-B: the tab's own size, for the height of a phone's picture
    const rootSize = useElementSize(isPortraitPhone ? root : null)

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
        setPictureRange(null)
        setIsHintShown(false)
        setIsTurned(false)
        setIsSideListOpen(false)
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

    // SP2: the steps are read once when the tab shows; each new step then comes from its
    // event (the pointer), not from a new read of up to 300 rows
    useEffect(() => {
        if (!effectiveSessionId || !isVisible) return
        let isCurrent = true
        workspaceAPI
            .getBrowserSteps(effectiveSessionId, ALL_STEPS)
            .then((next) => {
                if (!isCurrent) return
                setAllSteps((prev) => mergeSteps(next, prev))
                // a step opened before the list was read (from a chat row) has seen them all
                setOpenStep((prev) =>
                    prev && prev.seen < next.length ? { ...prev, seen: next.length } : prev
                )
            })
            .catch((error: unknown) => {
                console.warn('[DesktopWorkspace] could not read the browser steps', error)
            })
        return () => {
            isCurrent = false
        }
    }, [effectiveSessionId, isVisible])
    const newStep = screen.pointer
    useEffect(() => {
        if (!newStep?.stepId || !isVisible) return
        setAllSteps((prev) =>
            prev.some((step) => step.id === newStep.stepId)
                ? prev
                : [
                      ...prev,
                      {
                          id: newStep.stepId,
                          action: newStep.action,
                          label: newStep.label,
                          url: '',
                          title: '',
                          at: newStep.at,
                          x: newStep.x ?? null,
                          y: newStep.y ?? null,
                      },
                  ].slice(-ALL_STEPS)
        )
    }, [newStep, isVisible])
    const stepCountRef = React.useRef(0)
    useEffect(() => {
        stepCountRef.current = allSteps.length
    }, [allSteps.length])
    const openIndex = openStep ? allSteps.findIndex((step) => step.id === openStep.id) : -1
    // ST4-B: steps with the same words in a row share one picture
    const stepGroups = useMemo(() => groupSteps(allSteps), [allSteps])
    // MB1-B: a phone shows the steps as a list, never the row of pictures
    const stripShown = isStripOpen && !isPhoneLayout && stepGroups.length > 0
    const picturedSteps = useMemo(() => {
        if (!stripShown) return []
        const first = pictureRange?.first ?? Math.max(0, stepGroups.length - FIRST_PICTURES)
        const last = pictureRange?.last ?? stepGroups.length
        return stepGroups.slice(first, last + 1).map((group) => group.step)
    }, [stripShown, stepGroups, pictureRange])
    const stepPictures = useStepPictures(effectiveSessionId, picturedSteps)
    const handlePictureRange = useCallback((first: number, last: number) => {
        setPictureRange((prev) =>
            prev && prev.first === first && prev.last === last ? prev : { first, last }
        )
    }, [])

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
            setOpenStep((prev) => ({
                id: stepId,
                src: null,
                seen: prev?.seen ?? stepCountRef.current,
            }))
            if (!effectiveSessionId) return
            void readStepPicture(effectiveSessionId, stepId).then((src) => {
                setOpenStep((prev) => {
                    if (prev?.id !== stepId) return prev
                    return src ? { ...prev, src } : null
                })
            })
        },
        [effectiveSessionId]
    )

    // a chat step row asks to open the Computer on its step (task J, DT4-A); the strip opens
    // with it, so the scrub line and Live are there
    useEffect(() => {
        // the tab is mounted twice (the phone and the desktop layout, one hidden by CSS): only
        // the copy that is on the page takes the request, else the hidden one swallows it
        if (!effectiveSessionId || !isOnPage) return
        const take = () => {
            const stepId = takeComputerStepRequest(effectiveSessionId)
            if (!stepId) return
            showStep(stepId)
            setIsStripOpen(true)
        }
        take()
        return onComputerStepRequest(take)
    }, [effectiveSessionId, showStep, isOnPage])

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

    // MB4-B: on a phone too; not in the turned view (MB3-C)
    const hasControl = screen.control === 'user' && !isRotated
    // the stream opens while the tab shows and has room; it closes a while after no view
    // of it is on screen (RN1-B, RN2-B)
    useComputerViewer('tab', isVisible, stageSize.width > 0 && stageSize.height > 0, isRotated)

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
    const canAct = isConnected && !isPhoneLayout
    // MB3-C: the turned view is of a stream the agent has, on a phone held upright
    const controlMode = screen.control
    useEffect(() => {
        if (!isStream || !isPortraitPhone || controlMode === 'user') setIsTurned(false)
    }, [isStream, isPortraitPhone, controlMode])

    // AS1-B + AS3-A: a click on the Computer tab (or Test the app, Open on the computer) wakes a
    // paused computer at once; a page load on the tab never does
    const [startRequestAt, setStartRequestAt] = useState<number | null>(null)
    useEffect(() => {
        // only the copy on the page: its refusal and Cancel must show where the user looks
        if (!isOnPage) return
        const take = () => {
            if (takeComputerStartRequest([effectiveSessionId, promptSessionId])) {
                setStartRequestAt(Date.now())
            }
        }
        take()
        return onComputerStartRequest(take)
    }, [effectiveSessionId, promptSessionId, isOnPage])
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
        enabled: isConnected && isVisible && !isPhoneLayout,
        stage: stageSize,
        current: computer.screenSize,
        pickedByUser: isUserSize,
        // RN5-B: the screen takes the tab's shape when the tab opens and when full screen
        // starts or ends; a divider drag only scales the picture
        fitKey: `${isVisible ? 'open' : 'hidden'}:${isFullScreen ? 'full' : 'tab'}`,
        // SP5-B: 1280 wide in the tab, up to the server's limit in full screen
        widest: isFullScreen ? SCREEN_SIZE_LIMITS.maxWidth : SCREEN_TAB_MAX_WIDTH,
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

    // TO1-B: the hint goes by itself, and when the user has the screen
    useEffect(() => {
        if (!isHintShown) return
        const timer = setTimeout(() => setIsHintShown(false), HINT_MS)
        return () => clearTimeout(timer)
    }, [isHintShown, nudge])
    useEffect(() => {
        if (hasControl) setIsHintShown(false)
    }, [hasControl])

    // ST3-B: Esc closes the steps and goes back to live; the arrow keys move one step
    const closeStrip = useCallback(() => {
        setIsStripOpen(false)
        setOpenStep(null)
    }, [])
    const stripKeys = isStripOpen && !isPhoneLayout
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

    useControlKeys({
        // MB4-B: Esc twice is the desktop's; a phone has Give back and the switch
        active: hasControl && isConnected && !isPhoneLayout,
        element: screenFrame,
        onEscTwice: () => void computer.setControl('agent'),
        onPaste: (text) => {
            computer.pasteText(text)
        },
    })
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

    const goLive = useCallback(() => setOpenStep(null), [])
    /** the slider and its arrows: a place in the whole list; past the end is live */
    const pickStepAt = (index: number) => {
        if (allSteps.length === 0) return
        if (index >= allSteps.length - 1 && isConnected) {
            goLive()
            return
        }
        const step = allSteps[Math.max(0, Math.min(index, allSteps.length - 1))]
        if (step) showStep(step.id)
    }
    /** a picture of the row: its step, or back to live from the one that is open */
    const handlePickGroup = (group: StepGroup) => {
        const isOpen = openIndex >= group.start && openIndex <= group.end
        if (isOpen || (group.end >= allSteps.length - 1 && isConnected)) {
            goLive()
            return
        }
        showStep(group.step.id)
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

    // DT11-A, DT12-A, BAR2-A + MN2-B: the ⋯ menu, ten rows at most: "Open app", "Screen size"
    // and "Restart" hold their own rows. Nothing was removed
    const menuGroups: ComputerMenuRow[][] = []
    if (effectiveSessionId) {
        const sid = effectiveSessionId
        // BAR2-A + SW2-A + G4: the app first. A phone opens it in its own browser (ONE4-B)
        if (isReady && appPorts.length > 0) {
            const appRows: ComputerMenuRow[] = appPorts
                .filter((app) => app.running)
                .map((app) => {
                    const inBrowser = () =>
                        void window.open(appUrl(app.port), '_blank', 'noopener,noreferrer')
                    if (isPhoneLayout) {
                        return {
                            id: `open-${app.port}`,
                            label: `Open app :${app.port}`,
                            onClick: inBrowser,
                        }
                    }
                    return {
                        id: `open-${app.port}`,
                        label: `Open app :${app.port}`,
                        children: [
                            {
                                id: `computer-${app.port}`,
                                label: 'On the computer',
                                onClick: () =>
                                    void runAction(
                                        () => screenAPI.openPort(sid, app.port),
                                        `Could not open :${app.port}`
                                    ),
                            },
                            {
                                id: `browser-${app.port}`,
                                label: `Open :${app.port} in your browser`,
                                onClick: inBrowser,
                            },
                            {
                                id: `copy-${app.port}`,
                                label: 'Copy link',
                                onClick: () => copyText(appUrl(app.port)),
                            },
                        ],
                    }
                })
            for (const app of appPorts.filter((item) => !item.running)) {
                appRows.push({
                    id: `stopped-${app.port}`,
                    label: `App :${app.port} · not running`,
                    disabled: true,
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
        // SZ3-C Full screen, RC8-A Pop out
        if (isStream && !isPhoneLayout) {
            const viewRows: ComputerMenuRow[] = [
                {
                    id: 'full-screen',
                    label: isFullScreen ? 'Leave full screen' : 'Full screen',
                    onClick: toggleFullScreen,
                },
            ]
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
                    label: 'Save screenshot to artifacts',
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
                confirmLabel: 'Keep logins for this repository? Click again',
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
        // DT6-A Fit / 100% (how the picture is shown), then SZ1-C + Q1: the screen's own
        // size, the tab's shape or a fixed size that stays until Fit the tab
        if (isStream && !isPhoneLayout) {
            const sizeRows: ComputerMenuRow[] = (['fit', 'real'] as const).map((option) => ({
                id: `scale-${option}`,
                label: option === 'fit' ? 'Fit' : '100%',
                checked: scale === option,
                onClick: () => setScale(option),
            }))
            if (canAct) {
                const { width, height } = computer.screenSize
                sizeRows.push(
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
                        checked: isUserSize && width === preset.width && height === preset.height,
                        onClick: () =>
                            void runAction(
                                () => sendScreenSize(sid, { ...preset, source: 'user' }),
                                'Could not change the screen size'
                            ),
                    }))
                )
            }
            menuGroups.push([{ id: 'screen-size', label: 'Screen size', children: sizeRows }])
        }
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
                    id: 'restart',
                    label: 'Restart',
                    children: [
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
                            // Q #2: Starting before the call; the server's live event may come
                            // before its answer, so the answer never sets the state back
                            onClick: () => {
                                updateComputerScreen(sid, { status: 'starting', step: null })
                                void runAction(async () => {
                                    try {
                                        await screenAPI.restart(sid, 'screen')
                                    } catch (error) {
                                        // GET /screen says what the screen is now
                                        updateComputerScreen(sid, {
                                            status: 'unknown',
                                            step: null,
                                        })
                                        throw error
                                    }
                                }, 'Could not restart the screen')
                            },
                        },
                    ],
                },
            ])
        }
    }
    const hasMenu = Boolean(effectiveSessionId) && menuGroups.some((group) => group.length > 0)

    const hasStartFailure = Boolean(screen.startError || computer.startError)

    // SZ2-B + MB1-B: the screen fills the stage edge to edge, on a phone too
    const fitBox =
        !isPhoneLayout && scale === 'real'
            ? computer.screenSize
            : fitScreen(
                  { width: Math.max(0, stageSize.width), height: Math.max(0, stageSize.height) },
                  computer.screenSize
              )
    // the stream is what shows now: not a step's picture, not a state
    const isLiveNow = isConnected && !openStep
    const pointerShown = isLiveNow && !hasControl
    const pointerAt = pointerPlace(pointer, computer.screenSize)
    const hasPointerPlace = Boolean(pointerAt)

    // DT13-A + MB3-B: a phone turned sideways shows the screen alone with one floating bar;
    // MB3-C: so does the turned view of a phone held upright
    const isPhoneFullScreen = (isLandscapePhone || isRotated) && isStream
    useEffect(() => {
        if (isPhoneFullScreen) return
        setIsSideListOpen(false)
        setIsSideMenuOpen(false)
    }, [isPhoneFullScreen])
    // MB2-B: a watched screen zooms with a CSS transform (pinch, double tap) and follows the
    // agent's pointer. MB4-B: no transform while the user has the screen (usePhoneZoom.ts
    // says what noVNC does with one)
    const zoom = usePhoneZoom({
        enabled: isPhoneLayout && isStream && !hasControl,
        box: fitBox,
        rotated: isRotated && isPhoneFullScreen,
        followPoint: pointerAt
            ? {
                  x: (pointerAt.left / 100) * fitBox.width,
                  y: (pointerAt.top / 100) * fitBox.height,
              }
            : null,
        canFollow: pointerShown,
    })
    // MB4-B: the user has the screen on a phone: the box itself is 2x in a stage that scrolls
    const userHasScreen = hasControl && isConnected
    const controlZoom = useControlZoom({
        active: isPhoneLayout && userHasScreen,
        stage,
        view: stageSize,
        base: fitBox,
        focus: zoom.focusPoint,
    })
    const box = isPhoneLayout && controlZoom.isZoomed ? controlZoom.box : fitBox
    // MB4-B: the user took the screen on a phone: every transform is gone now, and noVNC
    // measures its box again, so a touch lands where the finger is
    const { refit } = computer
    const phoneHasScreen = isPhoneLayout && userHasScreen
    useEffect(() => {
        if (phoneHasScreen) refit()
    }, [phoneHasScreen, refit])
    // MB3-B: the sideways bar hides after 3 s with no touch; not while its list or menu is
    // open, and not while the user has the screen (it holds the switch and the keys)
    const sideBar = useAutoHide(
        isPhoneFullScreen,
        isSideListOpen || isSideMenuOpen || userHasScreen
    )
    // MB1-B: upright on a phone the picture is edge to edge at the top, in the screen's own
    // shape; the line, the keys and the step list take the rest of the tab
    const phoneStageHeight =
        isPortraitPhone && !isPhoneFullScreen
            ? Math.min(
                  Math.round(
                      (rootSize.width * computer.screenSize.height) /
                          Math.max(1, computer.screenSize.width)
                  ),
                  Math.round(rootSize.height * PHONE_PICTURE_PART)
              )
            : null
    // G5 + AN1-B: the agent works on the screen now: a thin blue frame that breathes
    const agentActing = pointerShown && agent.onScreen && Boolean(pointer || agent.lastStep)

    // RN3 + CS1-B: the stream opens (or opens again): nothing is said for 1.5 s, then the
    // card; "Try now" after 10 s of waiting between the tries
    // TS1: counted only while the tab shows (else a stream closed while you were away says its
    // card the moment you come back), and a stream this app closed itself gets 6 s, not 1.5
    const isOpening = isVisible && view === 'live' && !isConnected
    const isOpeningSaid = useDelayedFlag(
        isOpening,
        computer.isReopening ? computerQuiet.reopenMs : computerQuiet.ms
    )
    const canTryNow = useDelayedFlag(
        isOpening && computer.downSince !== null,
        computerQuiet.tryNowMs
    )

    const cardButton = (label: string, onClick: () => void, disabled = false) => (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className={computerCardButtonClass}
        >
            {label}
        </button>
    )
    const cancelLink = machine.phase !== 'idle' && (
        <button
            type="button"
            onClick={() => void machine.cancel()}
            disabled={machine.isCancelling}
            className={computerCardLinkClass}
        >
            Cancel
        </button>
    )

    // DL-A: every state is one doodle card on the grey last picture. DW-A: a computer with no
    // picture yet starts on the December wallpaper with its named steps instead
    let look: StateLook | null = null
    let startScreen: React.ReactNode = null
    const startingLook = (title: string, testId: string): StateLook | null => {
        if (!lastPicture) return null
        return {
            tone: 'grey',
            picture: lastPicture,
            line: title,
            card: { testId, art: 'starting', title, isPassing: true },
        }
    }
    switch (view) {
        case 'live': {
            if (isConnected) break
            const title = computer.hasConnected ? 'Reconnecting' : 'Connecting'
            look = {
                // the first 1.5 s: the last picture as it was, no card
                tone: isOpeningSaid ? 'grey' : 'plain',
                picture: lastPicture,
                // TS1: our own reopen says so in the line at once; the card waits
                line: isOpeningSaid || computer.isReopening ? title : '',
                card: isOpeningSaid
                    ? {
                          testId: 'computer-connecting',
                          art: computer.hasConnected
                              ? 'computerReconnecting'
                              : 'computerConnecting',
                          title,
                          isPassing: true,
                          actions: canTryNow && (
                              <button
                                  type="button"
                                  onClick={computer.tryNow}
                                  className={computerCardLinkClass}
                              >
                                  Try now
                              </button>
                          ),
                      }
                    : undefined,
            }
            break
        }
        case 'lost':
            look = {
                tone: 'dim',
                picture: lastPicture,
                line: 'Not connected',
                lineTone: 'red',
                card: {
                    testId: 'computer-lost',
                    art: 'computerLost',
                    title: 'Connection lost',
                    sub: computer.downSince !== null ? 'Tried for 2 min.' : undefined,
                    actions: cardButton('Reconnect', computer.reconnect),
                },
            }
            break
        case 'waking':
            look = {
                tone: 'grey',
                picture: lastPicture,
                line: 'Waking the computer',
                card: {
                    testId: 'computer-waking',
                    art: 'computerConnecting',
                    title: 'Waking the computer',
                    isPassing: true,
                    error: machine.cancelError,
                    actions: cancelLink,
                },
            }
            break
        case 'machine-starting': {
            look = startingLook('Starting the computer', 'desktop-starting')
            if (look?.card) {
                look.card.error = machine.cancelError
                look.card.actions = cancelLink
            } else {
                startScreen = (
                    <ComputerStartScreen step={null} size={box} testId="desktop-starting">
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
                    </ComputerStartScreen>
                )
            }
            break
        }
        case 'refused': {
            const refusal = machine.refusal!
            look = {
                tone: 'dim',
                picture: lastPicture,
                line: refusal.kind === 'no_credits' ? 'No credits left' : 'Not started',
                lineTone: 'red',
                card: {
                    testId: 'computer-refused',
                    art:
                        refusal.kind === 'no_credits'
                            ? 'payments'
                            : refusal.kind === 'sandbox_limit'
                              ? 'sandbox'
                              : 'computerLost',
                    title: refusal.text,
                    actions:
                        refusal.kind === 'no_credits' ? (
                            cardButton('Add credits', () => setIsCreditsOpen(true))
                        ) : refusal.kind === 'sandbox_limit' ? (
                            <a
                                href="/sessions"
                                className={cn(computerCardButtonClass, 'inline-flex items-center')}
                            >
                                Stop another session
                            </a>
                        ) : (
                            cardButton(
                                'Try again',
                                () =>
                                    void (machineStatus === 'paused'
                                        ? machine.wake()
                                        : machine.start())
                            )
                        ),
                },
            }
            break
        }
        case 'paused':
            // a page load on a paused computer: one click wakes it (AS3-A)
            look = {
                tone: 'dim',
                picture: lastPicture,
                line: 'Paused',
                card: {
                    testId: 'desktop-paused',
                    art: 'paused',
                    title: 'Paused',
                    sub: 'Files and logins are kept.',
                    // while it still pauses, a resume would find it running
                    actions:
                        machineStatus === 'paused' &&
                        cardButton('Resume', () => void machine.wake()),
                },
            }
            break
        case 'no-machine':
            // G3 + AS2-B: no machine yet; one button really starts one
            look = {
                tone: 'dim',
                picture: null,
                line: 'No computer yet',
                card: {
                    testId: 'computer-none',
                    art: 'browser',
                    title: 'No computer yet',
                    actions: cardButton('Start computer', () => void machine.start()),
                },
            }
            break
        case 'sleeping': {
            // CS3-B: the tab wakes it by itself; only a wake that failed asks for a click
            const picture = sleepPicture || lastPicture
            const failed = Boolean(computer.startError)
            look = {
                tone: failed ? 'dim' : 'grey',
                picture,
                line: failed ? 'The screen is asleep' : 'Waking the screen',
                card: {
                    testId: 'desktop-sleeping',
                    art: 'computerAsleep',
                    title: failed ? 'The screen is asleep' : 'Waking the screen',
                    isPassing: !failed,
                    error: computer.startError,
                    actions:
                        (failed || isPhoneLayout) &&
                        cardButton('Wake', () => void computer.start(), computer.isStartPending),
                },
            }
            break
        }
        case 'screen-starting':
            if (isStartStuck) {
                look = {
                    tone: 'dim',
                    picture: lastPicture,
                    line: 'The screen did not start',
                    lineTone: 'red',
                    card: {
                        testId: 'computer-off',
                        art: 'computerLost',
                        title: 'The screen did not start.',
                        actions: cardButton('Try again', () => {
                            setStartRound((round) => round + 1)
                            void computer.start()
                        }),
                    },
                }
                break
            }
            // CS4-B: a screen that starts again while you watch keeps its last picture
            look = startingLook(
                computer.hasConnected ? 'Restarting the screen' : 'Starting the screen',
                'computer-start-screen'
            )
            if (!look) startScreen = <ComputerStartScreen step={screen.step} size={box} />
            break
        case 'ended':
            // G6: the session's computer stopped
            look = {
                tone: 'dim',
                picture: lastPicture,
                line: 'Computer stopped',
                card: {
                    testId: 'computer-ended',
                    art: 'computerStopped',
                    title: 'Computer stopped',
                    sub: 'The session ended.',
                    actions: cardButton('Start computer', () => void machine.start()),
                },
            }
            break
        default: {
            // off on a running computer: it starts by itself, or says why it did not (Try
            // again), or was stopped (Start screen). The old picture feed shows as it is
            if (isFeedLive && !hasStartFailure && !computer.isStartPending) {
                look = {
                    tone: 'plain',
                    picture: feed.frame!.src,
                    pictureTestId: 'desktop-live-frame',
                    line: '',
                }
                break
            }
            if (computer.isStartPending && !hasStartFailure) {
                look = startingLook('Starting the screen', 'computer-start-screen')
                if (!look) startScreen = <ComputerStartScreen step={null} size={box} />
                break
            }
            const failure = screen.startError
            const title =
                failure?.text ?? (computer.startError ? 'The screen did not start.' : undefined)
            const canTry = failure?.kind !== 'no_screen'
            look = {
                tone: 'dim',
                picture: lastPicture,
                line: title ? 'The screen did not start' : 'The screen is off',
                lineTone: title ? 'red' : undefined,
                card: {
                    testId: 'computer-off',
                    art: title ? 'computerLost' : 'computerStopped',
                    title: title ?? 'The screen is off',
                    error: failure?.text ? computer.startError : null,
                    actions:
                        canTry &&
                        cardButton(
                            title ? 'Try again' : 'Start screen',
                            () => void computer.start()
                        ),
                },
            }
        }
    }

    // CT5-B: an idle screen offers Take over on hover (a click anywhere on it takes over);
    // never while the agent works, on a phone, or while you look back at the steps
    const canTakeOver =
        isLiveNow &&
        !isPhoneLayout &&
        !hasControl &&
        !isSelecting &&
        !isStripOpen &&
        !agent.onScreen &&
        !isGenerating

    // TO1-B: a click on a screen the agent works on takes nothing; it says how to take it
    const handleScreenPress = () => {
        if (isPhoneLayout || hasControl || !isLiveNow || isSelecting) return
        setNudge((count) => count + 1)
        setIsHintShown(true)
    }

    const frame = (
        <div
            ref={setScreenFrame}
            data-testid="computer-screen"
            data-view={view}
            data-control={hasControl ? 'user' : 'agent'}
            data-agent-acting={agentActing || undefined}
            className={cn(
                'relative shrink-0 m-auto bg-black overflow-hidden',
                // MB2-B + MB4-B: the browser itself never scrolls or zooms from a touch here
                isPhoneLayout && 'touch-none',
                hasControl && isLiveNow && 'outline outline-2 -outline-offset-2 outline-[#87B2F4]',
                !hasControl &&
                    agentActing &&
                    'computer-breathe outline outline-2 -outline-offset-2 outline-[#0066F5]'
            )}
            style={{ width: box.width, height: box.height }}
            {...zoom.handlers}
        >
            <div
                className={cn('absolute inset-0', zoom.isGliding && ZOOM_GLIDE_CLASS)}
                style={zoom.style}
                onPointerDown={handleScreenPress}
            >
                <div
                    ref={setVncBox}
                    data-testid="computer-vnc"
                    className={cn(
                        'absolute inset-0',
                        (!isConnected || openStep) && 'invisible',
                        isPhoneLayout && !hasControl && PHONE_WATCH_CANVAS_CLASS
                    )}
                >
                    <ComputerScreenSlot
                        host={stream.host}
                        isActive={isVisible}
                        className="absolute inset-0"
                    />
                </div>
                {/* RC2-A: the arrow with its "December" pill; no place yet: the pill alone */}
                {pointerShown && hasPointerPlace && (
                    <ComputerPointerMark pointer={pointer} screenSize={computer.screenSize} />
                )}
            </div>
            {pointerShown && !hasPointerPlace && agent.onScreen && <ComputerPresencePill />}
            {canTakeOver && (
                <ComputerTakeOver
                    isBusy={computer.isControlPending}
                    onTakeOver={() => void computer.setControl('user')}
                />
            )}
            {!openStep && startScreen}
            {!openStep && look && (
                <div className="absolute inset-0 z-[11]">
                    <ComputerBackdrop
                        picture={look.picture}
                        tone={look.tone}
                        testId={look.pictureTestId}
                    />
                </div>
            )}
            {!openStep && look?.card && (
                <ComputerStateCard
                    art={look.card.art}
                    title={look.card.title}
                    sub={look.card.sub}
                    error={look.card.error}
                    isPassing={look.card.isPassing}
                    isPhone={isPhoneLayout}
                    testId={look.card.testId}
                >
                    {look.card.actions}
                </ComputerStateCard>
            )}
            {openStep && (
                <div
                    className={cn(
                        'absolute inset-0 z-[13] bg-black',
                        zoom.isGliding && ZOOM_GLIDE_CLASS
                    )}
                    // MB2-B: a step's picture zooms like the live screen
                    style={zoom.style}
                >
                    {openStep.src ? (
                        <img
                            data-testid="desktop-screenshot-image"
                            src={openStep.src}
                            alt="The agent's screen at this step"
                            className="computer-fade-in h-full w-full object-contain select-none"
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

    // DT1-B + SW1-B: who has the screen, one click either way. MB4-B: on a phone too; not
    // in the turned view (MB3-C), which only watches
    const controlSwitch = !isRotated && (
        <ComputerSwitch
            hasControl={hasControl}
            canTake={isConnected}
            isBusy={computer.isControlPending}
            error={computer.controlError}
            nudge={nudge}
            onAgent={() => void computer.setControl('agent')}
            onUser={() => void computer.setControl('user')}
        />
    )

    // BAR1 + MN1-A: the bar has Agent | You and ⋯, nothing else
    const bar = (Boolean(controlSwitch) || hasMenu) && (
        <WorkspaceSubBar
            status={null}
            label=""
            leading={controlSwitch}
            className={cn(
                'z-20',
                hasControl && 'bg-[#15233A]',
                isFullScreen && 'absolute inset-x-0 top-0 z-40 bg-[#191919]/85 backdrop-blur-sm'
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

    // ST1-B: one line under the screen, always there: what happens now on the left, the Steps
    // button and Live on the right. Nothing covers the picture
    const stepCount = allSteps.length
    const shownIndex = openIndex >= 0 ? openIndex : stepCount - 1
    const shownStep = shownIndex >= 0 ? allSteps[shownIndex] : undefined
    const showSlider = isStripOpen && !isPhoneLayout && stepCount > 0
    const newSteps = openStep ? Math.max(0, stepCount - openStep.seen) : 0
    let nowText = ''
    let nowDot = 'bg-[#5E5D5C]'
    if (isHintShown && !hasControl) {
        nowText = 'Click You to use the computer'
        nowDot = 'bg-[#87B2F4]'
    } else if (userHasScreen) {
        // TO2-B: said for as long as the user has control
        // MB4-B: Esc twice is the desktop's; a phone has Give back beside these words
        nowText = isPhoneLayout
            ? 'You have the screen · the agent waits'
            : 'You have the screen · the agent waits · Esc twice to give it back'
        nowDot = 'bg-[#87B2F4]'
    } else if (openStep && shownStep) {
        nowText = `Step ${shownIndex + 1} of ${stepCount} · ${shownStep.label || shownStep.action}`
    } else if (look) {
        nowText = look.line
        if (look.lineTone === 'red') nowDot = 'bg-[#F87171]'
    } else if (isConnected) {
        nowText = pointer?.label || agent.lastStep?.label || (agent.onScreen ? 'Working' : 'Ready')
        if (agent.onScreen) nowDot = 'bg-[#4ADE80] motion-safe:animate-pulse'
    }
    const line = !isPhoneFullScreen && (
        <div
            data-testid="computer-line"
            className="flex h-[34px] shrink-0 items-center gap-2 border-t border-[#262626] bg-[var(--ws-bg,#191919)] px-3 text-[12.5px] text-[#C9C8C6]"
        >
            {showSlider ? (
                <>
                    <ComputerStepSlider
                        count={stepCount}
                        index={openIndex >= 0 ? openIndex : null}
                        onPick={pickStepAt}
                    />
                    <span data-testid="computer-step-place" className="min-w-0 flex-1 truncate">
                        {shownStep
                            ? `${shownIndex + 1} / ${stepCount} · ${shownStep.label || shownStep.action}`
                            : ''}
                    </span>
                </>
            ) : (
                <>
                    <i
                        aria-hidden
                        className={cn('block h-1.5 w-1.5 shrink-0 rounded-full', nowDot)}
                    />
                    <span
                        data-testid="computer-now"
                        role="status"
                        className="min-w-0 flex-1 truncate"
                    >
                        {nowText}
                    </span>
                </>
            )}
            {userHasScreen && !showSlider && (
                <button
                    type="button"
                    onClick={() => void computer.setControl('agent')}
                    disabled={computer.isControlPending}
                    className={computerLineButtonClass}
                >
                    Give back
                </button>
            )}
            {stepCount > 0 && !isPhoneLayout && (
                <button
                    type="button"
                    data-testid="computer-steps-button"
                    aria-expanded={isStripOpen}
                    onClick={() => (isStripOpen ? closeStrip() : setIsStripOpen(true))}
                    className={cn(
                        computerLineButtonClass,
                        isStripOpen && 'border-[#555] bg-[#333231]'
                    )}
                >
                    Steps <span className="text-[#A3A2A0]">{stepCount}</span>
                </button>
            )}
            {/* ST3-B: one place, always the same: Live, or the way back to it */}
            {openStep ? (
                <button
                    type="button"
                    data-testid="computer-back-live"
                    onClick={goLive}
                    className="inline-flex h-6 shrink-0 items-center rounded-[6px] bg-[#0066F5] px-2.5 text-[12px] font-medium text-white hover:bg-[#1A75F6] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#87B2F4]"
                >
                    {isConnected ? 'Back to live' : 'Back'}
                    {newSteps > 0 && ` · ${newSteps} new`}
                </button>
            ) : isConnected ? (
                <span
                    data-testid="computer-live"
                    className="inline-flex shrink-0 items-center gap-1.5 px-1 text-[12px] font-medium text-[#4ADE80]"
                >
                    <i aria-hidden className="block h-1.5 w-1.5 rounded-full bg-[#4ADE80]" />
                    Live
                </span>
            ) : isStream ? (
                <span
                    data-testid="computer-not-live"
                    className="inline-flex shrink-0 items-center gap-1.5 px-1 text-[12px] font-medium text-[#8E8D8C]"
                >
                    <i aria-hidden className="block h-1.5 w-1.5 rounded-full bg-[#5E5D5C]" />
                    Not live
                </span>
            ) : null}
        </div>
    )

    // MB4-B: Paste on a phone: its clipboard goes to the computer, then ctrl+v there
    const pasteFromPhone = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
        if (!clipboard?.readText) {
            showNote('Could not read the clipboard')
            return
        }
        void runAction(async () => {
            computer.pasteText(await clipboard.readText())
        }, 'Could not read the clipboard')
    }
    // MB4-B: one row of keys while the user has the screen on a phone; under the line when
    // upright, over the floating bar when sideways
    const keyRow = isPhoneLayout && userHasScreen && (
        <ComputerKeyRow
            onKey={computer.sendKey}
            onText={computer.typeText}
            onPaste={pasteFromPhone}
            // a tap on the screen keeps the phone's keyboard open
            onKeyboard={(isOpen) => computer.setFocusOnClick(!isOpen)}
            isZoomed={controlZoom.isZoomed}
            onZoom={controlZoom.toggle}
            className={
                isPhoneFullScreen
                    ? 'max-w-full rounded-[11px] border border-[#333] bg-[rgba(17,17,20,.9)] px-2'
                    : undefined
            }
        />
    )
    const stepListIndex = openIndex >= 0 ? openIndex : null
    // what a phone puts over the picture; nothing of it on a desktop
    const phoneParts = isPhoneLayout && (
        <>
            {/* MB2-B: only while a watched live screen is zoomed */}
            {zoom.isZoomed && pointerShown && (
                <ComputerChip
                    testId="computer-follow"
                    label={zoom.isFollowing ? 'Following December' : 'Follow'}
                    isLit={zoom.isFollowing}
                    onClick={zoom.follow}
                />
            )}
            {/* MB4-B: two fingers on the screen are the computer's (they scroll there), so
                the user's zoomed view moves with arrows at its edges. An arrow goes when
                its edge is reached, so no part of the screen stays under one */}
            {userHasScreen && <ComputerPanArrows stage={stage} content={box} view={stageSize} />}
            {/* MB3-C: only watches, so not while the user has the screen */}
            {isPortraitPhone && isStream && !isPhoneFullScreen && !hasControl && (
                <ComputerTurnButton onClick={() => setIsTurned(true)} />
            )}
            {/* MB3-B: one bar at the bottom centre, and the steps over the right third */}
            {isPhoneFullScreen && (
                <>
                    <ComputerStepsPanel
                        isOpen={isSideListOpen}
                        groups={stepGroups}
                        index={stepListIndex}
                        onPick={handlePickGroup}
                    />
                    <ComputerFloatingBar
                        words={nowText}
                        stepCount={stepCount}
                        isListOpen={isSideListOpen}
                        onToggleList={() => setIsSideListOpen((open) => !open)}
                        backLabel={openStep ? (isConnected ? 'Back to live' : 'Back') : null}
                        onBackToLive={goLive}
                        isHidden={sideBar.isHidden}
                        onLeave={isRotated ? () => setIsTurned(false) : undefined}
                        control={controlSwitch}
                        keys={keyRow}
                        menu={
                            hasMenu &&
                            effectiveSessionId && (
                                // the sheet of a phone is under this view and is not there
                                // on a wide sideways phone: the menu opens up from the bar
                                <ComputerMenu
                                    groups={menuGroups}
                                    isPhone={false}
                                    placement="up"
                                    onOpenChange={setIsSideMenuOpen}
                                    loadDownloads={() => screenAPI.downloads(effectiveSessionId)}
                                    downloadUrl={(name) =>
                                        screenAPI.downloadUrl(effectiveSessionId, name)
                                    }
                                />
                            )
                        }
                    />
                </>
            )}
        </>
    )
    const isTurnedView = isPhoneFullScreen && isRotated
    const stageWrapStyle: React.CSSProperties | undefined = isTurnedView
        ? // MB3-C: as wide as the phone is tall, turned 90 degrees to fill it
          { width: '100dvh', height: '100dvw', transform: 'rotate(90deg) translateY(-100%)' }
        : phoneStageHeight !== null
          ? { height: phoneStageHeight }
          : undefined

    return (
        <div
            ref={setRoot}
            data-testid="desktop-workspace"
            data-full-screen={isFullScreen || undefined}
            className="relative flex-1 flex flex-col w-full h-full min-h-0 bg-[var(--ws-bg,#191919)] text-[#EDEDEF] select-none font-sans overflow-hidden"
        >
            {!isPhoneFullScreen && bar}

            <div
                data-turned={isTurnedView || undefined}
                className={cn(
                    'flex-1 relative min-h-0',
                    // MB1-B: upright on a phone the picture has its own height, at the top
                    phoneStageHeight !== null && 'flex-none',
                    isPhoneFullScreen && 'fixed inset-0 z-[300] bg-black overflow-hidden',
                    isTurnedView && 'inset-auto left-0 top-0 origin-top-left'
                )}
                style={stageWrapStyle}
                // MB3-B: a touch brings the sideways bar back
                onPointerDownCapture={isPhoneFullScreen ? sideBar.show : undefined}
                {...dropHandlers}
            >
                <div
                    ref={setStage}
                    data-testid="computer-stage"
                    className={cn(
                        'absolute inset-0 bg-[var(--ws-bg,#191919)] flex overflow-auto',
                        isPhoneFullScreen && 'bg-black',
                        // MB4-B: the edge arrows glide; room under the screen for the keys
                        // and the bar that float over it sideways
                        isPhoneLayout && userHasScreen && 'motion-safe:scroll-smooth',
                        isPhoneFullScreen && userHasScreen && 'pb-24'
                    )}
                >
                    {frame}
                </div>
                {phoneParts}
                {note && <ComputerNote text={note.text} tone={note.tone} />}
            </div>

            {line}

            {!isPhoneFullScreen && keyRow}

            {/* MB1-B: upright on a phone the steps are a list that fills the rest of the tab */}
            {isPortraitPhone && !isPhoneFullScreen && (
                <ComputerStepList
                    groups={stepGroups}
                    index={stepListIndex}
                    onPick={handlePickGroup}
                />
            )}

            {stripShown && !isPhoneFullScreen && (
                <ComputerStepPictures
                    groups={stepGroups}
                    pictures={stepPictures}
                    index={openIndex >= 0 ? openIndex : null}
                    onPick={handlePickGroup}
                    onRange={handlePictureRange}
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
                            className={cn(
                                iconButtonClass,
                                'w-6 h-6 text-[#7B7A79] hover:text-white'
                            )}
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
                            0 && <div className="text-[#7B7A79] py-1">None</div>}
                    </div>
                </div>
            )}

            {isCreditsOpen && <AddCreditsModal onClose={() => setIsCreditsOpen(false)} />}
        </div>
    )
}

/**
 * The Computer tab. Its stream is the session's one stream held above the workspace tabs
 * (RN2-B); alone in a browser tab (Pop out) it holds one of its own
 */
export const DesktopWorkspace: React.FC<DesktopWorkspaceProps> = (props) => (
    <WithComputerStream
        sessionId={props.sessionId || props.projectId}
        machineStatus={props.machineStatus ?? 'none'}
    >
        <DesktopWorkspaceView {...props} />
    </WithComputerStream>
)
