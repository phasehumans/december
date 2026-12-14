import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { screenAPI, type ScreenControlMode } from '@/features/preview/api/screen'
import { keysymOfChar } from '@/features/preview/lib/computerKeys'
import {
    SCREEN_SIZE,
    applyScreenEvent,
    getComputerScreen,
    isPausingRefusal,
    pickScreenQuality,
    startFailureOf,
    screenEvents,
    screenSizeOf,
    screenSocketUrl,
    subscribeComputerScreen,
    updateComputerScreen,
    type ComputerScreenSnapshot,
} from '@/features/preview/lib/computerScreen'
import { ApiError } from '@/shared/api/client'

/** the part of noVNC's RFB that the tab uses */
export interface RfbClient {
    viewOnly: boolean
    scaleViewport: boolean
    resizeSession: boolean
    focusOnClick: boolean
    background: string
    qualityLevel: number
    compressionLevel: number
    addEventListener: (type: string, listener: (event: any) => void) => void
    sendCredentials: (credentials: { password: string }) => void
    disconnect: () => void
    focus: () => void
    blur: () => void
    clipboardPasteFrom: (text: string) => void
    sendKey: (keysym: number, code: string | null, down?: boolean) => void
}

export type RfbConstructor = new (
    target: HTMLElement,
    /** a websocket link, or an open websocket (the tab opens it, to read its close code) */
    urlOrChannel: string | WebSocket,
    options: { credentials: { password: string }; shared: boolean }
) => RfbClient

/**
 * noVNC, read only when a screen is shown. The web build has no code splitting, so this
 * keeps it off the start-up path but still in the one bundle.
 */
export const vncLoader = {
    load: async (): Promise<RfbConstructor> => {
        const module = await import('@novnc/novnc')
        return module.default as unknown as RfbConstructor
    },
    openSocket: (url: string): WebSocket => new WebSocket(url),
}

/**
 * The server's close codes (task E's SCREEN_CLOSE) that a new ticket does not fix: another
 * site, an unreadable stream, too much queued. Every other close reads GET /screen: a screen
 * that is still live gets one new ticket (4401 used or expired ticket, 4503, 4002), anything
 * else shows what the server says (4409 not live, 4001 stopped: off or sleeping)
 */
const CLOSE_NO_RETRY = new Set([4403, 4003, 4004])
/** the sandbox's websockify closed or could not be reached: the server asks the worker to check */
const CLOSE_UPSTREAM = 4002
/** a stream that stayed up this long earns its automatic retries again */
const STEADY_MS = 30_000
/**
 * RN4-B: the waits before each automatic retry of a screen the server still calls live: the
 * listed ones, then one try every `everyMs`, for `forMs` after the stream first dropped; then
 * Connection lost. A server that restarts (1001, RN7), a bare drop (1006) and a link that
 * stopped answering (4008, RN8) take the same road: the first try is at once. After a lost
 * websockify (4002) the first wait gives the worker's check time to start the screen again.
 * An object so tests can shorten them.
 */
export const screenRetry = {
    delaysMs: [0, 1_000, 2_000, 5_000, 10_000],
    everyMs: 15_000,
    forMs: 120_000,
    upstreamFirstMs: 3_000,
    /** GET /screen that fails (the server restarts): asked again this often */
    stateMs: 2_000,
}

/**
 * RN1-B + RN2-B: the stream stays open this long after nothing shows it any more (the browser
 * tab is hidden, or neither the Computer tab nor the small window is on screen). A return
 * inside that time shows the live screen with no wait. An object so tests can shorten it.
 */
export const screenLinger = {
    /** the browser tab is hidden */
    ms: 120_000,
    /**
     * TS2: only the workspace tab changed (the page is still in front): 10 min. The catch: an
     * open stream keeps the computer awake, so a session left on another tab pauses later
     */
    tabMs: 600_000,
}

/** true while `wanted`, and for `ms` after it ends (the time starts again when `ms` changes) */
const useLinger = (wanted: boolean, ms: number) => {
    const [held, setHeld] = React.useState(wanted)
    React.useEffect(() => {
        if (wanted) {
            setHeld(true)
            return
        }
        if (ms <= 0) {
            setHeld(false)
            return
        }
        const timer = setTimeout(() => setHeld(false), ms)
        return () => clearTimeout(timer)
    }, [wanted, ms])
    return wanted || held
}

/** a refusal that a new try does not change (not found, signed out); not 408, 409 or 429 */
const isFinalRefusal = (error: unknown) =>
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 409 &&
    error.status !== 429

/** the screen's state as the server keeps it (GET /screen); updates the store */
export const readScreenState = async (sessionId: string) => {
    const state = await screenAPI.state(sessionId)
    const status = state?.status
    const known =
        status === 'off' || status === 'starting' || status === 'live' || status === 'sleeping'
    const size = screenSizeOf(state?.size)
    updateComputerScreen(sessionId, {
        status: known ? status : 'off',
        step: status === 'live' ? 'ready' : status === 'starting' ? (state.step ?? null) : null,
        control: state?.mode === 'user' ? 'user' : 'agent',
        sleepStepId: status === 'sleeping' ? (state.stepId ?? null) : null,
        startError: status === 'off' ? startFailureOf(state) : null,
        // E #3: the worker pauses the computer now: the tab shows it paused
        pausing: status === 'off' && state?.reason === 'pause',
        ...(size ? { size } : {}),
    })
    return known ? status : 'off'
}

/** idle: no stream wanted; lost: the stream closed by itself (Reconnect) */
export type ScreenConnection = 'idle' | 'connecting' | 'connected' | 'lost'

/**
 * IM4-B + SP1: how often the live frame is copied to a canvas off the page, so a lost or
 * paused screen keeps a picture. The copy is a plain draw (under 1 ms); the JPEG is made
 * once, when the stream closes
 */
const PICTURE_EVERY_MS = 2_000

const isPageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** IM1-B: false while the browser tab is hidden (another tab, a locked phone) */
const usePageVisible = () => {
    const [isVisible, setIsVisible] = React.useState(() => !isPageHidden())
    React.useEffect(() => {
        if (typeof document === 'undefined') return
        const read = () => setIsVisible(!isPageHidden())
        read()
        document.addEventListener('visibilitychange', read)
        return () => document.removeEventListener('visibilitychange', read)
    }, [])
    return isVisible
}

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

const localTimeZone = () => {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
    } catch {
        // Intentionally swallowed: the desktop clock falls back to UTC
        return undefined
    }
}

/** the screen's state of one session, live from its agent events */
export const useComputerScreenState = (sessionId: string | null | undefined) => {
    const [snapshot, setSnapshot] = React.useState<ComputerScreenSnapshot>(() =>
        getComputerScreen(sessionId ?? '')
    )
    React.useEffect(() => {
        if (!sessionId) return
        setSnapshot(getComputerScreen(sessionId))
        const stopStore = subscribeComputerScreen(sessionId, () =>
            setSnapshot(getComputerScreen(sessionId))
        )
        const stopEvents = screenEvents.listen(sessionId, (event) => {
            applyScreenEvent(sessionId, event)
        })
        return () => {
            stopStore()
            stopEvents()
        }
    }, [sessionId])
    return snapshot
}

interface UseComputerScreenOptions {
    sessionId: string | null | undefined
    /** the screen's state, from useComputerScreenState */
    screen: ComputerScreenSnapshot
    machineStatus: MachineStatus
    /** the tab is shown: the screen's state is read from the server */
    active?: boolean
    /**
     * start an off or asleep screen by itself, once per visit of the tab (not after a failed
     * start, never from the mini window)
     */
    autoStart?: boolean
    /** the screen is shown and has room: only then the stream is open */
    watch: boolean
    /** the element noVNC draws in */
    container: HTMLDivElement | null
    /** mouse, touches and keys go to the screen only while the user has control */
    viewOnly: boolean
    /** DT6-A: fit the box, or real pixels (the box scrolls) */
    scale?: 'fit' | 'real'
    isPhone?: boolean
}

interface NetworkInformationLike {
    effectiveType?: string
    downlink?: number
    saveData?: boolean
    addEventListener?: (type: 'change', listener: () => void) => void
    removeEventListener?: (type: 'change', listener: () => void) => void
}

const networkInfo = (): NetworkInformationLike | null =>
    typeof navigator !== 'undefined' ? ((navigator as any).connection ?? null) : null

// X11 keysyms of the paste keys
const XK_CONTROL_L = 0xffe3
const XK_V = 0x0076

/**
 * The real screen of the session (CU5-B): a one-use ticket from the server, then noVNC over
 * the server's websocket. Also Start screen and Take over / Give back.
 */
export const useComputerScreen = ({
    sessionId,
    screen,
    machineStatus,
    active = true,
    autoStart = false,
    watch,
    container,
    viewOnly,
    scale = 'fit',
    isPhone = false,
}: UseComputerScreenOptions) => {
    const [connection, setConnection] = React.useState<ScreenConnection>('idle')
    const [screenSize, setScreenSize] = React.useState(SCREEN_SIZE)
    const [attempt, setAttempt] = React.useState(0)
    const [isStartPending, setIsStartPending] = React.useState(false)
    const [startError, setStartError] = React.useState<string | null>(null)
    const [isControlPending, setIsControlPending] = React.useState(false)
    const [controlError, setControlError] = React.useState<string | null>(null)
    const rfbRef = React.useRef<RfbClient | null>(null)
    const viewOnlyRef = React.useRef(viewOnly)
    const scaleRef = React.useRef(scale)
    const isPhoneRef = React.useRef(isPhone)
    // MB4-B: false while the phone's keyboard is open, so a tap on the screen keeps it open
    const focusOnClickRef = React.useRef(true)
    // this tab took control: it gives it back when it goes
    const holdsControlRef = React.useRef(false)
    // automatic retries since the stream last stayed up (screenRetry)
    const retriesRef = React.useRef(0)
    // RN4-B: when the stream first dropped; the tries end screenRetry.forMs after it
    const downSinceRef = React.useRef<number | null>(null)
    const [downSince, setDownSince] = React.useState<number | null>(null)
    // GET /screen that failed, asked again (the server restarts)
    const stateTriesRef = React.useRef(0)
    // the off screen was started by itself in this visit of the tab
    const autoStartedRef = React.useRef(false)
    // IM2-B: the stream was up once in this mount: a new connect says Reconnecting
    const [hasConnected, setHasConnected] = React.useState(false)
    // IM1-B + RN1-B: a hidden browser tab closes the stream after screenLinger.ms
    const pageVisible = usePageVisible()
    React.useEffect(() => {
        if (!pageVisible) return
        retriesRef.current = 0
        downSinceRef.current = null
    }, [pageVisible])

    // Q #8: another session in the same tab keeps nothing of the one before (its errors, its
    // retries, its auto start, its size)
    const shownSessionRef = React.useRef(sessionId)
    React.useEffect(() => {
        if (shownSessionRef.current === sessionId) return
        shownSessionRef.current = sessionId
        retriesRef.current = 0
        downSinceRef.current = null
        stateTriesRef.current = 0
        holdsControlRef.current = false
        autoStartedRef.current = false
        setStartError(null)
        setControlError(null)
        setHasConnected(false)
        setIsReopening(false)
        setDownSince(null)
        setScreenSize(SCREEN_SIZE)
    }, [sessionId])

    // a paused or stopped computer has no screen: ask again when it runs. A start error of
    // before the pause is not the next computer's (E #2)
    React.useEffect(() => {
        if (!sessionId) return
        if (machineStatus === 'paused' || machineStatus === 'none') {
            updateComputerScreen(sessionId, {
                status: 'unknown',
                step: null,
                control: 'agent',
                startError: null,
                pausing: false,
            })
            setStartError(null)
        }
    }, [sessionId, machineStatus])

    // the state and the control mode when the tab shows (GET /screen); a ticket only to connect
    const needsState =
        Boolean(sessionId && active) && machineStatus === 'ready' && screen.status === 'unknown'
    React.useEffect(() => {
        if (!needsState || !sessionId) return
        let isCurrent = true
        setConnection('connecting')
        let againTimer: ReturnType<typeof setTimeout> | null = null
        readScreenState(sessionId)
            .then(() => {
                stateTriesRef.current = 0
                if (isCurrent) setConnection('idle')
            })
            .catch((error: unknown) => {
                if (!isCurrent) return
                if (error instanceof ApiError && error.status === 409) {
                    updateComputerScreen(sessionId, { status: 'off', step: null })
                    setConnection('idle')
                    return
                }
                console.warn('[computer] could not read the screen state', error)
                // RN7: a server that restarts answers again in a moment: ask again for as
                // long as the stream's own tries last (RN4-B)
                const { stateMs, forMs } = screenRetry
                const tries = stateTriesRef.current
                if (isFinalRefusal(error) || stateMs <= 0 || tries * stateMs >= forMs) {
                    setConnection('lost')
                    return
                }
                stateTriesRef.current = tries + 1
                againTimer = setTimeout(() => {
                    if (isCurrent) setAttempt((value) => value + 1)
                }, stateMs)
            })
        return () => {
            isCurrent = false
            if (againTimer) clearTimeout(againTimer)
        }
    }, [needsState, sessionId, attempt])

    // RN1-B + RN2-B: a hidden browser tab, or a stream nothing shows, stays open for a while
    // (TS2: longer when only the workspace tab changed)
    const keep = useLinger(
        Boolean(watch) && pageVisible,
        pageVisible ? screenLinger.tabMs : screenLinger.ms
    )
    // TS1: the hold ended, so this hook closed a stream that worked. The next open is ours,
    // not a drop: the tab shows the last picture as it was and says so only in its line
    const [isReopening, setIsReopening] = React.useState(false)
    React.useEffect(() => {
        if (!keep && hasConnected) setIsReopening(true)
    }, [keep, hasConnected])
    React.useEffect(() => {
        if (connection === 'connected' || connection === 'lost') setIsReopening(false)
    }, [connection])
    const shouldConnect =
        Boolean(sessionId && container && keep) &&
        machineStatus === 'ready' &&
        screen.status === 'live'

    React.useEffect(() => {
        if (!shouldConnect || !sessionId || !container) return
        let closed = false
        let rfb: RfbClient | null = null
        let observer: MutationObserver | null = null
        let closeCode: number | null = null
        let connectedAt = 0
        // E #4: noVNC's disconnected state is final: nothing is set on it or asked of it again
        // (it logs "Tried changing state of a disconnected RFB object")
        let isDisconnected = false
        let retryTimer: ReturnType<typeof setTimeout> | null = null
        let pictureTimer: ReturnType<typeof setInterval> | null = null
        let firstPictureTimer: ReturnType<typeof setTimeout> | null = null
        // noVNC's own canvas (it leaves the page when the stream drops) and the copy of its
        // last frame, kept off the page (SP1)
        let liveCanvas: HTMLCanvasElement | null = null
        let frameCopy: HTMLCanvasElement | null = null
        let hasFrameCopy = false
        const stopPictures = () => {
            if (pictureTimer) clearInterval(pictureTimer)
            if (firstPictureTimer) clearTimeout(firstPictureTimer)
            pictureTimer = null
            firstPictureTimer = null
        }

        const readSize = () => {
            const canvas = container.querySelector('canvas')
            if (canvas && canvas.width > 0 && canvas.height > 0) {
                setScreenSize((prev) =>
                    prev.width === canvas.width && prev.height === canvas.height
                        ? prev
                        : { width: canvas.width, height: canvas.height }
                )
            }
        }
        const shownCanvas = () => {
            const canvas = liveCanvas?.isConnected ? liveCanvas : container.querySelector('canvas')
            return canvas && canvas.width > 0 && canvas.height > 0 ? canvas : null
        }
        /** SP1: the live frame drawn on the copy; false where the browser can not draw it */
        const copyFrame = (): boolean => {
            const canvas = shownCanvas()
            if (!canvas || typeof document === 'undefined') return false
            try {
                if (!frameCopy) frameCopy = document.createElement('canvas')
                if (frameCopy.width !== canvas.width || frameCopy.height !== canvas.height) {
                    frameCopy.width = canvas.width
                    frameCopy.height = canvas.height
                }
                const context = frameCopy.getContext?.('2d')
                if (!context) return false
                context.drawImage(canvas, 0, 0)
                hasFrameCopy = true
                return true
            } catch (error) {
                console.warn('[computer] could not copy the live frame', error)
                return false
            }
        }
        // the last picture stays for paused and connection lost: one JPEG, made when the
        // stream closes, from the newest frame (IM4-B, SP1)
        const keepPicture = () => {
            copyFrame()
            const source = hasFrameCopy ? frameCopy : shownCanvas()
            if (!source || typeof source.toDataURL !== 'function') return
            try {
                const picture = source.toDataURL('image/jpeg', 0.8)
                if (picture) updateComputerScreen(sessionId, { lastPicture: picture })
            } catch (error) {
                console.warn('[computer] could not keep the last picture', error)
            }
        }

        // RN4-B: the next try of a screen the server still calls live, or Connection lost
        // once the tries have gone on for screenRetry.forMs
        const retryLater = (code: number | null) => {
            const now = Date.now()
            if (downSinceRef.current === null) downSinceRef.current = now
            setDownSince(downSinceRef.current)
            const { delaysMs, everyMs, forMs, upstreamFirstMs } = screenRetry
            if (now - downSinceRef.current >= forMs) {
                setConnection('lost')
                return
            }
            const tries = retriesRef.current
            retriesRef.current = tries + 1
            // Connecting, not Connection lost, while the tries last; a screen the worker
            // starts again shows Starting meanwhile
            setConnection('connecting')
            const wait =
                tries === 0 && code === CLOSE_UPSTREAM
                    ? upstreamFirstMs
                    : (delaysMs[tries] ?? everyMs)
            retryTimer = setTimeout(() => {
                if (!closed) setAttempt((value) => value + 1)
            }, wait)
        }

        // DT9-A: the link's speed (navigator.connection) and the phone
        const applyQuality = () => {
            if (!rfb || isDisconnected) return
            const link = networkInfo()
            const picked = pickScreenQuality({
                effectiveType: link?.effectiveType,
                downlinkMbps: link?.downlink,
                saveData: link?.saveData,
                isPhone: isPhoneRef.current,
            })
            rfb.qualityLevel = picked.quality
            rfb.compressionLevel = picked.compression
        }
        const link = networkInfo()
        link?.addEventListener?.('change', applyQuality)
        setConnection('connecting')
        screenAPI
            .ticket(sessionId)
            .then(async (ticket) => {
                if (closed) return
                const RFB = await vncLoader.load()
                if (closed) return
                const socket = vncLoader.openSocket(screenSocketUrl(ticket.wsPath))
                socket.addEventListener('close', (event: CloseEvent) => {
                    closeCode = event.code
                })
                rfb = new RFB(container, socket, {
                    credentials: { password: ticket.password },
                    shared: true,
                })
                rfb.scaleViewport = scaleRef.current === 'fit'
                rfb.resizeSession = false
                rfb.focusOnClick = focusOnClickRef.current
                rfb.background = 'transparent'
                rfb.viewOnly = viewOnlyRef.current
                const client = rfb
                applyQuality()
                client.addEventListener('credentialsrequired', () => {
                    client.sendCredentials({ password: ticket.password })
                })
                client.addEventListener('connect', () => {
                    if (closed || isDisconnected) return
                    // the effects that set viewOnly, scale, focus and paste reach it only now
                    rfbRef.current = client
                    connectedAt = Date.now()
                    setConnection('connected')
                    setHasConnected(true)
                    setDownSince(null)
                    updateComputerScreen(sessionId, { status: 'live', step: 'ready' })
                    readSize()
                    liveCanvas = container.querySelector('canvas')
                    // IM4-B + SP1: a copy of the frame every few seconds, no encoding
                    stopPictures()
                    const copyPicture = () => {
                        if (!closed) copyFrame()
                    }
                    firstPictureTimer = setTimeout(copyPicture, 1_500)
                    pictureTimer = setInterval(copyPicture, PICTURE_EVERY_MS)
                    if (liveCanvas && typeof MutationObserver !== 'undefined') {
                        observer = new MutationObserver(readSize)
                        observer.observe(liveCanvas, {
                            attributes: true,
                            attributeFilter: ['width', 'height'],
                        })
                    }
                })
                client.addEventListener('disconnect', () => {
                    // first: nothing touches the disconnected RFB after this
                    isDisconnected = true
                    if (rfbRef.current === client) rfbRef.current = null
                    if (rfb === client) rfb = null
                    if (closed) return
                    stopPictures()
                    keepPicture()
                    observer?.disconnect()
                    // noVNC has removed its canvas: the last picture shows, not "Live" on black
                    setConnection('connecting')
                    const upMs = connectedAt > 0 ? Date.now() - connectedAt : 0
                    if (upMs >= STEADY_MS) {
                        retriesRef.current = 0
                        downSinceRef.current = null
                    }
                    // after the socket's own close listener has the code
                    setTimeout(() => {
                        if (closed) return
                        // RN11: every close with its code and how long the stream was up
                        console.info('[computer] stream closed', { code: closeCode, upMs })
                        if (closeCode !== null && CLOSE_NO_RETRY.has(closeCode)) {
                            setConnection('lost')
                            return
                        }
                        readScreenState(sessionId)
                            .then((status) => {
                                // starting, off or asleep: the tab shows that instead
                                if (closed || status !== 'live') return
                                retryLater(closeCode)
                            })
                            .catch((error: unknown) => {
                                if (closed) return
                                console.warn('[computer] could not read the screen state', error)
                                // RN7: the server restarts, or the network is down: the
                                // tries go on (RN4-B)
                                if (isFinalRefusal(error)) setConnection('lost')
                                else retryLater(closeCode)
                            })
                    }, 0)
                })
            })
            .catch((error: unknown) => {
                if (closed) return
                if (error instanceof ApiError && error.status === 409) {
                    // the screen is not live: Start screen; Paused while the computer pauses
                    updateComputerScreen(sessionId, {
                        status: 'off',
                        step: null,
                        ...(isPausingRefusal(error) ? { pausing: true } : {}),
                    })
                    setConnection('idle')
                    return
                }
                console.warn('[computer] could not open the screen', error)
                // no ticket now (the server restarts, the network is down, too many asks in
                // a minute): the tries go on (RN4-B, RN7)
                if (isFinalRefusal(error)) setConnection('lost')
                else retryLater(null)
            })

        return () => {
            closed = true
            if (retryTimer) clearTimeout(retryTimer)
            stopPictures()
            link?.removeEventListener?.('change', applyQuality)
            observer?.disconnect()
            rfbRef.current = null
            if (connectedAt > 0 && Date.now() - connectedAt >= STEADY_MS) {
                // it ran well: an older drop does not count against the next visit
                retriesRef.current = 0
                downSinceRef.current = null
            }
            if (rfb && !isDisconnected) {
                keepPicture()
                try {
                    rfb.disconnect()
                } catch (error) {
                    console.warn('[computer] could not close the screen', error)
                }
            }
            setConnection('idle')
        }
    }, [shouldConnect, sessionId, container, attempt])

    // a screen that starts again (after the worker's check) gets its retries again
    React.useEffect(() => {
        if (screen.status === 'live') return
        retriesRef.current = 0
        downSinceRef.current = null
    }, [screen.status])

    // mouse and keys: only while the user has control; noVNC reads keys on its canvas only
    React.useEffect(() => {
        viewOnlyRef.current = viewOnly
        const rfb = rfbRef.current
        if (!rfb || connection !== 'connected') return
        rfb.viewOnly = viewOnly
        if (viewOnly) rfb.blur()
        else rfb.focus()
    }, [viewOnly, connection])

    React.useEffect(() => {
        isPhoneRef.current = isPhone
    }, [isPhone])

    // DT6-A: Fit scales the canvas to the box; 100% shows real pixels
    React.useEffect(() => {
        scaleRef.current = scale
        const rfb = rfbRef.current
        if (rfb && connection === 'connected') rfb.scaleViewport = scale === 'fit'
    }, [scale, connection])

    /** DT8-A: the user's clipboard into the computer, then ctrl+v there */
    const pasteText = React.useCallback((text: string) => {
        const rfb = rfbRef.current
        if (!rfb || viewOnlyRef.current) return false
        rfb.clipboardPasteFrom(text)
        rfb.sendKey(XK_CONTROL_L, 'ControlLeft', true)
        rfb.sendKey(XK_V, 'KeyV', true)
        rfb.sendKey(XK_V, 'KeyV', false)
        rfb.sendKey(XK_CONTROL_L, 'ControlLeft', false)
        return true
    }, [])

    /** MB4-B: one key pressed and released (the phone's key row); false when it did not go */
    const sendKey = React.useCallback((keysym: number, code: string | null) => {
        const rfb = rfbRef.current
        if (!rfb || viewOnlyRef.current) return false
        rfb.sendKey(keysym, code, true)
        rfb.sendKey(keysym, code, false)
        return true
    }, [])

    /** MB4-B: text typed on the phone's keyboard, one key for each character */
    const typeText = React.useCallback(
        (text: string) => {
            for (const char of text) {
                const keysym = keysymOfChar(char)
                if (keysym !== null && !sendKey(keysym, null)) return false
            }
            return true
        },
        [sendKey]
    )

    /**
     * MB4-B: noVNC takes the focus on every touch of its canvas (`focusOnClick`), which closes
     * the phone's keyboard. Off while that keyboard is open, as noVNC's own page does
     */
    const setFocusOnClick = React.useCallback((value: boolean) => {
        focusOnClickRef.current = value
        const rfb = rfbRef.current
        if (rfb) rfb.focusOnClick = value
    }, [])

    /**
     * MB4-B: noVNC measures its box again. It does so by itself only when the box's layout
     * changes, and it measures with `getBoundingClientRect()`: a size it took under the
     * phone's zoom or its turned view (CSS transforms) is wrong once the user has the screen
     */
    const refit = React.useCallback(() => {
        const rfb = rfbRef.current
        if (rfb && scaleRef.current === 'fit') rfb.scaleViewport = true
    }, [])

    /** "Try now" during the waits between tries: the next try at once */
    const tryNow = React.useCallback(() => setAttempt((value) => value + 1), [])

    const reconnect = React.useCallback(() => {
        retriesRef.current = 0
        downSinceRef.current = null
        stateTriesRef.current = 0
        if (sessionId) updateComputerScreen(sessionId, { status: 'unknown' })
        setAttempt((value) => value + 1)
    }, [sessionId])

    // IM3-B: a lost stream tries again by itself when the network comes back or the page
    // shows again
    React.useEffect(() => {
        if (connection !== 'lost' || typeof window === 'undefined') return
        const retry = () => {
            if (!isPageHidden()) reconnect()
        }
        window.addEventListener('online', retry)
        document.addEventListener('visibilitychange', retry)
        return () => {
            window.removeEventListener('online', retry)
            document.removeEventListener('visibilitychange', retry)
        }
    }, [connection, reconnect])

    /** Start screen, and Wake after sleep (DT10-A) */
    const start = React.useCallback(async () => {
        if (!sessionId) return
        // a start by hand (Try again, Wake) is this visit's start: no second one by itself
        autoStartedRef.current = true
        setIsStartPending(true)
        setStartError(null)
        updateComputerScreen(sessionId, { startError: null })
        try {
            const result = await screenAPI.start(sessionId, localTimeZone())
            if (result?.status === 'live') {
                updateComputerScreen(sessionId, { status: 'live', step: 'ready' })
            } else if (!getComputerScreen(sessionId).startError) {
                // a failure the worker sent while this call was on its way wins
                updateComputerScreen(sessionId, { status: 'starting', step: null })
            }
        } catch (error) {
            // E #1: the computer pauses now: the tab shows it paused, not a failed start
            if (isPausingRefusal(error)) {
                updateComputerScreen(sessionId, { status: 'off', step: null, pausing: true })
                return
            }
            setStartError(errorText(error, 'Could not start the screen'))
        } finally {
            setIsStartPending(false)
        }
    }, [sessionId])

    // auto start: an off screen starts by itself once per visit of the tab, also when the
    // machine starts running while the tab is open; never again after a failed start
    React.useEffect(() => {
        if (!active || !autoStart) autoStartedRef.current = false
    }, [active, autoStart])
    // E #3: an off that follows a live, starting or sleeping screen while the tab is open is
    // a pause, a stop or a sleep: nothing starts by itself. Only an off screen when the tab
    // opens, or once the machine has just become ready (a wake, a new computer)
    const shownStatusRef = React.useRef(screen.status)
    const machineBeforeRef = React.useRef(machineStatus)
    React.useEffect(() => {
        const before = shownStatusRef.current
        shownStatusRef.current = screen.status
        if (screen.status === 'off' && before !== 'off' && before !== 'unknown') {
            autoStartedRef.current = true
        }
    }, [screen.status])
    React.useEffect(() => {
        const before = machineBeforeRef.current
        machineBeforeRef.current = machineStatus
        if (machineStatus === 'ready' && before !== 'ready') {
            autoStartedRef.current = false
            // a start error of the computer before this wake is not this one's (E #2)
            setStartError(null)
        }
    }, [machineStatus])
    const shouldAutoStart =
        autoStart &&
        active &&
        machineStatus === 'ready' &&
        screen.status === 'off' &&
        !screen.pausing &&
        !screen.startError &&
        !startError
    React.useEffect(() => {
        if (!shouldAutoStart || autoStartedRef.current) return
        autoStartedRef.current = true
        void start()
    }, [shouldAutoStart, start])
    // CS3-B: the tab wakes a screen that went to sleep (the computer still runs, so the wake
    // costs nothing extra); not after a wake that failed, which shows Wake and why
    const shouldWake =
        autoStart &&
        active &&
        machineStatus === 'ready' &&
        screen.status === 'sleeping' &&
        pageVisible &&
        !startError &&
        !isStartPending
    React.useEffect(() => {
        if (shouldWake) void start()
    }, [shouldWake, start])

    const setControl = React.useCallback(
        async (mode: ScreenControlMode) => {
            if (!sessionId) return
            setIsControlPending(true)
            setControlError(null)
            try {
                const result = await screenAPI.control(sessionId, mode)
                const next =
                    result?.mode === 'user' || result?.mode === 'agent' ? result.mode : mode
                holdsControlRef.current = next === 'user'
                updateComputerScreen(sessionId, { control: next })
            } catch (error) {
                setControlError(
                    errorText(
                        error,
                        mode === 'user' ? 'Could not take over' : 'Could not give back'
                    )
                )
            } finally {
                setIsControlPending(false)
            }
        },
        [sessionId]
    )

    // leaving with control gives it back, so the agent does not wait for the 30 min timeout
    React.useEffect(() => {
        if (!sessionId) return
        const giveBack = () => {
            if (!holdsControlRef.current) return
            holdsControlRef.current = false
            if (getComputerScreen(sessionId).control !== 'user') return
            updateComputerScreen(sessionId, { control: 'agent' })
            screenAPI.control(sessionId, 'agent', true).catch((error: unknown) => {
                console.warn('[computer] could not give the screen back', error)
            })
        }
        window.addEventListener('pagehide', giveBack)
        return () => {
            window.removeEventListener('pagehide', giveBack)
            giveBack()
        }
    }, [sessionId])

    // someone else gave it back (another tab, the timeout): this tab no longer holds it
    React.useEffect(() => {
        if (screen.control === 'agent') holdsControlRef.current = false
    }, [screen.control])

    const canvas = React.useCallback(() => container?.querySelector('canvas') ?? null, [container])
    const focus = React.useCallback(() => rfbRef.current?.focus(), [])

    // the stream's own size once it draws (noVNC's canvas follows a size change by itself);
    // before that the size the server says, so the box does not jump when it connects
    const knownWidth = screen.size?.width
    const knownHeight = screen.size?.height
    const shownSize = React.useMemo(
        () =>
            connection !== 'connected' && knownWidth && knownHeight
                ? { width: knownWidth, height: knownHeight }
                : screenSize,
        [connection, knownWidth, knownHeight, screenSize]
    )

    return {
        connection,
        /** IM2-B: the stream was up before in this mount */
        hasConnected,
        isReopening,
        /** RN4-B: when the stream dropped (ms); null while it is up or was never up */
        downSince,
        tryNow,
        screenSize: shownSize,
        canvas,
        focus,
        pasteText,
        sendKey,
        typeText,
        setFocusOnClick,
        refit,
        reconnect,
        start,
        isStartPending,
        startError,
        setControl,
        isControlPending,
        controlError,
    }
}

const ESC_TWICE_MS = 600

/**
 * DT7-A: while the user has control and the screen has focus every key goes to the computer
 * (noVNC takes them on its canvas). Esc twice gives control back; ctrl+v first puts the
 * user's clipboard on the computer (DT8-A). In full screen the Keyboard Lock API keeps keys
 * like ctrl+w from the browser.
 */
export const useControlKeys = ({
    active,
    element,
    onEscTwice,
    onPaste,
}: {
    active: boolean
    element: HTMLElement | null
    onEscTwice: () => void
    onPaste: (text: string) => void
}) => {
    const escAtRef = React.useRef(0)
    const onEscTwiceRef = React.useRef(onEscTwice)
    const onPasteRef = React.useRef(onPaste)
    React.useEffect(() => {
        onEscTwiceRef.current = onEscTwice
        onPasteRef.current = onPaste
    }, [onEscTwice, onPaste])

    React.useEffect(() => {
        if (!active || !element) return
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                const now = Date.now()
                if (now - escAtRef.current <= ESC_TWICE_MS) {
                    escAtRef.current = 0
                    event.preventDefault()
                    event.stopPropagation()
                    onEscTwiceRef.current()
                    return
                }
                escAtRef.current = now
                return
            }
            const isPaste =
                (event.ctrlKey || event.metaKey) &&
                !event.altKey &&
                (event.key === 'v' || event.key === 'V')
            if (!isPaste) return
            // the keys go after the clipboard is on the computer
            event.preventDefault()
            event.stopPropagation()
            const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
            if (!clipboard?.readText) return
            clipboard
                .readText()
                .then((text) => onPasteRef.current(text))
                .catch((error: unknown) => {
                    console.warn('[computer] could not read the clipboard', error)
                })
        }
        element.addEventListener('keydown', onKey, true)
        return () => element.removeEventListener('keydown', onKey, true)
    }, [active, element])

    // Keyboard Lock works in full screen only (Chromium); elsewhere the call is refused
    React.useEffect(() => {
        if (!active || typeof navigator === 'undefined') return
        const keyboard = (navigator as any).keyboard as
            | { lock?: () => Promise<void>; unlock?: () => void }
            | undefined
        if (!keyboard?.lock) return
        const lock = () => {
            if (!document.fullscreenElement) return
            keyboard.lock!().catch((error: unknown) => {
                console.warn('[computer] keyboard lock refused', error)
            })
        }
        lock()
        document.addEventListener('fullscreenchange', lock)
        return () => {
            document.removeEventListener('fullscreenchange', lock)
            keyboard.unlock?.()
        }
    }, [active])
}
