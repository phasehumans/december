import type { ScreenControlMode, ScreenSizeInfo } from '@/features/preview/api/screen'

import { getSharedSocket } from '@/features/generation/api/generation'
import { getWebSocketUrl } from '@/shared/config/env'

/**
 * The session's real screen (CU1-B): its state from the worker's events (ScreenStatus,
 * ScreenControl, ComputerStep), kept per session so every view of it (the workspace tab, the
 * phone tab, a remount) reads the same. The picture itself comes over noVNC, see
 * useComputerScreen.
 */

/**
 * unknown: not asked yet (GET /screen says); sleeping: stopped after 10 min
 * with no step and no viewer (DT10-A), Wake starts it again
 */
export type ScreenState = 'unknown' | 'off' | 'starting' | 'live' | 'sleeping'

/** the steps of the start screen (RC1-A), in order */
export const SCREEN_START_STEPS = ['screen', 'desktop', 'ready'] as const
export type ScreenStartStep = (typeof SCREEN_START_STEPS)[number]

/** the agent's last computer step: where its pointer is (RC2-A) */
export interface ComputerPointer {
    stepId: string
    action: string
    label: string
    /** in real screen pixels of the screen the step was taken on */
    x?: number
    y?: number
    /** the screen's size when the step was taken (ComputerStep screenWidth / screenHeight) */
    screenWidth?: number
    screenHeight?: number
    at: number
}

export interface ComputerScreenSnapshot {
    status: ScreenState
    step: ScreenStartStep | null
    control: ScreenControlMode
    pointer: ComputerPointer | null
    /** the last picture of the stream (a data URL), for paused and connection lost */
    lastPicture: string | null
    /** asleep: the step that kept the screen's last picture (DT10-A) */
    sleepStepId: string | null
    /** off after a start that failed: the words, and whether a new try can help */
    startError: ScreenStartFailure | null
    /** the screen's size and who set it (GET /screen, ScreenSize events); null: not known */
    size: ScreenSizeInfo | null
    /**
     * off because the computer pauses (the screen's off event or GET /screen said pause):
     * the tab shows it paused before SandboxStatus PAUSED comes, never Start screen
     */
    pausing: boolean
}

/** no_screen: an old template (a new session gets a screen); failed: Try again */
export interface ScreenStartFailure {
    text: string
    kind: 'no_screen' | 'failed'
}

/** a failed start from an event or GET /screen; null when there is none */
export const startFailureOf = (value: { error?: unknown; errorKind?: unknown } | null) => {
    if (!value || typeof value.error !== 'string' || !value.error) return null
    return {
        text: value.error,
        kind: value.errorKind === 'no_screen' ? 'no_screen' : 'failed',
    } as ScreenStartFailure
}

/** the screen size of the template (CU1-B) */
export const SCREEN_SIZE = { width: 1024, height: 768 }

const INITIAL: ComputerScreenSnapshot = {
    status: 'unknown',
    step: null,
    control: 'agent',
    pointer: null,
    lastPicture: null,
    sleepStepId: null,
    startError: null,
    size: null,
    pausing: false,
}

const sameSize = (a: ScreenSizeInfo | null, b: ScreenSizeInfo | null) =>
    a === b ||
    (a !== null &&
        b !== null &&
        a.width === b.width &&
        a.height === b.height &&
        a.source === b.source)

/** a size from GET /screen, a ScreenSize event or POST /screen/size; null when it is not one */
export const screenSizeOf = (value: unknown): ScreenSizeInfo | null => {
    if (!value || typeof value !== 'object') return null
    const raw = value as Record<string, unknown>
    const width = Number(raw.width)
    const height = Number(raw.height)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return null
    }
    return { width, height, source: raw.source === 'user' ? 'user' : 'tab' }
}

/** SZ1-C: the screen sizes the server takes */
export const SCREEN_SIZE_LIMITS = {
    minWidth: 1024,
    maxWidth: 1600,
    minHeight: 640,
    maxHeight: 1200,
    step: 8,
}

/**
 * SP5-B: the widest screen the tab asks for by itself. The agent's own screenshots are
 * scaled to 1280 already, and 1600 x 1000 is 56% more pixels to encode and send. Full screen
 * may still go to SCREEN_SIZE_LIMITS.maxWidth
 */
export const SCREEN_TAB_MAX_WIDTH = 1280

/** the fixed sizes of ⋯ > Screen size */
export const SCREEN_SIZE_PRESETS = [
    { width: 1024, height: 768 },
    { width: 1280, height: 800 },
] as const

/**
 * SZ1-C: the screen size that takes the tab's shape: the stage's CSS width rounded to 8 and
 * clamped to 1024..`widest`, the height from the stage's shape, rounded to 8, 640..1200. Null
 * while the stage has no size
 */
export const tabScreenSize = (
    stage: { width: number; height: number },
    /** SP5-B: 1280 in the tab, the server's limit in full screen */
    widest: number = SCREEN_TAB_MAX_WIDTH
) => {
    if (!(stage.width > 0) || !(stage.height > 0)) return null
    const { minWidth, minHeight, maxHeight, step } = SCREEN_SIZE_LIMITS
    const maxWidth = Math.max(minWidth, Math.min(widest, SCREEN_SIZE_LIMITS.maxWidth))
    const round = (value: number) => Math.round(value / step) * step
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
    const width = clamp(round(stage.width), minWidth, maxWidth)
    const height = clamp(round((width * stage.height) / stage.width), minHeight, maxHeight)
    return { width, height }
}

/**
 * Q #5: a screen start that says starting longer than this has failed (a worker that died
 * in the start leaves it there): the tab shows Try again. An object so tests can shorten it
 */
export const screenStartLimit = { ms: 120_000 }

/** a size change smaller than this is not sent (SZ1-C) */
export const SCREEN_SIZE_SLACK_PX = 16

const screens = new Map<string, ComputerScreenSnapshot>()
const listeners = new Map<string, Set<() => void>>()

export const getComputerScreen = (sessionId: string): ComputerScreenSnapshot =>
    screens.get(sessionId) ?? INITIAL

export const updateComputerScreen = (sessionId: string, next: Partial<ComputerScreenSnapshot>) => {
    const current = getComputerScreen(sessionId)
    const changed = (Object.keys(next) as Array<keyof ComputerScreenSnapshot>).some((key) =>
        key === 'size' ? !sameSize(current.size, next.size ?? null) : current[key] !== next[key]
    )
    if (!changed) return
    screens.set(sessionId, { ...current, ...next })
    listeners.get(sessionId)?.forEach((listener) => listener())
}

export const subscribeComputerScreen = (sessionId: string, listener: () => void) => {
    let set = listeners.get(sessionId)
    if (!set) {
        set = new Set()
        listeners.set(sessionId, set)
    }
    set.add(listener)
    return () => {
        set.delete(listener)
    }
}

/** for tests: forgets every session */
export const resetComputerScreens = () => {
    screens.clear()
}

const isStartStep = (value: unknown): value is ScreenStartStep =>
    typeof value === 'string' && (SCREEN_START_STEPS as readonly string[]).includes(value)

/**
 * applies one agent event of the session to its screen. Returns true when the event was a
 * screen event
 */
export const applyScreenEvent = (sessionId: string, raw: unknown): boolean => {
    let event = raw as Record<string, any> | null
    if (typeof raw === 'string') {
        try {
            event = JSON.parse(raw)
        } catch {
            // Intentionally swallowed: an event that is not json is not a screen event
            return false
        }
    }
    if (!event || typeof event !== 'object') return false
    // the socket stays in the rooms of sessions opened before (Q #1): an event that names
    // another session, at the top or in its data, is not this one's
    const named = [event.sessionId, event.data?.sessionId].filter(
        (value): value is string => typeof value === 'string' && value.length > 0
    )
    if (named.some((value) => value !== sessionId)) return false

    switch (event.type) {
        case 'ScreenStatus': {
            const status = event.status
            if (status === 'off') {
                updateComputerScreen(sessionId, {
                    status: 'off',
                    step: null,
                    control: 'agent',
                    startError: startFailureOf(event),
                    pausing: event.reason === 'pause',
                })
            } else if (status === 'starting') {
                updateComputerScreen(sessionId, {
                    startError: null,
                    status: 'starting',
                    step: isStartStep(event.step) ? event.step : null,
                    pausing: false,
                })
            } else if (status === 'live') {
                updateComputerScreen(sessionId, {
                    status: 'live',
                    step: 'ready',
                    startError: null,
                    pausing: false,
                })
            } else if (status === 'sleeping') {
                updateComputerScreen(sessionId, {
                    pausing: false,
                    status: 'sleeping',
                    step: null,
                    control: 'agent',
                    sleepStepId: typeof event.stepId === 'string' ? event.stepId : null,
                })
            } else {
                return false
            }
            return true
        }
        case 'ScreenControl': {
            if (event.mode !== 'user' && event.mode !== 'agent') return false
            updateComputerScreen(sessionId, { control: event.mode })
            return true
        }
        case 'ComputerStep':
        case 'BrowserViewportUpdate': {
            // a browser step may carry its fields in `data`
            const step =
                event.data && typeof event.data === 'object' ? { ...event, ...event.data } : event
            if (typeof step.stepId !== 'string' || !step.stepId) return false
            const hasPoint =
                step.x !== undefined &&
                step.x !== null &&
                step.y !== undefined &&
                step.y !== null &&
                Number.isFinite(Number(step.x)) &&
                Number.isFinite(Number(step.y))
            const previous = getComputerScreen(sessionId).pointer
            const stepWidth = Number(step.screenWidth)
            const stepHeight = Number(step.screenHeight)
            const hasScreen =
                hasPoint &&
                Number.isFinite(stepWidth) &&
                Number.isFinite(stepHeight) &&
                stepWidth > 0 &&
                stepHeight > 0
            updateComputerScreen(sessionId, {
                // a step with no point (type, key, wait, navigate) keeps the pointer where it was
                pointer: {
                    stepId: step.stepId,
                    action: String(step.action ?? ''),
                    label: String(step.label ?? ''),
                    x: hasPoint ? Number(step.x) : previous?.x,
                    y: hasPoint ? Number(step.y) : previous?.y,
                    // the size the point counts in; a kept point keeps its size
                    screenWidth: hasScreen
                        ? stepWidth
                        : hasPoint
                          ? undefined
                          : previous?.screenWidth,
                    screenHeight: hasScreen
                        ? stepHeight
                        : hasPoint
                          ? undefined
                          : previous?.screenHeight,
                    at: Number(step.at ?? step.timestamp) || Date.now(),
                },
            })
            return true
        }
        case 'ScreenSize': {
            const size = screenSizeOf(event)
            if (!size) return false
            updateComputerScreen(sessionId, { size })
            return true
        }
        default:
            return false
    }
}

/** the agent events of one session; the socket joins its room (again after a reconnect) */
export const screenEvents = {
    listen: (sessionId: string, onEvent: (event: unknown) => void): (() => void) => {
        const socket = getSharedSocket()
        const join = () => socket.emit('join_session', sessionId)
        if (socket.connected) join()
        socket.on('connect', join)
        socket.on('agent_event', onEvent)
        return () => {
            socket.off('connect', join)
            socket.off('agent_event', onEvent)
        }
    },
}

/** the full websocket link of the screen ticket's path, on the API server */
export const screenSocketUrl = (wsPath: string, base: string = getWebSocketUrl()): string => {
    if (/^wss?:\/\//.test(wsPath)) return wsPath
    const origin = base.replace(/^http/, 'ws').replace(/\/+$/, '')
    return `${origin}${wsPath.startsWith('/') ? '' : '/'}${wsPath}`
}

/** the largest box of the screen's shape that fits the stage */
export const fitScreen = (
    stage: { width: number; height: number },
    screen: { width: number; height: number } = SCREEN_SIZE
) => {
    if (stage.width <= 0 || stage.height <= 0 || screen.width <= 0 || screen.height <= 0) {
        return { width: 0, height: 0 }
    }
    const scale = Math.min(stage.width / screen.width, stage.height / screen.height)
    return {
        width: Math.floor(screen.width * scale),
        height: Math.floor(screen.height * scale),
    }
}

/**
 * the agent's pointer as a place in the shown box, in percent; null with no point. The point
 * counts in the step's own screen size when the step says it, else in `current` (the screen's
 * size now: the stream's canvas, GET /screen or the ScreenSize event)
 */
export const pointerPlace = (
    pointer: ComputerPointer | null,
    current: { width: number; height: number } = SCREEN_SIZE
) => {
    if (!pointer || typeof pointer.x !== 'number' || typeof pointer.y !== 'number') return null
    const screen =
        pointer.screenWidth && pointer.screenHeight
            ? { width: pointer.screenWidth, height: pointer.screenHeight }
            : current
    const clamp = (value: number) => Math.min(100, Math.max(0, value))
    return {
        left: clamp((pointer.x / screen.width) * 100),
        top: clamp((pointer.y / screen.height) * 100),
    }
}

/** a click step draws a ring under the pointer */
export const isClickStep = (action: string) => /click/i.test(action)

/**
 * a box dragged on the shown screen (CSS pixels of the shown box) as a box of screen pixels;
 * null when it is too small to mean anything
 */
export const screenArea = (
    drag: { x1: number; y1: number; x2: number; y2: number },
    shown: { width: number; height: number },
    screen: { width: number; height: number } = SCREEN_SIZE
) => {
    if (shown.width <= 0 || shown.height <= 0) return null
    const sx = screen.width / shown.width
    const sy = screen.height / shown.height
    const clampX = (value: number) => Math.min(screen.width, Math.max(0, Math.round(value * sx)))
    const clampY = (value: number) => Math.min(screen.height, Math.max(0, Math.round(value * sy)))
    const x = clampX(Math.min(drag.x1, drag.x2))
    const y = clampY(Math.min(drag.y1, drag.y2))
    const width = clampX(Math.max(drag.x1, drag.x2)) - x
    const height = clampY(Math.max(drag.y1, drag.y2)) - y
    if (width < 8 || height < 8) return null
    return { x, y, width, height }
}

/** the picture of one area of the screen's canvas, as a PNG file for the prompt (RC12-A) */
export const screenPicture = {
    crop: (
        canvas: HTMLCanvasElement,
        area: { x: number; y: number; width: number; height: number }
    ): Promise<File> =>
        new Promise((resolve, reject) => {
            const out = document.createElement('canvas')
            out.width = area.width
            out.height = area.height
            const context = out.getContext('2d')
            if (!context) {
                reject(new Error('This browser cannot cut the picture.'))
                return
            }
            context.drawImage(
                canvas,
                area.x,
                area.y,
                area.width,
                area.height,
                0,
                0,
                area.width,
                area.height
            )
            out.toBlob((blob) => {
                if (!blob) {
                    reject(new Error('This browser cannot cut the picture.'))
                    return
                }
                resolve(new File([blob], `screen-${Date.now()}.png`, { type: 'image/png' }))
            }, 'image/png')
        }),
}

/** RC5-A: the cap of a file dropped on the screen (the server's) */
export { SCREEN_FILE_MAX_BYTES, SCREEN_FILE_MAX_MB } from '@december/shared/attachments'

/**
 * DT9-A: the picture quality for the link: lighter on slow links and on phones. noVNC's
 * qualityLevel is 0 (light) to 9 (sharp), compressionLevel 0 (none) to 9 (most)
 */
export const pickScreenQuality = (link: {
    effectiveType?: string
    downlinkMbps?: number
    saveData?: boolean
    isPhone?: boolean
}) => {
    let quality = 7
    let compression = 2
    const type = link.effectiveType
    if (link.saveData || type === 'slow-2g' || type === '2g') {
        quality = 2
        compression = 9
    } else if (type === '3g' || (typeof link.downlinkMbps === 'number' && link.downlinkMbps < 2)) {
        quality = 4
        compression = 6
    } else if (typeof link.downlinkMbps === 'number' && link.downlinkMbps >= 10) {
        quality = 8
        compression = 1
    }
    if (link.isPhone) {
        quality = Math.max(0, quality - 2)
        compression = Math.min(9, compression + 2)
    }
    return { quality, compression }
}

/**
 * Opens the Computer tab on one step (a chat step row, DT4-A of task J). The workspace may not
 * show the tab yet, so the request waits here until the tab reads it.
 */
const STEP_REQUEST_EVENT = 'december:computer-step'
let pendingStep: { sessionId: string; stepId: string; at: number } | null = null

export const requestComputerStep = (sessionId: string, stepId: string) => {
    pendingStep = { sessionId, stepId, at: Date.now() }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(STEP_REQUEST_EVENT))
}

/** the step a request asks for (20 s at most), taken once */
export const takeComputerStepRequest = (sessionId: string): string | null => {
    if (!pendingStep || pendingStep.sessionId !== sessionId) return null
    const { stepId, at } = pendingStep
    pendingStep = null
    return Date.now() - at > 20_000 ? null : stepId
}

export const onComputerStepRequest = (handler: () => void) => {
    if (typeof window === 'undefined') return () => {}
    window.addEventListener(STEP_REQUEST_EVENT, handler)
    return () => window.removeEventListener(STEP_REQUEST_EVENT, handler)
}

/**
 * AS4-A: why the computer could not start or wake. no_credits and sandbox_limit come from the
 * server's code (the error's details); anything else keeps the server's words
 */
export interface MachineRefusal {
    kind: 'no_credits' | 'sandbox_limit' | 'other'
    text: string
}

/** E #1: the server refused a screen call because the worker pauses the computer now */
export const isPausingRefusal = (error: unknown): boolean => {
    const details = (error as { details?: unknown } | null)?.details
    const code =
        details && typeof details === 'object'
            ? (details as { code?: unknown }).code
            : (error as { code?: unknown } | null)?.code
    return code === 'pausing'
}

export const machineRefusalOf = (error: unknown, fallback: string): MachineRefusal => {
    const details = (error as { details?: unknown } | null)?.details
    const code =
        details && typeof details === 'object'
            ? (details as { code?: unknown }).code
            : (error as { code?: unknown } | null)?.code
    const text = error instanceof Error && error.message ? error.message : fallback
    if (code === 'no_credits') return { kind: 'no_credits', text }
    if (code === 'sandbox_limit') return { kind: 'sandbox_limit', text }
    return { kind: 'other', text }
}

/**
 * SW2-A, ONE4-B: the app's public link on one port. The server gives the link of the main
 * port (E2B's https://3000-<sandbox>.e2b.dev/ or a preview host with the port in it); another
 * port changes the number in it. null with no link (the caller uses the API's preview path)
 */
export const appPortUrl = (previewUrl: string | null | undefined, port: number): string | null => {
    if (previewUrl) {
        const e2b = /^(https?:\/\/)\d+-/
        if (e2b.test(previewUrl)) return previewUrl.replace(e2b, `$1${port}-`)
        const host = /^(https?:\/\/session-[^/]*?-)\d+(\.preview\.)/
        if (host.test(previewUrl)) return previewUrl.replace(host, `$1${port}$2`)
        if (/\/preview\/\d+/.test(previewUrl)) {
            return previewUrl.replace(/\/preview\/\d+/, `/preview/${port}`)
        }
    }
    return null
}

/** one app port of the session and whether it listens now (G4) */
export interface AppPort {
    port: number
    running: boolean
}

/**
 * BAR2-A + G4: the app ports from GET /preview-port (`apps`, running first) and the ports the
 * page knows to listen (the live PreviewPortDetected event). A port that listens is running
 * even when the read said it did not
 */
export const appPortsOf = (
    apps: unknown,
    listening: Array<number | null | undefined>
): AppPort[] => {
    const byPort = new Map<number, AppPort>()
    for (const port of listening) {
        if (typeof port === 'number' && port > 0) byPort.set(port, { port, running: true })
    }
    if (Array.isArray(apps)) {
        for (const raw of apps) {
            const port = Number((raw as { port?: unknown } | null)?.port)
            if (!Number.isInteger(port) || port <= 0 || byPort.has(port)) continue
            byPort.set(port, { port, running: (raw as { running?: unknown }).running !== false })
        }
    }
    return [...byPort.values()].sort((a, b) =>
        a.running === b.running ? a.port - b.port : a.running ? -1 : 1
    )
}
