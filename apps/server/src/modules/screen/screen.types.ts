import type {
    ScreenMachine,
    ScreenMachineState,
    ScreenSizeSource,
    ScreenStartErrorKind,
    ScreenState,
    ScreenStep,
} from '@december/shared'

/** the session fields every screen route checks */
export interface ScreenSession {
    id: string
    vmId: string | null
    sandboxStatus: string | null
    /** when the sandbox started or woke last: a start error from before is old (E #2) */
    sandboxStartedAt?: Date | null
}

export interface SessionOfUser {
    userId: string
    sessionId: string
}

export interface StartScreen extends SessionOfUser {
    tz?: string
}

/** the proxy could not reach (or lost) websockify of a screen Redis calls live */
export interface VerifyScreen {
    sessionId: string
    userId: string
    sandboxId: string
}

export interface StartScreenResult {
    status: 'starting' | 'live'
}

export interface ScreenStatusResult {
    status: 'off' | 'starting' | 'live' | 'sleeping'
    step?: ScreenStep
    /** while sleeping (DT10-A): the browser step that holds the last picture */
    stepId?: string
    /** off after a start of this sandbox failed (10 min): the words for the tab */
    error?: string
    errorKind?: ScreenStartErrorKind
    /** off because the computer pauses now (E #3): the tab shows it paused */
    reason?: 'pause'
    /** the size of the screen (SZ1-C) and who set it; 1024x768 `tab` when none is saved */
    size: ScreenSizeView
    /**
     * LB1-E: the machine, for the Computer bar. Read on the computer when its screen
     * starts; a part that was never read is null (never a guess)
     */
    machine: ScreenMachine
}

/** reads the machine of a session for GET /screen */
export interface ReadScreenMachine {
    session: ScreenSession
}

/** the saved facts of a computer and the session they are shown for */
export interface ToScreenMachine {
    saved: ScreenMachineState | null
    session: ScreenSession
}

export interface ScreenSizeView {
    width: number
    height: number
    source: ScreenSizeSource
}

export interface ScreenTicketResult {
    ticket: string
    password: string
    wsPath: string
}

/** a chat notice row of the screen (a restart), as the web gets it with ChatNotice */
export interface ScreenNoticeRow {
    id: string
    role: 'SYSTEM'
    content: string
    status: 'done'
    blocks: ScreenNoticeBlock[]
    sequence: number
    createdAt: string
    updatedAt: string
}

/** the one block of a notice row; the web draws `text` as a divider line */
export interface ScreenNoticeBlock {
    type: 'notice'
    kind: string
    text: string
}

export interface AppendScreenNotice {
    sessionId: string
    /** what the agent reads in its history */
    content: string
    block: ScreenNoticeBlock
}

/** reads the real size of the screen (after a restart) */
export interface SyncScreenSize {
    sessionId: string
}

export interface SaveScreenSize extends ScreenSizeView {
    sessionId: string
}

/** a live screen of a running sandbox of this user (the 409 checks passed) */
export interface LiveScreen {
    session: ScreenSession & { vmId: string }
    state: ScreenState
}

/** what a ticket holds in Redis */
export interface ScreenTicket {
    sessionId: string
    userId: string
    sandboxId: string
}

/** RN11: who closed a screen stream first */
export type ScreenClosedBy = 'client' | 'upstream' | 'server'

/** RN11: the log line of one closed stream */
export interface ScreenCloseRecord {
    sessionId: string
    /** the close code the browser got, or the one it sent when it closed first */
    code: number
    by: ScreenClosedBy
    /** how long the stream was up */
    upMs: number
    /** the code websockify closed with, when it closed first */
    upstreamCode?: number
}

/** RN7: the close code and reason for every open stream (1001, "server stops" when left out) */
export interface CloseAllScreens {
    code?: number
    reason?: string
}

/** the proxy's waits, shorter in tests */
export interface ScreenProxyTiming {
    /** between two pings (25 s) */
    pingMs?: number
    /** from the stale close to the drop of a link that did not answer it (5 s) */
    staleDropMs?: number
}

/** RN9: what the ticket limit counts by */
export interface TicketLimitKey {
    userId?: string
    sessionId?: unknown
}

/** RN8: counts the pings a socket did not answer */
export interface PongWatch {
    /** before each ping: false when the pings before it got no answer (the link is dead) */
    beat: () => boolean
    /** a pong, or anything else the socket sent */
    heard: () => void
}

export interface ScreenProxyCheck {
    sessionId: string
    ticket: string | null
}

export interface RfbFilterResult {
    /** the bytes to send on, or null when nothing passes */
    forward: Buffer | null
    /** messages dropped (the viewer's input: the screen is view only) */
    dropped: number
    /** the stream cannot be read: close the socket */
    error?: string
}

export interface RfbInputFilter {
    push: (chunk: Buffer) => RfbFilterResult
}
