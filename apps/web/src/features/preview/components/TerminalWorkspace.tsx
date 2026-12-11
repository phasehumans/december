import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { RotateCw } from 'lucide-react'
import React, { useEffect, useRef, useState, useCallback } from 'react'
// @ts-expect-error -- CSS file import lacks TypeScript declarations
import '@xterm/xterm/css/xterm.css'

import { AgentCommands, useAgentCommands } from './AgentCommands'
import { WorkspaceEmptyState } from './WorkspaceEmptyState'
import { WorkspaceSubBar, type SubBarStatus } from './WorkspaceSubBar'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { GeneratedProjectFile } from '@/features/preview/types'

import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { API_BASE_URL } from '@/shared/api/client'
import { pageZoom } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

export interface TerminalWorkspaceProps {
    previewSessionId?: string | null
    generatedFiles?: Record<string, GeneratedProjectFile>
    /** the session's computer from the saved session, until the shell says more */
    machineStatus?: MachineStatus
    onResume?: () => void
    isResuming?: boolean
}

/** the socket to the shell: on the way, up, or lost */
export type TerminalSocketState = 'connecting' | 'connected' | 'lost'

/** what the bar says: the shell's own state, or the socket's when that is the news */
export type TerminalShownStatus = MachineStatus | 'connecting' | 'lost'

const TERMINAL_STATUSES: readonly MachineStatus[] = ['none', 'starting', 'paused', 'ready']

/** the bar of the Shell view: the socket first (lost), then the shell (TERMINAL_STATUS) */
export const shownTerminalStatus = (
    socket: TerminalSocketState,
    shell: MachineStatus | null,
    machine: MachineStatus
): TerminalShownStatus => {
    if (socket === 'lost') return 'lost'
    if (shell) return shell
    if (socket === 'connecting') return machine === 'ready' ? 'connecting' : machine
    return machine
}

const BAR: Record<TerminalShownStatus, { status: SubBarStatus; label: string }> = {
    none: { status: 'off', label: 'Off' },
    starting: { status: 'waiting', label: 'Starting' },
    paused: { status: 'off', label: 'Paused' },
    ready: { status: 'live', label: 'Ready' },
    connecting: { status: 'waiting', label: 'Connecting' },
    lost: { status: 'error', label: 'Connection lost' },
}

const segClass = (active: boolean) =>
    cn(
        'px-2 py-0.5 rounded font-medium transition-colors cursor-pointer outline-none',
        active ? 'bg-[#2A2928] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

export const TerminalWorkspace: React.FC<TerminalWorkspaceProps> = ({
    previewSessionId,
    machineStatus = 'ready' as MachineStatus,
    onResume,
    isResuming = false,
}) => {
    const terminalRef = useRef<HTMLDivElement>(null)
    const xtermRef = useRef<Terminal | null>(null)
    const fitAddonRef = useRef<FitAddon | null>(null)
    const socketRef = useRef<any>(null)
    const [socketState, setSocketState] = useState<TerminalSocketState>('connecting')
    const [shellStatus, setShellStatus] = useState<MachineStatus | null>(null)
    const [connectAttempt, setConnectAttempt] = useState(0)
    // the view the user picked; until then it follows the shell (TM1-B)
    const [pickedView, setPickedView] = useState<'agent' | 'shell' | null>(null)
    const commands = useAgentCommands()

    // the saved session changed (a resume, a pause): its state wins until the shell speaks
    useEffect(() => {
        setShellStatus(null)
    }, [machineStatus])

    const handleClear = useCallback(() => {
        if (xtermRef.current) {
            xtermRef.current.clear()
        }
    }, [])

    const handleReconnect = useCallback(() => {
        setConnectAttempt((prev) => prev + 1)
    }, [])

    useEffect(() => {
        if (!previewSessionId) return

        setSocketState('connecting')
        setShellStatus(null)

        if (!terminalRef.current) return

        // the tab's background: the panel tone, or the chat's on a phone (--ws-bg)
        const background =
            getComputedStyle(terminalRef.current).getPropertyValue('--ws-bg').trim() || '#191919'
        const xterm = new Terminal({
            theme: {
                background,
                foreground: '#E4E4E7',
                cursor: '#E4E4E7',
                cursorAccent: background,
                selectionBackground: 'rgba(255, 255, 255, 0.18)',
                black: '#18181B',
                red: '#EF4444',
                green: '#22C55E',
                yellow: '#EAB308',
                blue: '#3B82F6',
                magenta: '#A855F7',
                cyan: '#06B6D4',
                white: '#E4E4E7',
                brightBlack: '#71717A',
                brightRed: '#F87171',
                brightGreen: '#4ADE80',
                brightYellow: '#FDE047',
                brightBlue: '#60A5FA',
                brightMagenta: '#C084FC',
                brightCyan: '#38BDF8',
                brightWhite: '#FFFFFF',
            },
            fontFamily:
                '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            // the host undoes the page zoom (see below), so the font carries it instead
            fontSize: Math.round(13 * pageZoom()),
            lineHeight: 1.4,
            cursorBlink: true,
            cursorStyle: 'bar',
            cursorWidth: 2,
            cursorInactiveStyle: 'outline',
            convertEol: true,
            allowProposedApi: true,
        })

        const fitAddon = new FitAddon()
        xterm.loadAddon(fitAddon)
        xterm.open(terminalRef.current)
        try {
            fitAddon.fit()
        } catch {
            // Intentionally swallowed: initial fit fallback before layout measurement
        }

        xtermRef.current = xterm
        fitAddonRef.current = fitAddon

        let socket: any = null
        let isMounted = true
        // keys typed before the socket is up; capped so a dead link cannot grow it forever
        const pendingInputQueue: string[] = []
        let pendingBytes = 0
        const MAX_PENDING_BYTES = 16 * 1024

        import('socket.io-client')
            .then(({ io }) => {
                if (!isMounted) return
                const baseUrl = API_BASE_URL.replace('/api/v1', '')
                socket = io(baseUrl, {
                    path: '/socket.io/',
                    withCredentials: true,
                    reconnection: true,
                    reconnectionAttempts: 5,
                    reconnectionDelay: 1500,
                })
                socketRef.current = socket

                socket.on('connect', () => {
                    if (!isMounted) return
                    // "connected" is only the socket: the bar waits for TERMINAL_STATUS (B2)
                    setSocketState('connected')
                    socket.emit('join_session_terminal', { sessionId: previewSessionId })
                    try {
                        fitAddon.fit()
                        socket.emit('TERMINAL_RESIZE', {
                            sessionId: previewSessionId,
                            cols: xterm.cols,
                            rows: xterm.rows,
                        })
                    } catch {
                        // Intentionally swallowed: initial resize sync fallback
                    }

                    if (pendingInputQueue.length > 0) {
                        for (const item of pendingInputQueue) {
                            socket.emit('TERMINAL_INPUT', {
                                sessionId: previewSessionId,
                                data: item,
                            })
                        }
                        pendingInputQueue.length = 0
                        pendingBytes = 0
                    }
                })

                socket.on('TERMINAL_STATUS', (payload: any) => {
                    if (!isMounted) return
                    if (payload?.sessionId && payload.sessionId !== previewSessionId) return
                    const next = payload?.status
                    if (TERMINAL_STATUSES.includes(next)) setShellStatus(next)
                })

                socket.on('TERMINAL_DATA', (data: string) => {
                    if (!isMounted) return
                    xterm.write(data)
                })

                socket.on('disconnect', () => {
                    if (!isMounted) return
                    setSocketState('lost')
                })

                socket.on('connect_error', () => {
                    if (!isMounted) return
                    setSocketState('lost')
                })
            })
            .catch(() => {
                if (isMounted) {
                    setSocketState('lost')
                }
            })

        const onDataDisposable = xterm.onData((data) => {
            if (socket && socket.connected) {
                socket.emit('TERMINAL_INPUT', { sessionId: previewSessionId, data })
            } else if (pendingBytes + data.length <= MAX_PENDING_BYTES) {
                pendingInputQueue.push(data)
                pendingBytes += data.length
            }
        })

        const resizeObserver = new ResizeObserver(() => {
            if (fitAddonRef.current && xtermRef.current) {
                try {
                    fitAddonRef.current.fit()
                    if (socket && socket.connected) {
                        socket.emit('TERMINAL_RESIZE', {
                            sessionId: previewSessionId,
                            cols: xtermRef.current.cols,
                            rows: xtermRef.current.rows,
                        })
                    }
                } catch {
                    // Intentionally swallowed: resize observer fallback
                }
            }
        })
        resizeObserver.observe(terminalRef.current)

        return () => {
            isMounted = false
            onDataDisposable.dispose()
            resizeObserver.disconnect()
            xterm.dispose()
            if (socket) {
                socket.emit('leave_session_terminal', { sessionId: previewSessionId })
                socket.disconnect()
            }
            xtermRef.current = null
            fitAddonRef.current = null
            socketRef.current = null
        }
    }, [previewSessionId, connectAttempt])

    // B6: no session, no computer
    const shown: TerminalShownStatus = previewSessionId
        ? shownTerminalStatus(socketState, shellStatus, machineStatus)
        : 'none'
    const bar = BAR[shown]
    const hasShell = Boolean(previewSessionId)
    const coverShell = shown === 'none' || shown === 'starting' || shown === 'paused'
    // TM1-B: with no shell to type in, the Terminal opens on the agent's commands
    const view = pickedView ?? (coverShell ? 'agent' : 'shell')

    const switcher = (
        <div
            data-testid="terminal-view-switch"
            className="flex items-center bg-[#1E1E1E] p-0.5 rounded text-[11px]"
        >
            <button
                type="button"
                aria-pressed={view === 'agent'}
                onClick={() => setPickedView('agent')}
                className={segClass(view === 'agent')}
            >
                Agent
            </button>
            <button
                type="button"
                aria-pressed={view === 'shell'}
                onClick={() => setPickedView('shell')}
                className={segClass(view === 'shell')}
            >
                Shell
            </button>
        </div>
    )

    return (
        <div
            data-testid="terminal-workspace"
            data-status={shown}
            className="flex-1 min-h-0 flex flex-col bg-[var(--ws-bg,#191919)] text-[#E4E4E7] font-sans w-full h-full select-none overflow-hidden"
        >
            {view === 'agent' ? (
                <WorkspaceSubBar status={null} label="" leading={switcher} className="z-10">
                    <span className="flex-1" />
                    {commands.length > 0 && (
                        <span className="text-[12px] text-[#8E8D8C] whitespace-nowrap">
                            {commands.length} {commands.length === 1 ? 'command' : 'commands'}
                        </span>
                    )}
                </WorkspaceSubBar>
            ) : (
                // SB1-C: a paused, starting or missing computer is said once, by the screen
                // below; the bar keeps only the switch, so Agent stays one press away
                <WorkspaceSubBar
                    status={coverShell ? null : bar.status}
                    label={coverShell ? '' : bar.label}
                    leading={switcher}
                    className="z-10"
                >
                    <span className="flex-1" />
                    <div className="flex items-center gap-1">
                        {shown === 'lost' && (
                            <button
                                type="button"
                                onClick={handleReconnect}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[12px] text-[#8E8D8C] hover:bg-white/5 hover:text-white transition-colors cursor-pointer outline-none"
                                title="Reconnect to the terminal"
                            >
                                <RotateCw className="w-3 h-3" />
                                <span>Reconnect</span>
                            </button>
                        )}
                        {hasShell && !coverShell && (
                            <button
                                type="button"
                                onClick={handleClear}
                                className="px-1.5 py-0.5 rounded text-[12px] text-[#8E8D8C] hover:text-white hover:bg-white/5 transition-colors cursor-pointer outline-none"
                                title="Clear the terminal screen"
                            >
                                Clear
                            </button>
                        )}
                    </div>
                </WorkspaceSubBar>
            )}

            {view === 'agent' && <AgentCommands commands={commands} />}

            {/* the shell stays mounted under the other views, so its text is kept */}
            <div
                className={cn(
                    'flex-1 min-h-0 relative bg-[var(--ws-bg,#191919)] overflow-hidden',
                    view === 'agent' && 'hidden'
                )}
            >
                {hasShell && (
                    <div
                        className={cn(
                            // xterm maps the mouse with its own cell sizes, which a zoomed page
                            // throws off: the host is drawn at zoom 1 on wide screens too
                            'absolute inset-0 px-3 py-2 overflow-hidden transition-opacity [zoom:calc(1/var(--zoom))]',
                            shown === 'lost' && 'opacity-45',
                            coverShell && 'invisible'
                        )}
                        ref={terminalRef}
                    />
                )}

                {shown === 'none' && (
                    <div className="absolute inset-0 flex">
                        {/* no sandbox: the terminal drawing and one title (review D2-A) */}
                        <WorkspaceEmptyState art="terminal" title="No sandbox running" />
                    </div>
                )}
                {shown === 'starting' && (
                    <div className="absolute inset-0 flex">
                        <WorkspaceEmptyState art="starting" title="Starting the computer…" />
                    </div>
                )}
                {shown === 'paused' && (
                    <div className="absolute inset-0 flex">
                        <WorkspaceEmptyState art="terminalPaused" title="The computer is paused">
                            {onResume && (
                                <button
                                    type="button"
                                    onClick={onResume}
                                    disabled={isResuming}
                                    className={cn(
                                        listActionButtonClass,
                                        'disabled:opacity-60 disabled:cursor-default'
                                    )}
                                >
                                    {isResuming ? 'Resuming…' : 'Resume'}
                                </button>
                            )}
                        </WorkspaceEmptyState>
                    </div>
                )}
            </div>
        </div>
    )
}
