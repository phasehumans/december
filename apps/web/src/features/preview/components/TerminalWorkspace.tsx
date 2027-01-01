import { RotateCw } from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'

import { AgentCommands, useAgentCommands } from './AgentCommands'
import { StartComputerButton } from './StartComputerButton'
import { ShellPane } from './terminal/ShellPane'
import { WorkspaceCoverState, WorkspaceEmptyState, underSubBarClass } from './WorkspaceEmptyState'
import { WorkspaceSubBar, type SubBarStatus } from './WorkspaceSubBar'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { TerminalSocketState } from '@/features/preview/hooks/useTerminalSocket'
import type { GeneratedProjectFile } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { useTerminalSocket } from '@/features/preview/hooks/useTerminalSocket'
import { requestComputerPort } from '@/features/preview/lib/computerPortRequest'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

export type { TerminalSocketState } from '@/features/preview/hooks/useTerminalSocket'

export interface TerminalWorkspaceProps {
    previewSessionId?: string | null
    generatedFiles?: Record<string, GeneratedProjectFile>
    /** the session's computer from the saved session, until the shell says more */
    machineStatus?: MachineStatus
    onResume?: () => void
    isResuming?: boolean
    /** the Terminal tab shows: the shell takes the keys only then */
    isVisible?: boolean
    /** TM4: puts the text picked in the shell in the session's prompt box */
    onAddToChat?: (text: string) => void
}

/** what the bar says: the shell's own state, or the socket's when that is the news */
export type TerminalShownStatus = MachineStatus | 'connecting' | 'lost'

/** the bar of the You view: the socket first (lost), then the shell (TERMINAL_STATUS) */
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

/** T1-A: what the agent runs, or the user's own shell */
type TerminalView = 'agent' | 'you'

const segClass = (active: boolean) =>
    cn(
        // SW1-B: 22 px high, so the Terminal's bar matches the Computer's
        'h-[22px] px-3 rounded-[6px] font-medium transition-colors cursor-pointer outline-none whitespace-nowrap',
        active ? 'bg-[#333231] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

const textButtonClass =
    'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[12px] text-[#8E8D8C] hover:bg-white/5 active:bg-white/5 hover:text-white transition-colors cursor-pointer outline-none whitespace-nowrap'

/** TM4: a localhost link opens its port in the Computer tab */
const openPortInComputer = (port: number) => {
    requestComputerPort(port)
    requestWorkspaceTab('desktop')
}

export const TerminalWorkspace: React.FC<TerminalWorkspaceProps> = ({
    previewSessionId,
    machineStatus = 'ready' as MachineStatus,
    onResume,
    isResuming = false,
    isVisible = true,
    onAddToChat,
}) => {
    const isPhone = useIsPhone()
    const [connectAttempt, setConnectAttempt] = useState(0)
    const socket = useTerminalSocket(previewSessionId, connectAttempt, machineStatus)
    // T1-A: it opens on what the agent does
    const [view, setView] = useState<TerminalView>('agent')
    const commands = useAgentCommands()
    const isGenerating = useAppStore((state) => state.isGenerating)
    // review K5-B: the agent's last command still runs (a run that ended leaves no dot)
    const isAgentBusy = isGenerating && commands[commands.length - 1]?.status === 'running'

    const shown: TerminalShownStatus = previewSessionId
        ? shownTerminalStatus(socket.socketState, socket.shellStatus, machineStatus)
        : 'none'
    const hasShell = Boolean(previewSessionId)
    const coverShell = shown === 'none' || shown === 'starting' || shown === 'paused'

    // a new session starts on the agent too
    useEffect(() => {
        setView('agent')
    }, [previewSessionId])

    const handleReconnect = useCallback(() => setConnectAttempt((prev) => prev + 1), [])

    const switcher = (
        <div
            data-testid="terminal-view-switch"
            className="flex h-7 items-center bg-[#1E1E1E] p-[3px] rounded-[8px] text-[13px] shrink-0 shadow-[inset_0_0_0_1px_#2B2A2D]"
        >
            <button
                type="button"
                aria-pressed={view === 'agent'}
                onClick={() => setView('agent')}
                className={cn(segClass(view === 'agent'), 'inline-flex items-center gap-1.5')}
            >
                Agent
                {isAgentBusy && view !== 'agent' && (
                    <span
                        data-testid="agent-busy-dot"
                        aria-label="Running a command"
                        className="w-[5px] h-[5px] rounded-full bg-ok"
                    />
                )}
            </button>
            <button
                type="button"
                aria-pressed={view === 'you'}
                onClick={() => setView('you')}
                className={segClass(view === 'you')}
            >
                You
            </button>
        </div>
    )

    // SB1-C: a paused, starting or missing computer is said once, by the screen below; a
    // ready shell says nothing, only a link on the way or lost has a word
    const showsWord = view === 'you' && !coverShell && (shown === 'connecting' || shown === 'lost')
    const bar = BAR[shown]

    return (
        <div
            data-testid="terminal-workspace"
            data-status={shown}
            className="flex-1 min-h-0 flex flex-col bg-[var(--ws-bg,#191919)] text-[#E4E4E7] font-sans w-full h-full select-none overflow-hidden"
        >
            <WorkspaceSubBar
                status={showsWord ? bar.status : null}
                label={showsWord ? bar.label : ''}
                leading={switcher}
                className="z-10"
            >
                <span className="flex-1" />
                {view === 'you' && shown === 'lost' && (
                    <button
                        type="button"
                        onClick={handleReconnect}
                        className={textButtonClass}
                        title="Reconnect to the terminal"
                    >
                        <RotateCw className="w-3 h-3" />
                        <span>Reconnect</span>
                    </button>
                )}
            </WorkspaceSubBar>

            {view === 'agent' && <AgentCommands commands={commands} />}

            {/* the shell stays mounted under the Agent view, so its text is kept */}
            <div
                className={cn(
                    'flex-1 min-h-0 relative bg-[var(--ws-bg,#191919)] overflow-hidden',
                    view === 'agent' && 'hidden'
                )}
            >
                {hasShell && (
                    <ShellPane
                        key={`${previewSessionId}:${socket.shellId}`}
                        shellId={socket.shellId}
                        socket={socket}
                        isActive={isVisible && view === 'you'}
                        isCovered={coverShell}
                        isLost={shown === 'lost'}
                        isPhone={isPhone}
                        onAddToChat={onAddToChat}
                        onOpenPort={openPortInComputer}
                    />
                )}

                {view === 'you' && shown === 'none' && (
                    <div className="absolute inset-0 flex">
                        {/* no sandbox: the terminal drawing and one title (review D2-A) */}
                        <WorkspaceEmptyState
                            art="terminal"
                            title="No computer yet"
                            className={underSubBarClass}
                        >
                            <StartComputerButton sessionId={previewSessionId} />
                        </WorkspaceEmptyState>
                    </div>
                )}
                {view === 'you' && shown === 'starting' && (
                    <div className="absolute inset-0 flex">
                        {/* it ends by itself: a spinner, no drawing (review W2-A) */}
                        <WorkspaceCoverState
                            title="Starting the computer…"
                            isBusy
                            className={underSubBarClass}
                        />
                    </div>
                )}
                {view === 'you' && shown === 'paused' && (
                    <div className="absolute inset-0 flex">
                        <WorkspaceCoverState
                            art="paused"
                            title="The computer is paused"
                            className={underSubBarClass}
                        >
                            {onResume && (
                                <button
                                    type="button"
                                    onClick={onResume}
                                    disabled={isResuming}
                                    className={cn(
                                        listActionButtonClass,
                                        'disabled:opacity-50 disabled:cursor-default'
                                    )}
                                >
                                    {isResuming ? 'Resuming…' : 'Resume'}
                                </button>
                            )}
                        </WorkspaceCoverState>
                    </div>
                )}
            </div>
        </div>
    )
}
