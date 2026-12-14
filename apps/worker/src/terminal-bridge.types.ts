export interface TerminalResizePayload {
    cols: number
    rows: number
}

/** what the terminal can do now (B2): no computer, it starts, it is paused, the shell runs */
export type TerminalStatus = 'none' | 'starting' | 'paused' | 'ready'

/** one of the user's shells of a session (TM2-B): Shell 1 is `s1`, up to `s4` */
export interface TerminalShellInfo {
    id: string
    name: string
    /** the PTY's shell process, only when it runs (the web finds its child programs by it) */
    pid?: number
}

/** what the shell menu of the web asks for (TM2-B) */
export type TerminalShellAction = 'create' | 'rename' | 'clear' | 'close'

export interface TerminalPtySession {
    sessionId: string
    /** the shell of the session this PTY is (`s1` to `s4`) */
    shellId: string
    /** the name in the shell switch, "Shell 1" until the user renames it */
    name: string
    pid: number
    handle?: any
    /** the sandbox the shell runs in: in this worker's memory, or connected by its id */
    sandbox?: any
    cols: number
    rows: number
    attachedCount: number
    buffer: string
    isSpawning: boolean
    /** keys typed while the shell starts */
    inputQueue: string[]
    /** keys for the running shell that wait for the send on its way */
    outbox: string
    /** a send to the PTY is on its way: new keys wait in the outbox */
    isSending: boolean
}

export interface HandleTerminalInputInput {
    sessionId: string
    /** the shell the keys go to; Shell 1 when not given */
    shellId?: string
    data: string
}

export interface HandleTerminalResizeInput {
    sessionId: string
    shellId?: string
    cols: number
    rows: number
}

export interface HandleTerminalAttachInput {
    sessionId: string
    userId?: string
    /** the socket that opened the terminal: only it gets the old output */
    socketId?: string
    /** the server only says the viewer is still there */
    refresh?: boolean
}

export interface HandleTerminalDetachInput {
    sessionId: string
    userId?: string
    socketId?: string
}

export interface HandleShellActionInput {
    sessionId: string
    action: TerminalShellAction
    shellId?: string
    /** the new name, for rename */
    name?: string
}

export interface DestroyPtySessionInput {
    sessionId: string
    /** the status to tell open terminals, when the sandbox paused or stopped */
    status?: TerminalStatus
}

export interface OnSandboxReadyInput {
    sessionId: string
    sandbox: any
}

export interface EnsurePtySessionInput {
    sessionId: string
    /** the shell to make; Shell 1 when not given */
    shellId?: string
    cols?: number
    rows?: number
    sandbox?: any
}
