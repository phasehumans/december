export interface TerminalResizePayload {
    cols: number
    rows: number
}

/** what the terminal can do now (B2): no computer, it starts, it is paused, the shell runs */
export type TerminalStatus = 'none' | 'starting' | 'paused' | 'ready'

export interface TerminalPtySession {
    sessionId: string
    pid: number
    handle?: any
    /** the sandbox the shell runs in: in this worker's memory, or connected by its id */
    sandbox?: any
    cols: number
    rows: number
    attachedCount: number
    buffer: string
    isSpawning: boolean
    inputQueue: string[]
}

export interface HandleTerminalInputInput {
    sessionId: string
    data: string
}

export interface HandleTerminalResizeInput {
    sessionId: string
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
    cols?: number
    rows?: number
    sandbox?: any
}
