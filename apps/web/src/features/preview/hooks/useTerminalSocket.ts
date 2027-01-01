import React from 'react'

import type { MachineStatus } from '@/features/preview/api/workspace'

import { getPageSocket, joinTerminalRoom } from '@/shared/lib/pageSocket'

/** the socket to the shells: on the way, up, or lost */
export type TerminalSocketState = 'connecting' | 'connected' | 'lost'

/** what a shell's screen does with output: `replay` is the old output, it starts over */
export type ShellWriter = (data: string, replay: boolean) => void

/** the user's shell (T1-A: one in a session) */
export const DEFAULT_SHELL_ID = 's1'

const TERMINAL_STATUSES: readonly MachineStatus[] = ['none', 'starting', 'paused', 'ready']
// an older session can still run s2 to s4, until the worker starts again
const SHELL_ID = /^s[1-4]$/
// keys typed before the socket is up; capped so a dead link cannot grow it forever
const MAX_PENDING_BYTES = 16 * 1024
// output of a shell whose screen is not in the page yet
const MAX_BACKLOG_BYTES = 256 * 1024
// review F3: this long without a link, the bar says "Connection lost" (retries go on)
export const LOST_AFTER_MS = 15_000

export interface TerminalSocket {
    socketState: TerminalSocketState
    /** the shell status the worker said last; null until it speaks */
    shellStatus: MachineStatus | null
    /** the user's shell, which starts on the first key */
    shellId: string
    send: (shellId: string, data: string) => void
    resize: (shellId: string, cols: number, rows: number) => void
    /** the screen of a shell takes its output; the return stops it */
    register: (shellId: string, writer: ShellWriter) => () => void
}

/** a TERMINAL_DATA payload: `{ shellId, data, replay }`, or a plain string from s1 */
export const readTerminalData = (
    payload: unknown,
    sessionId: string
): { shellId: string; data: string; replay: boolean } | null => {
    if (typeof payload === 'string')
        return { shellId: DEFAULT_SHELL_ID, data: payload, replay: false }
    if (!payload || typeof payload !== 'object') return null
    const value = payload as {
        sessionId?: string
        shellId?: string
        data?: unknown
        replay?: unknown
    }
    if (value.sessionId && value.sessionId !== sessionId) return null
    if (typeof value.data !== 'string') return null
    const shellId = typeof value.shellId === 'string' ? value.shellId : DEFAULT_SHELL_ID
    if (!SHELL_ID.test(shellId)) return null
    return { shellId, data: value.data, replay: value.replay === true }
}

/** a TERMINAL_SHELLS payload: the first shell of the session, null when it has none */
export const readFirstShellId = (payload: unknown): string | null => {
    const shells = (payload as { shells?: unknown } | null)?.shells
    if (!Array.isArray(shells)) return null
    const ids = shells.map((shell) => (shell as { id?: unknown } | null)?.id)
    return ids.find((id): id is string => typeof id === 'string' && SHELL_ID.test(id)) ?? null
}

/**
 * The Terminal's link, on the socket of the page: the session's status, the user's shell, and
 * its keys, size and output.
 */
export const useTerminalSocket = (
    sessionId: string | null | undefined,
    attempt: number,
    /** the session's computer from the saved session: a change (resume, pause) wins */
    machineStatus: MachineStatus
): TerminalSocket => {
    const [socketState, setSocketState] = React.useState<TerminalSocketState>('connecting')
    const [shellStatus, setShellStatus] = React.useState<MachineStatus | null>(null)
    const [shellId, setShellId] = React.useState(DEFAULT_SHELL_ID)
    const socketRef = React.useRef<any>(null)
    const writersRef = React.useRef(new Map<string, ShellWriter>())
    const backlogRef = React.useRef(new Map<string, { chunks: string[]; bytes: number }>())
    const pendingRef = React.useRef<Array<{ shellId: string; data: string }>>([])
    const pendingBytesRef = React.useRef(0)
    const sizesRef = React.useRef(new Map<string, { cols: number; rows: number }>())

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
        const socket = getPageSocket()
        socketRef.current = socket
        let isMounted = true
        let lostTimer: number | undefined

        // review F3: while socket.io retries, "Connecting" for 15 s, then "Connection lost"
        const waitThenLost = () => {
            if (lostTimer !== undefined) return
            lostTimer = window.setTimeout(() => {
                lostTimer = undefined
                if (isMounted && !socket.connected) setSocketState('lost')
            }, LOST_AFTER_MS)
        }
        const stopLostTimer = () => {
            if (lostTimer !== undefined) window.clearTimeout(lostTimer)
            lostTimer = undefined
        }
        waitThenLost()

        const emitSize = (shellId: string, size: { cols: number; rows: number }) => {
            socket.emit('TERMINAL_RESIZE', { sessionId, shellId, ...size })
        }

        // the page joined the terminal just before (its listener of `connect` is the first)
        const onConnect = () => {
            if (!isMounted) return
            stopLostTimer()
            // "connected" is only the socket: the bar waits for TERMINAL_STATUS (B2)
            setSocketState('connected')
            for (const [shellId, size] of sizesRef.current) emitSize(shellId, size)
            for (const item of pendingRef.current) {
                socket.emit('TERMINAL_INPUT', { sessionId, ...item })
            }
            pendingRef.current = []
            pendingBytesRef.current = 0
        }

        const onStatus = (payload: any) => {
            if (!isMounted) return
            if (payload?.sessionId && payload.sessionId !== sessionId) return
            const next = payload?.status
            if (TERMINAL_STATUSES.includes(next)) setShellStatus(next)
        }

        const onShells = (payload: any) => {
            if (!isMounted) return
            if (payload?.sessionId && payload.sessionId !== sessionId) return
            setShellId(readFirstShellId(payload) ?? DEFAULT_SHELL_ID)
        }

        const onData = (payload: unknown) => {
            if (!isMounted) return
            const item = readTerminalData(payload, sessionId)
            if (item) deliver(item.shellId, item.data, item.replay)
        }

        // the socket of the page connects again by itself, also when the server closed it
        const onDisconnect = () => {
            if (!isMounted) return
            setSocketState('connecting')
            waitThenLost()
        }

        const onConnectError = () => {
            if (!isMounted) return
            // still retrying: "Connecting" until 15 s have gone, then "lost"
            if (!socket.active) {
                stopLostTimer()
                setSocketState('lost')
                return
            }
            waitThenLost()
        }

        socket.on('connect', onConnect)
        socket.on('TERMINAL_STATUS', onStatus)
        socket.on('TERMINAL_SHELLS', onShells)
        socket.on('TERMINAL_DATA', onData)
        socket.on('disconnect', onDisconnect)
        socket.on('connect_error', onConnectError)
        // the join goes out now on a socket that is up, and after each connect
        const leaveTerminal = joinTerminalRoom(sessionId)
        if (socket.connected) onConnect()

        return () => {
            isMounted = false
            stopLostTimer()
            socket.off('connect', onConnect)
            socket.off('TERMINAL_STATUS', onStatus)
            socket.off('TERMINAL_SHELLS', onShells)
            socket.off('TERMINAL_DATA', onData)
            socket.off('disconnect', onDisconnect)
            socket.off('connect_error', onConnectError)
            leaveTerminal()
            socketRef.current = null
        }
    }, [sessionId, attempt, deliver])

    // a new session starts with its own shell
    React.useEffect(() => {
        setShellId(DEFAULT_SHELL_ID)
        backlogRef.current.clear()
        sizesRef.current.clear()
        pendingRef.current = []
        pendingBytesRef.current = 0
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

    return { socketState, shellStatus, shellId, send, resize, register }
}
