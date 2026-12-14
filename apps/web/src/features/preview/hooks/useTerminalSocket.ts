import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { getWebSocketUrl } from '@/shared/config/env'

/** the socket to the shells: on the way, up, or lost */
export type TerminalSocketState = 'connecting' | 'connected' | 'lost'

/** one of the user's shells (TM2-B): `s1` is Shell 1, up to `s4` */
export interface TerminalShell {
    id: string
    name: string
    /** the shell's process on the computer, once it runs (review V5: what runs in it) */
    pid?: number
}

export type ShellAction = 'create' | 'rename' | 'clear' | 'close'

/** what a shell's screen does with output: `replay` is the old output, it starts over */
export type ShellWriter = (data: string, replay: boolean) => void

export const MAX_SHELLS = 4
export const DEFAULT_SHELL: TerminalShell = { id: 's1', name: 'Shell 1' }

const TERMINAL_STATUSES: readonly MachineStatus[] = ['none', 'starting', 'paused', 'ready']
const SHELL_ID = /^s[1-4]$/
// keys typed before the socket is up; capped so a dead link cannot grow it forever
const MAX_PENDING_BYTES = 16 * 1024
// output of a shell whose screen is not in the page yet (a new Shell 2)
const MAX_BACKLOG_BYTES = 256 * 1024
// review F3: this long without a link, the bar says "Connection lost" (retries go on)
export const LOST_AFTER_MS = 15_000
// review F6: shell actions (+, rename, close) made while the link is down, sent when it is back
const MAX_PENDING_ACTIONS = 8
const PENDING_ACTION_MS = 15_000

export interface TerminalSocket {
    socketState: TerminalSocketState
    /** the shell status the worker said last; null until it speaks */
    shellStatus: MachineStatus | null
    /** the shells, Shell 1 first; never empty (Shell 1 starts on the first key) */
    shells: TerminalShell[]
    send: (shellId: string, data: string) => void
    resize: (shellId: string, cols: number, rows: number) => void
    shellAction: (action: ShellAction, shellId?: string, name?: string) => void
    /** the screen of a shell takes its output; the return stops it */
    register: (shellId: string, writer: ShellWriter) => () => void
}

/** a TERMINAL_DATA payload: `{ shellId, data, replay }`, or a plain string from Shell 1 */
export const readTerminalData = (
    payload: unknown,
    sessionId: string
): { shellId: string; data: string; replay: boolean } | null => {
    if (typeof payload === 'string')
        return { shellId: DEFAULT_SHELL.id, data: payload, replay: false }
    if (!payload || typeof payload !== 'object') return null
    const value = payload as {
        sessionId?: string
        shellId?: string
        data?: unknown
        replay?: unknown
    }
    if (value.sessionId && value.sessionId !== sessionId) return null
    if (typeof value.data !== 'string') return null
    const shellId = typeof value.shellId === 'string' ? value.shellId : DEFAULT_SHELL.id
    if (!SHELL_ID.test(shellId)) return null
    return { shellId, data: value.data, replay: value.replay === true }
}

export const readTerminalShells = (payload: unknown): TerminalShell[] | null => {
    const shells = (payload as { shells?: unknown })?.shells
    if (!Array.isArray(shells)) return null
    return shells
        .filter(
            (shell): shell is TerminalShell =>
                Boolean(shell) &&
                typeof shell.id === 'string' &&
                SHELL_ID.test(shell.id) &&
                typeof shell.name === 'string'
        )
        .map((shell) => ({
            id: shell.id,
            name: shell.name,
            ...(Number.isInteger(shell.pid) && (shell.pid as number) > 0 && { pid: shell.pid }),
        }))
}

interface PendingAction {
    payload: { action: ShellAction; shellId?: string; name?: string }
    at: number
}

/**
 * The Terminal's one socket (TM2-B): the session's status, the list of shells, and each
 * shell's keys, sizes and output by its id.
 */
export const useTerminalSocket = (
    sessionId: string | null | undefined,
    attempt: number,
    /** the session's computer from the saved session: a change (resume, pause) wins */
    machineStatus: MachineStatus
): TerminalSocket => {
    const [socketState, setSocketState] = React.useState<TerminalSocketState>('connecting')
    const [shellStatus, setShellStatus] = React.useState<MachineStatus | null>(null)
    const [shellList, setShellList] = React.useState<TerminalShell[] | null>(null)
    const socketRef = React.useRef<any>(null)
    const writersRef = React.useRef(new Map<string, ShellWriter>())
    const backlogRef = React.useRef(new Map<string, { chunks: string[]; bytes: number }>())
    const pendingRef = React.useRef<Array<{ shellId: string; data: string }>>([])
    const pendingBytesRef = React.useRef(0)
    const sizesRef = React.useRef(new Map<string, { cols: number; rows: number }>())
    const actionsRef = React.useRef<PendingAction[]>([])
    // the terminal of this socket is joined: shell actions can go (the server checks it)
    const joinedRef = React.useRef(false)

    // the saved session changed (a resume, a pause): its state wins until the shell speaks
    React.useEffect(() => {
        setShellStatus(null)
    }, [machineStatus])

    const deliver = React.useCallback((shellId: string, data: string, replay: boolean) => {
        const writer = writersRef.current.get(shellId)
        if (writer) {
            writer(data, replay)
            return
        }
        const backlog = backlogRef.current.get(shellId) ?? { chunks: [], bytes: 0 }
        if (replay) {
            backlog.chunks = []
            backlog.bytes = 0
        }
        if (backlog.bytes + data.length > MAX_BACKLOG_BYTES) return
        backlog.chunks.push(data)
        backlog.bytes += data.length
        backlogRef.current.set(shellId, backlog)
    }, [])

    React.useEffect(() => {
        if (!sessionId) return
        setSocketState('connecting')
        setShellStatus(null)
        let socket: any = null
        let isMounted = true
        let lostTimer: number | undefined
        joinedRef.current = false

        // review F3: while socket.io retries, "Connecting" for 15 s, then "Connection lost"
        const waitThenLost = () => {
            if (lostTimer !== undefined) return
            lostTimer = window.setTimeout(() => {
                lostTimer = undefined
                if (isMounted && !socket?.connected) setSocketState('lost')
            }, LOST_AFTER_MS)
        }
        const stopLostTimer = () => {
            if (lostTimer !== undefined) window.clearTimeout(lostTimer)
            lostTimer = undefined
        }
        waitThenLost()

        const flushActions = () => {
            const now = Date.now()
            const due = actionsRef.current.filter((item) => now - item.at <= PENDING_ACTION_MS)
            actionsRef.current = []
            for (const item of due) socket?.emit('TERMINAL_SHELL', { sessionId, ...item.payload })
        }

        const emitSize = (shellId: string, size: { cols: number; rows: number }) => {
            socket?.emit('TERMINAL_RESIZE', { sessionId, shellId, ...size })
        }

        import('socket.io-client')
            .then(({ io }) => {
                if (!isMounted) return
                // the socket server itself (:4000 locally), not the page's same-origin api proxy
                socket = io(getWebSocketUrl(), {
                    path: '/socket.io/',
                    withCredentials: true,
                    // keep trying: a server restart or a deploy must not leave the terminal dead
                    reconnection: true,
                    reconnectionAttempts: Infinity,
                    reconnectionDelay: 1000,
                    reconnectionDelayMax: 5000,
                })
                socketRef.current = socket

                socket.on('connect', () => {
                    if (!isMounted) return
                    stopLostTimer()
                    joinedRef.current = false
                    // "connected" is only the socket: the bar waits for TERMINAL_STATUS (B2)
                    setSocketState('connected')
                    socket.emit('join_session_terminal', { sessionId })
                    for (const [shellId, size] of sizesRef.current) emitSize(shellId, size)
                    for (const item of pendingRef.current) {
                        socket.emit('TERMINAL_INPUT', { sessionId, ...item })
                    }
                    pendingRef.current = []
                    pendingBytesRef.current = 0
                })

                socket.on('TERMINAL_STATUS', (payload: any) => {
                    if (!isMounted) return
                    if (payload?.sessionId && payload.sessionId !== sessionId) return
                    const next = payload?.status
                    if (TERMINAL_STATUSES.includes(next)) setShellStatus(next)
                    // the first word after a join: the server knows this socket's terminal now
                    if (!joinedRef.current) {
                        joinedRef.current = true
                        flushActions()
                    }
                })

                socket.on('TERMINAL_SHELLS', (payload: any) => {
                    if (!isMounted) return
                    if (payload?.sessionId && payload.sessionId !== sessionId) return
                    const shells = readTerminalShells(payload)
                    if (shells) setShellList(shells)
                    if (!joinedRef.current) {
                        joinedRef.current = true
                        flushActions()
                    }
                })

                socket.on('TERMINAL_DATA', (payload: unknown) => {
                    if (!isMounted) return
                    const item = readTerminalData(payload, sessionId)
                    if (item) deliver(item.shellId, item.data, item.replay)
                })

                socket.on('disconnect', (reason: string) => {
                    if (!isMounted) return
                    // the server closed it on purpose: socket.io does not retry that by itself
                    if (reason === 'io server disconnect') socket.connect()
                    joinedRef.current = false
                    setSocketState('connecting')
                    waitThenLost()
                })

                socket.on('connect_error', () => {
                    if (!isMounted) return
                    // still retrying: "Connecting" until 15 s have gone, then "lost"
                    if (!socket.active) {
                        stopLostTimer()
                        setSocketState('lost')
                        return
                    }
                    waitThenLost()
                })
            })
            .catch(() => {
                if (isMounted) setSocketState('lost')
            })

        return () => {
            isMounted = false
            joinedRef.current = false
            stopLostTimer()
            if (socket) {
                socket.emit('leave_session_terminal', { sessionId })
                socket.disconnect()
            }
            socketRef.current = null
        }
    }, [sessionId, attempt, deliver])

    // a new session starts with its own shells
    React.useEffect(() => {
        setShellList(null)
        backlogRef.current.clear()
        sizesRef.current.clear()
        pendingRef.current = []
        pendingBytesRef.current = 0
        actionsRef.current = []
    }, [sessionId])

    const send = React.useCallback(
        (shellId: string, data: string) => {
            const socket = socketRef.current
            if (socket?.connected) {
                socket.emit('TERMINAL_INPUT', { sessionId, shellId, data })
            } else if (pendingBytesRef.current + data.length <= MAX_PENDING_BYTES) {
                pendingRef.current.push({ shellId, data })
                pendingBytesRef.current += data.length
            }
        },
        [sessionId]
    )

    const resize = React.useCallback(
        (shellId: string, cols: number, rows: number) => {
            const last = sizesRef.current.get(shellId)
            if (last && last.cols === cols && last.rows === rows) return
            sizesRef.current.set(shellId, { cols, rows })
            const socket = socketRef.current
            if (socket?.connected) {
                socket.emit('TERMINAL_RESIZE', { sessionId, shellId, cols, rows })
            }
        },
        [sessionId]
    )

    const shellAction = React.useCallback(
        (action: ShellAction, shellId?: string, name?: string) => {
            const payload = {
                action,
                ...(shellId && { shellId }),
                ...(name !== undefined && { name }),
            }
            const socket = socketRef.current
            if (socket?.connected && joinedRef.current) {
                socket.emit('TERMINAL_SHELL', { sessionId, ...payload })
                return
            }
            // review F6: the link is down; the action goes when it is back, like keys do
            if (actionsRef.current.length < MAX_PENDING_ACTIONS) {
                actionsRef.current.push({ payload, at: Date.now() })
            }
        },
        [sessionId]
    )

    const register = React.useCallback((shellId: string, writer: ShellWriter) => {
        writersRef.current.set(shellId, writer)
        const backlog = backlogRef.current.get(shellId)
        if (backlog) {
            backlogRef.current.delete(shellId)
            for (const chunk of backlog.chunks) writer(chunk, false)
        }
        return () => {
            if (writersRef.current.get(shellId) === writer) writersRef.current.delete(shellId)
        }
    }, [])

    const shells = React.useMemo(
        () => (shellList && shellList.length > 0 ? shellList : [DEFAULT_SHELL]),
        [shellList]
    )

    return { socketState, shellStatus, shells, send, resize, shellAction, register }
}
