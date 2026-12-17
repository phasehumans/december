/**
 * The Computer tab's real screen (CU1-B): the Redis keys and the shapes the server and the
 * worker share. The worker starts the screen in the sandbox (`december-screen start`) and
 * writes its state and VNC password; the server hands out one-use tickets and pipes the
 * browser's websocket to the sandbox's websockify port.
 */

/** websockify in the sandbox: 0.0.0.0:6080 -> x11vnc on 127.0.0.1:5900 */
export const SCREEN_WS_PORT = 6080
/** the VNC password file `december-screen start` reads (written by the worker, mode 600) */
export const SCREEN_VNC_PASS_PATH = '/home/user/.december/vnc.pass'
/**
 * the secret websockify asks for (`/websockify?token=<token>`, TokenFile plugin), written by
 * the worker (mode 600). Only the server's proxy knows it: the browser never gets it
 */
export const SCREEN_TOKEN_PATH = '/home/user/.december/screen.token'
/**
 * The sandbox's own ports (Computer screen, the agent's Chromium, E2B's envd). They are never
 * the user's app: the preview and the Desktop port icons skip them.
 */
export const SANDBOX_OWN_PORTS: readonly number[] = [5900, 6080, 9222, 49983]

/**
 * Reads the saved preview port of a session (`session_preview_port:<id>`). A port of the
 * sandbox itself, saved before those were skipped, is dropped, with its link.
 */
export const readSavedPreviewPort = (
    raw: string | null | undefined
): { port: number | null; ports: number[]; previewUrl: string | null } => {
    const none = { port: null, ports: [], previewUrl: null }
    if (!raw) return none
    let parsed: { port?: unknown; ports?: unknown; previewUrl?: unknown }
    try {
        parsed = JSON.parse(raw)
    } catch {
        // a broken saved value counts as no port
        return none
    }
    const isAppPort = (value: unknown): value is number =>
        typeof value === 'number' && Number.isInteger(value) && !SANDBOX_OWN_PORTS.includes(value)
    const port = isAppPort(parsed.port) ? parsed.port : null
    const ports = Array.isArray(parsed.ports) ? parsed.ports.filter(isAppPort) : []
    const previewUrl = port && typeof parsed.previewUrl === 'string' ? parsed.previewUrl : null
    return { port, ports, previewUrl }
}

export const SCREEN_WIDTH_PX = 1024
export const SCREEN_HEIGHT_PX = 768

/** a ticket opens one websocket, within this time */
export const SCREEN_TICKET_TTL_SECONDS = 60
/** the saved state and password of a screen; refreshed on each start or use */
export const SCREEN_STATE_TTL_SECONDS = 24 * 60 * 60

/** one channel for every session: closed screens, for the ws proxies */
export const SCREEN_SIGNAL_CHANNEL = 'screen_signal'

export type ScreenStatusValue = 'off' | 'starting' | 'live' | 'sleeping'
export type ScreenStep = 'screen' | 'desktop' | 'ready'

/** the line `december-screen start` prints for each step */
export const SCREEN_STEP_MARKER = 'DECEMBER_SCREEN_STEP:'
export const SCREEN_STEPS: readonly ScreenStep[] = ['screen', 'desktop', 'ready']

/** what the worker saves in `screen_state:<id>` */
export interface ScreenState {
    status: 'starting' | 'live'
    step?: ScreenStep
    /** the sandbox the screen runs in: a state of another sandbox is stale */
    sandboxId: string
    /** `sandbox.getHost(6080)`: host only (wss is added), or a full ws:// or wss:// url */
    host?: string
    /** the E2B traffic access token, only for a sandbox made with restricted public traffic */
    trafficToken?: string
    at: number
}

/** a message on SCREEN_SIGNAL_CHANNEL */
export interface ScreenSignal {
    sessionId: string
    /** the screen stopped (pause, stop, restart): open sockets close */
    closed?: boolean
}

export const screenKeys = {
    state: (sessionId: string) => `screen_state:${sessionId}`,
    vncPass: (sessionId: string) => `screen_vnc_pass:${sessionId}`,
    /** websockify's token (server only, never sent to the browser) */
    wsToken: (sessionId: string) => `screen_ws_token:${sessionId}`,
    /** the user's time zone (the last Start screen, else the account's at the first start) */
    timeZone: (sessionId: string) => `screen_tz:${sessionId}`,
    ticket: (ticket: string) => `screen_ticket:${ticket}`,
    /** one start at a time, across workers */
    startLock: (sessionId: string) => `screen_start_lock:${sessionId}`,
    /**
     * the screen went to sleep (DT10-A): `{ sandboxId, at, stepId }`, the last picture in
     * `stepId`. a new `state` (a start) wins over it
     */
    sleeping: (sessionId: string) => `screen_sleeping:${sessionId}`,
    /**
     * the size of the screen (SZ1-C, DT12-A): `{ width, height, source, at }`, written on
     * each start and size change. Q1: a `user` size stays until Fit the tab
     */
    size: (sessionId: string) => `screen_size:${sessionId}`,
    /** the last start that failed: `{ kind, error, sandboxId, at }` for 10 min */
    error: (sessionId: string) => `screen_error:${sessionId}`,
    /**
     * the facts of the computer (LB1-E): `{ sandboxId, os, osId, cpuCount, memoryMb, at }`,
     * read on the computer at each start of its screen. It stays when the screen stops
     */
    machine: (sessionId: string) => `screen_machine:${sessionId}`,
}

const STATUSES = new Set(['starting', 'live'])

/** the saved state, or null when it is missing or broken */
export const parseScreenState = (raw: string | null | undefined): ScreenState | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object') return null
        if (!STATUSES.has(value.status) || typeof value.sandboxId !== 'string') return null
        return {
            status: value.status,
            step: SCREEN_STEPS.includes(value.step) ? value.step : undefined,
            sandboxId: value.sandboxId,
            host: typeof value.host === 'string' ? value.host : undefined,
            trafficToken: typeof value.trafficToken === 'string' ? value.trafficToken : undefined,
            at: typeof value.at === 'number' ? value.at : 0,
        }
    } catch {
        // Intentionally swallowed: a broken value reads as no screen
        return null
    }
}

/** an IANA time zone name such as Europe/Berlin or America/Argentina/Buenos_Aires */
export const isScreenTimeZone = (value: unknown): value is string => {
    if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false
    if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return false
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value })
        return true
    } catch {
        // Intentionally swallowed: not a zone this runtime knows
        return false
    }
}

/** the screen sleeps after this long with no agent step and no viewer (DT10-A) */
export const SCREEN_SLEEP_MS = 10 * 60 * 1000

/** what the worker saves in `screen_sleeping:<id>` when the screen goes to sleep */
export interface ScreenSleepState {
    sandboxId: string
    at: number
    /** the browser step that holds the last picture of the screen */
    stepId?: string
}

/** the saved sleep, or null when it is missing or broken */
export const parseScreenSleep = (raw: string | null | undefined): ScreenSleepState | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object' || typeof value.sandboxId !== 'string') return null
        return {
            sandboxId: value.sandboxId,
            at: typeof value.at === 'number' ? value.at : 0,
            ...(typeof value.stepId === 'string' ? { stepId: value.stepId } : {}),
        }
    } catch {
        // Intentionally swallowed: a broken value reads as no sleep
        return null
    }
}

/** the sizes of ⋯ > Screen size (DT12-A); the screen starts at the first */
export const SCREEN_SIZES = ['1024x768', '1280x800'] as const
export type ScreenSizeName = (typeof SCREEN_SIZES)[number]

export interface ScreenDimensions {
    width: number
    height: number
}

/**
 * Any screen size (SZ1-C): the Computer tab's shape, or a size the user picked. Both sides
 * are multiples of 8 within these limits. ZM1-C: the smallest is 800 x 500 (before:
 * 1024 x 640), so the screen fits a narrow tab at 100%. `december-screen` (allowed_size)
 * holds the same numbers: change both together.
 */
export const SCREEN_SIZE_LIMITS = {
    minWidth: 800,
    maxWidth: 1600,
    minHeight: 500,
    maxHeight: 1200,
    step: 8,
} as const

/** `tab`: the Computer tab's shape (follows it); `user`: picked, stays until Fit the tab */
export type ScreenSizeSource = 'tab' | 'user'

/** what `screen_size:<id>` holds */
export interface ScreenSizeState extends ScreenDimensions {
    source: ScreenSizeSource
    at: number
}

/** the `ScreenSize` agent event, after every change of the size (any path) */
export interface ScreenSizeEvent extends ScreenDimensions {
    type: 'ScreenSize'
    sessionId: string
    source: ScreenSizeSource
}

/**
 * The size file `december-screen` writes on each start and size change (also the desktop's
 * Right click > Screen size): one line `<W>x<H> <tab|user> <ms>`.
 */
export const SCREEN_SIZE_FILE = '/tmp/december-screen/size'

export const DEFAULT_SCREEN_SIZE: ScreenDimensions = {
    width: SCREEN_WIDTH_PX,
    height: SCREEN_HEIGHT_PX,
}

/** a size the screen can take: whole multiples of 8 within SCREEN_SIZE_LIMITS */
export const isAllowedScreenSize = (width: unknown, height: unknown): boolean => {
    const { minWidth, maxWidth, minHeight, maxHeight, step } = SCREEN_SIZE_LIMITS
    return (
        typeof width === 'number' &&
        typeof height === 'number' &&
        Number.isInteger(width) &&
        Number.isInteger(height) &&
        width >= minWidth &&
        width <= maxWidth &&
        height >= minHeight &&
        height <= maxHeight &&
        width % step === 0 &&
        height % step === 0
    )
}

const sizeSource = (value: unknown): ScreenSizeSource => (value === 'tab' ? 'tab' : 'user')

/**
 * The saved size, or null when it is missing or broken. Reads the older `{ size: 'WxH', at }`
 * of the ⋯ menu as a size the user picked. Every start and every change writes it again,
 * so it is the size of the screen now (the agent's tool reads the real one each step).
 */
export const parseScreenSizeState = (raw: string | null | undefined): ScreenSizeState | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object') return null
        let { width, height } = value as { width?: unknown; height?: unknown }
        if (typeof value.size === 'string' && width === undefined && height === undefined) {
            ;[width, height] = value.size.split('x').map(Number)
        }
        if (!isAllowedScreenSize(width, height)) return null
        return {
            width: width as number,
            height: height as number,
            source: sizeSource(value.source),
            at: typeof value.at === 'number' ? value.at : 0,
        }
    } catch {
        // Intentionally swallowed: a broken value reads as no saved size
        return null
    }
}

/** the size of the screen as Redis knows it: the saved one, else the start size */
export const parseScreenSize = (raw: string | null | undefined): ScreenDimensions => {
    const saved = parseScreenSizeState(raw)
    return saved ? { width: saved.width, height: saved.height } : DEFAULT_SCREEN_SIZE
}

/**
 * The size file's line (`1280x880 user 1765630000000`), or null. A line from an older
 * desktop has no source: a size picked on the desktop is the user's.
 */
export const parseScreenSizeLine = (
    line: string | null | undefined
): (ScreenDimensions & { source: ScreenSizeSource }) | null => {
    const match = /^(\d{3,4})x(\d{3,4})(?:\s+(tab|user))?/.exec((line ?? '').trim())
    if (!match) return null
    const width = Number(match[1])
    const height = Number(match[2])
    if (!isAllowedScreenSize(width, height)) return null
    return { width, height, source: sizeSource(match[3]) }
}

/**
 * The size of the screenshots the agent gets (SZ1-C): the screen scaled down to fit inside
 * 1280x800, aspect kept, never up. The agent's coordinates are in this size.
 */
export const AGENT_SCREEN_MAX: ScreenDimensions = { width: 1280, height: 800 }

export const agentScreenSize = (real: ScreenDimensions): ScreenDimensions => {
    const scale = Math.min(
        1,
        AGENT_SCREEN_MAX.width / real.width,
        AGENT_SCREEN_MAX.height / real.height
    )
    if (scale >= 1) return { width: real.width, height: real.height }
    return {
        width: Math.max(1, Math.round(real.width * scale)),
        height: Math.max(1, Math.round(real.height * scale)),
    }
}

/** a point the agent gave (in its picture's size) on the real screen, inside it */
export const toRealScreenPoint = (
    point: { x: number; y: number },
    real: ScreenDimensions,
    shown: ScreenDimensions
): { x: number; y: number } => {
    const clampTo = (value: number, max: number) =>
        Math.min(max - 1, Math.max(0, Math.round(value)))
    return {
        x: clampTo((point.x * real.width) / shown.width, real.width),
        y: clampTo((point.y * real.height) / shown.height, real.height),
    }
}

/** a point of the real screen in the agent's picture's size (for its labels) */
export const toShownScreenPoint = (
    point: { x: number; y: number },
    real: ScreenDimensions,
    shown: ScreenDimensions
): { x: number; y: number } => ({
    x: Math.min(shown.width - 1, Math.round((point.x * shown.width) / real.width)),
    y: Math.min(shown.height - 1, Math.round((point.y * shown.height) / real.height)),
})

/**
 * Why a start failed: `no_screen` (a sandbox from an old template, no december-screen: a
 * new session gets one), `failed` (anything else: Try again)
 */
export type ScreenStartErrorKind = 'no_screen' | 'failed'

/** the words the Computer tab shows for a failed start */
export const SCREEN_START_ERROR_TEXT: Record<ScreenStartErrorKind, string> = {
    no_screen: 'This computer has no screen. Start a new session to get one.',
    failed: 'The screen did not start.',
}

/** a failed start is shown this long (GET /screen) */
export const SCREEN_ERROR_TTL_SECONDS = 10 * 60

/** what the worker saves in `screen_error:<id>` */
export interface ScreenStartErrorState {
    kind: ScreenStartErrorKind
    error: string
    sandboxId: string
    at: number
}

/** the `ScreenStatus` agent event */
export interface ScreenStatusEvent {
    type: 'ScreenStatus'
    status: ScreenStatusValue
    step?: ScreenStep
    /** sleeping: the step that holds the last picture */
    stepId?: string
    /** off after a failed start: the words for the tab */
    error?: string
    errorKind?: ScreenStartErrorKind
    /** off because the computer pauses: the tab shows it paused, not Start screen */
    reason?: 'pause'
}

/** the saved start error, or null when it is missing or broken */
export const parseScreenError = (raw: string | null | undefined): ScreenStartErrorState | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object' || typeof value.sandboxId !== 'string') return null
        const kind: ScreenStartErrorKind = value.kind === 'no_screen' ? 'no_screen' : 'failed'
        return {
            kind,
            error: typeof value.error === 'string' ? value.error : SCREEN_START_ERROR_TEXT[kind],
            sandboxId: value.sandboxId,
            at: typeof value.at === 'number' ? value.at : 0,
        }
    } catch {
        // Intentionally swallowed: a broken value reads as no error
        return null
    }
}

/**
 * LB1-E: what the Computer bar says of the machine ("Ubuntu 24.04 · 2 CPU · 1 GB"). Every
 * part is read on the real computer when its screen starts; a part nobody read is null.
 */
export interface ScreenMachineFacts {
    /** PRETTY_NAME of /etc/os-release ("Ubuntu 24.04.1 LTS", "Debian GNU/Linux 12 (bookworm)") */
    os: string | null
    /** ID of /etc/os-release (ubuntu, debian): picks the mark */
    osId: string | null
    /** `nproc` */
    cpuCount: number | null
    /** MemTotal of /proc/meminfo in MiB (a little under the size the computer was made with) */
    memoryMb: number | null
}

/** what the worker saves in `screen_machine:<id>` */
export interface ScreenMachineState extends ScreenMachineFacts {
    /** the sandbox the facts were read on: facts of another sandbox are not shown */
    sandboxId: string
    at: number
}

/** `machine` of GET /session/:id/screen */
export interface ScreenMachine extends ScreenMachineFacts {
    /** ISO time of the computer's last start or wake; null when it does not run */
    startedAt: string | null
}

/** the `ScreenMachine` agent event, after the facts were read at a screen start */
export interface ScreenMachineEvent extends ScreenMachineFacts {
    type: 'ScreenMachine'
    sessionId: string
}

/** a session can live 30 days: the facts stay that long after the last screen start */
export const SCREEN_MACHINE_TTL_SECONDS = 31 * 24 * 60 * 60

export const NO_SCREEN_MACHINE_FACTS: ScreenMachineFacts = {
    os: null,
    osId: null,
    cpuCount: null,
    memoryMb: null,
}

/** the value of one key of an os-release file: quotes off, shell escapes read */
const osReleaseValue = (text: string, key: string): string | null => {
    for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith(`${key}=`)) continue
        let value = trimmed.slice(key.length + 1).trim()
        const quote = value[0]
        if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) {
            value = value.slice(1, -1)
            if (quote === '"') value = value.replace(/\\(["$`\\])/g, '$1')
        }
        value = value.trim()
        if (!value || value.length > 80) return null
        return value
    }
    return null
}

/** PRETTY_NAME and ID of an /etc/os-release text; null for a part it does not have */
export const parseOsRelease = (
    text: string | null | undefined
): Pick<ScreenMachineFacts, 'os' | 'osId'> => {
    const source = String(text ?? '')
    const id = osReleaseValue(source, 'ID')
    return {
        os: osReleaseValue(source, 'PRETTY_NAME'),
        osId: id && /^[a-z0-9._-]+$/.test(id) ? id : null,
    }
}

const factText = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 && value.length <= 80 ? value : null

const factCount = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null

/** the saved facts, or null when they are missing or broken */
export const parseScreenMachineState = (
    raw: string | null | undefined
): ScreenMachineState | null => {
    if (!raw) return null
    try {
        const value = JSON.parse(raw)
        if (!value || typeof value !== 'object' || typeof value.sandboxId !== 'string') return null
        return {
            sandboxId: value.sandboxId,
            os: factText(value.os),
            osId: factText(value.osId),
            cpuCount: factCount(value.cpuCount),
            memoryMb: factCount(value.memoryMb),
            at: typeof value.at === 'number' ? value.at : 0,
        }
    } catch {
        // Intentionally swallowed: a broken value reads as no facts
        return null
    }
}
