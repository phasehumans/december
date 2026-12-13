import type {
    ScreenControlMode,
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
    mode: ScreenControlMode
    /** while sleeping (DT10-A): the browser step that holds the last picture */
    stepId?: string
    /** off after a start of this sandbox failed (10 min): the words for the tab */
    error?: string
    errorKind?: ScreenStartErrorKind
    /** off because the computer pauses now (E #3): the tab shows it paused */
    reason?: 'pause'
    /** the size of the screen (SZ1-C) and who set it; 1024x768 `tab` when none is saved */
    size: ScreenSizeView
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

export interface SetScreenControl extends SessionOfUser {
    mode: ScreenControlMode
}

/** the chat notice row of a give back, as the web gets it with the ScreenControl event */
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
    minutes?: number
}

export interface AppendScreenNotice {
    sessionId: string
    /** what the agent reads in its history */
    content: string
    block: ScreenNoticeBlock
}

/** the end of a take over: `since` is when the user took it, null when not held */
export interface RecordGiveBack {
    sessionId: string
    since: number | null
    endedAt: number
}

export interface ExpireScreenControl {
    sessionId: string
}

/** reads the real size of the screen (a give back: the user may have changed it) */
export interface SyncScreenSize {
    sessionId: string
}

export interface SaveScreenSize extends ScreenSizeView {
    sessionId: string
}

export interface SetScreenControlResult {
    mode: ScreenControlMode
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

export interface ScreenProxyCheck {
    sessionId: string
    ticket: string | null
}

export interface RfbFilterResult {
    /** the bytes to send on, or null when nothing passes */
    forward: Buffer | null
    /** messages dropped (input of a viewer not in control) */
    dropped: number
    /** a key, click or clipboard of the user in control passed */
    inputPassed: boolean
    /** the stream cannot be read: close the socket */
    error?: string
}

export interface RfbInputFilter {
    push: (chunk: Buffer, allowInput: boolean) => RfbFilterResult
}
