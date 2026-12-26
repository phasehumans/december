import { Check, ChevronDown, Plus, RotateCw, TerminalSquare } from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'

import { AgentCommands, useAgentCommands } from './AgentCommands'
import { StartComputerButton } from './StartComputerButton'
import { ProcessLogPane } from './terminal/ProcessLogPane'
import { ShellMenu } from './terminal/ShellMenu'
import { ShellPane, type ShellPaneHandle } from './terminal/ShellPane'
import { WorkspaceCoverState, WorkspaceEmptyState, underSubBarClass } from './WorkspaceEmptyState'
import { WorkspaceSubBar, type SubBarStatus } from './WorkspaceSubBar'

import type { MachineStatus } from '@/features/preview/api/workspace'
import type { TerminalSocketState } from '@/features/preview/hooks/useTerminalSocket'
import type { ProcessChip } from '@/features/preview/lib/terminalHelpers'
import type { GeneratedProjectFile } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { useProcessChips } from '@/features/preview/hooks/useProcessChips'
import { MAX_SHELLS, useTerminalSocket } from '@/features/preview/hooks/useTerminalSocket'
import { requestComputerPort } from '@/features/preview/lib/computerPortRequest'
import { runningInShell } from '@/features/preview/lib/terminalHelpers'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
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
    /** the Terminal tab shows: the process chips are read only then */
    isVisible?: boolean
    /** TM4: puts the text picked in a shell or a log in the session's prompt box */
    onAddToChat?: (text: string) => void
}

/** what the bar says: the shell's own state, or the socket's when that is the news */
export type TerminalShownStatus = MachineStatus | 'connecting' | 'lost'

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

/** the Agent view, one of the shells, or the log of a background process (TM3-B) */
type TerminalView =
    | { kind: 'agent' }
    | { kind: 'shell'; id: string }
    | { kind: 'process'; chip: ProcessChip }

const segClass = (active: boolean) =>
    cn(
        // SW1-B: 22 px high, so the Terminal's bar matches the Computer's
        'h-[22px] px-3 rounded-[6px] font-medium transition-colors cursor-pointer outline-none whitespace-nowrap',
        active ? 'bg-[#333231] text-white' : 'text-[#8E8D8C] hover:text-white'
    )

const chipClass = (active: boolean) =>
    cn(
        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] whitespace-nowrap transition-colors cursor-pointer outline-none',
        active ? 'bg-[#2A2928] text-white' : 'text-[#6E6D6C] hover:text-[#B4B4B4]'
    )

const textButtonClass =
    'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[12px] text-[#8E8D8C] hover:bg-white/5 active:bg-white/5 hover:text-white transition-colors cursor-pointer outline-none whitespace-nowrap'

// review F6: a + that brought no shell in this long is forgotten
const NEW_SHELL_WAIT_MS = 10_000

/** TM4 + TM3-B: a port opens in the Computer tab */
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
    const { shells, shellAction } = socket
    // the view the user picked; until then it follows the shell (TM1-B)
    const [pickedView, setPickedView] = useState<TerminalView | null>(null)
    const [activeShellId, setActiveShellId] = useState(shells[0]?.id ?? 's1')
    const [renamingId, setRenamingId] = useState<string | null>(null)
    const [renameText, setRenameText] = useState('')
    const paneRefs = useRef(new Map<string, ShellPaneHandle>())
    // + was pressed (when): the next new shell in the list is shown, for 10 s (review F6)
    const wantsNewShellRef = useRef<number | null>(null)
    // review V4-B: the phone's sheet of shells
    const [isShellSheetOpen, setIsShellSheetOpen] = useState(false)
    const knownShellIdsRef = useRef<string[]>(shells.map((shell) => shell.id))
    const commands = useAgentCommands()
    const isGenerating = useAppStore((state) => state.isGenerating)
    // review K5-B: the agent's last command still runs (a run that ended leaves no dot)
    const isAgentBusy = isGenerating && commands[commands.length - 1]?.status === 'running'

    const shown: TerminalShownStatus = previewSessionId
        ? shownTerminalStatus(socket.socketState, socket.shellStatus, machineStatus)
        : 'none'
    const hasShell = Boolean(previewSessionId)
    const coverShell = shown === 'none' || shown === 'starting' || shown === 'paused'
    const { chips, tasks, stop, stoppingPid } = useProcessChips(
        previewSessionId,
        isVisible && shown === 'ready'
    )

    // a new session: its own views
    useEffect(() => {
        setPickedView(null)
        setActiveShellId('s1')
        setRenamingId(null)
        setIsShellSheetOpen(false)
        wantsNewShellRef.current = null
    }, [previewSessionId])

    // + was pressed: show the shell that came
    useEffect(() => {
        const ids = shells.map((shell) => shell.id)
        const added = ids.find((id) => !knownShellIdsRef.current.includes(id))
        knownShellIdsRef.current = ids
        const askedAt = wantsNewShellRef.current
        if (added && askedAt !== null && Date.now() - askedAt <= NEW_SHELL_WAIT_MS) {
            wantsNewShellRef.current = null
            setActiveShellId(added)
            setPickedView({ kind: 'shell', id: added })
        }
    }, [shells])

    const activeShell = shells.find((shell) => shell.id === activeShellId) ?? shells[0]
    // TM1-B: with no shell to type in, the Terminal opens on the agent's commands
    const wanted: TerminalView =
        pickedView ?? (coverShell ? { kind: 'agent' } : { kind: 'shell', id: activeShell.id })
    // a closed shell gives way to the shell shown before
    const view: TerminalView =
        wanted.kind === 'shell' && !shells.some((shell) => shell.id === wanted.id)
            ? { kind: 'shell', id: activeShell.id }
            : wanted
    const shownShellId = view.kind === 'shell' ? view.id : null
    const shownShell = shells.find((shell) => shell.id === shownShellId) ?? null
    const openChip = view.kind === 'process' ? view.chip : null
    const isChipRunning = openChip ? chips.some((chip) => chip.pid === openChip.pid) : false

    const handleReconnect = useCallback(() => setConnectAttempt((prev) => prev + 1), [])

    const showShell = (id: string) => {
        setActiveShellId(id)
        setPickedView({ kind: 'shell', id })
    }

    const addShell = () => {
        if (shells.length >= MAX_SHELLS) return
        wantsNewShellRef.current = Date.now()
        shellAction('create')
    }

    const startRename = (id: string, name: string) => {
        setRenamingId(id)
        setRenameText(name)
    }

    const finishRename = (save: boolean) => {
        const id = renamingId
        setRenamingId(null)
        const name = renameText.trim()
        if (save && id && name) shellAction('rename', id, name)
    }

    const clearShell = (id: string) => {
        paneRefs.current.get(id)?.clear()
        shellAction('clear', id)
    }

    const closeShell = (id: string) => {
        if (shells.length <= 1) return
        const next = shells.find((shell) => shell.id !== id)
        if (next) showShell(next.id)
        shellAction('close', id)
    }

    const canAddShell = hasShell && !coverShell && shells.length < MAX_SHELLS
    // review V4-B: on a phone, Agent and one pill for the shells, which opens a sheet
    const pillShell = shownShell ?? activeShell
    // review R1: Rename on a phone shows the name field in the place of the pill. 16px, so
    // Safari does not zoom
    const phoneShells =
        renamingId === pillShell.id ? (
            <input
                autoFocus
                aria-label="Shell name"
                value={renameText}
                maxLength={32}
                onChange={(event) => setRenameText(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') finishRename(true)
                    else if (event.key === 'Escape') finishRename(false)
                }}
                onBlur={() => finishRename(true)}
                enterKeyHint="done"
                className="h-[22px] w-[112px] px-2 rounded-[6px] bg-[#2A2928] text-white text-[16px] font-medium outline-none shadow-[0_0_0_1px_#5A5A5E]"
            />
        ) : (
            <button
                type="button"
                aria-pressed={view.kind === 'shell'}
                aria-haspopup="dialog"
                aria-label={`${pillShell.name}, all shells`}
                data-testid="terminal-shell-pill"
                onClick={() => setIsShellSheetOpen(true)}
                className={cn(segClass(view.kind === 'shell'), 'inline-flex items-center gap-1')}
            >
                {pillShell.name}
                <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
        )

    const switcher = (
        <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar">
            <div
                data-testid="terminal-view-switch"
                className="flex h-7 items-center bg-[#1E1E1E] p-[3px] rounded-[8px] text-[13px] shrink-0 shadow-[inset_0_0_0_1px_#2B2A2D]"
            >
                <button
                    type="button"
                    aria-pressed={view.kind === 'agent'}
                    onClick={() => setPickedView({ kind: 'agent' })}
                    className={cn(
                        segClass(view.kind === 'agent'),
                        'inline-flex items-center gap-1.5'
                    )}
                >
                    Agent
                    {isAgentBusy && view.kind !== 'agent' && (
                        <span
                            data-testid="agent-busy-dot"
                            aria-label="Running a command"
                            className="w-[5px] h-[5px] rounded-full bg-[#4ADE80]"
                        />
                    )}
                </button>
                {isPhone
                    ? phoneShells
                    : shells.map((shell) =>
                          renamingId === shell.id ? (
                              <input
                                  key={shell.id}
                                  autoFocus
                                  aria-label="Shell name"
                                  value={renameText}
                                  maxLength={32}
                                  onChange={(event) => setRenameText(event.target.value)}
                                  onKeyDown={(event) => {
                                      if (event.key === 'Enter') finishRename(true)
                                      else if (event.key === 'Escape') finishRename(false)
                                  }}
                                  onBlur={() => finishRename(true)}
                                  className="w-[96px] px-2 py-0.5 rounded bg-[#2A2928] text-white text-[11px] font-medium outline-none"
                              />
                          ) : (
                              <button
                                  key={shell.id}
                                  type="button"
                                  aria-pressed={shownShellId === shell.id}
                                  onClick={() => showShell(shell.id)}
                                  onDoubleClick={() => startRename(shell.id, shell.name)}
                                  className={segClass(shownShellId === shell.id)}
                              >
                                  {shell.name}
                              </button>
                          )
                      )}
                {!isPhone && canAddShell && (
                    <button
                        type="button"
                        aria-label="New shell"
                        onClick={addShell}
                        className={cn(segClass(false), 'px-1.5')}
                    >
                        <Plus className="w-3 h-3" />
                    </button>
                )}
            </div>
            {chips.map((chip) => (
                <button
                    key={chip.pid}
                    type="button"
                    data-testid="process-chip"
                    aria-pressed={openChip?.pid === chip.pid}
                    onClick={() => setPickedView({ kind: 'process', chip })}
                    title={chip.command}
                    className={chipClass(openChip?.pid === chip.pid)}
                >
                    {/* review U1-B: the chips are the processes that run now */}
                    <span className="w-[5px] h-[5px] rounded-full bg-[#4ADE80] shrink-0" />
                    {chip.label}
                </button>
            ))}
        </div>
    )

    // SB1-C: a paused, starting or missing computer is said once, by the screen below; a
    // ready shell says nothing, only a link on the way or lost has a word
    const showsWord =
        view.kind === 'shell' && !coverShell && (shown === 'connecting' || shown === 'lost')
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
                <div className="flex items-center gap-1 shrink-0">
                    {openChip && (
                        <>
                            {!isChipRunning && (
                                <span className="text-[12px] text-[#6E6D6C] px-1">Ended</span>
                            )}
                            {openChip.ports[0] !== undefined && (
                                <button
                                    type="button"
                                    onClick={() => openPortInComputer(openChip.ports[0] as number)}
                                    className={textButtonClass}
                                >
                                    Open in Computer
                                </button>
                            )}
                            {isChipRunning && (
                                <button
                                    type="button"
                                    onClick={() => void stop(openChip.pid)}
                                    disabled={stoppingPid === openChip.pid}
                                    className={cn(
                                        textButtonClass,
                                        'disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-[#8E8D8C]'
                                    )}
                                >
                                    {stoppingPid === openChip.pid ? 'Stopping…' : 'Stop'}
                                </button>
                            )}
                        </>
                    )}
                    {view.kind === 'shell' && shown === 'lost' && (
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
                    {shownShell && hasShell && !coverShell && (
                        <ShellMenu
                            name={shownShell.name}
                            isPhone={isPhone}
                            canClose={shells.length > 1}
                            running={runningInShell(shownShell.pid, tasks)}
                            onRename={() => startRename(shownShell.id, shownShell.name)}
                            onClear={() => clearShell(shownShell.id)}
                            onClose={() => closeShell(shownShell.id)}
                        />
                    )}
                </div>
            </WorkspaceSubBar>

            {isPhone && (
                <BottomSheet
                    isOpen={isShellSheetOpen}
                    onClose={() => setIsShellSheetOpen(false)}
                    ariaLabel="Shells"
                >
                    <ShellSheetRows
                        shells={shells}
                        shownShellId={shownShellId}
                        canAdd={canAddShell}
                        onShow={showShell}
                        onAdd={addShell}
                    />
                </BottomSheet>
            )}

            {view.kind === 'agent' && <AgentCommands commands={commands} />}

            {/* the shells stay mounted under the other views, so their text is kept */}
            <div
                className={cn(
                    'flex-1 min-h-0 relative bg-[var(--ws-bg,#191919)] overflow-hidden',
                    view.kind === 'agent' && 'hidden'
                )}
            >
                {hasShell &&
                    shells.map((shell) => (
                        <ShellPane
                            key={`${previewSessionId}:${shell.id}`}
                            ref={(handle) => {
                                if (handle) paneRefs.current.set(shell.id, handle)
                                else paneRefs.current.delete(shell.id)
                            }}
                            shellId={shell.id}
                            socket={socket}
                            isActive={isVisible && shownShellId === shell.id}
                            isCovered={coverShell}
                            isLost={shown === 'lost'}
                            isPhone={isPhone}
                            onAddToChat={onAddToChat}
                            onOpenPort={openPortInComputer}
                        />
                    ))}

                {hasShell && openChip && previewSessionId && (
                    <ProcessLogPane
                        key={`${previewSessionId}:${openChip.pid}`}
                        sessionId={previewSessionId}
                        pid={openChip.pid}
                        isActive={isVisible && !coverShell}
                        isPhone={isPhone}
                        onAddToChat={onAddToChat}
                        onOpenPort={openPortInComputer}
                    />
                )}

                {view.kind !== 'agent' && shown === 'none' && (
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
                {view.kind !== 'agent' && shown === 'starting' && (
                    <div className="absolute inset-0 flex">
                        {/* it ends by itself: a spinner, no drawing (review W2-A) */}
                        <WorkspaceCoverState
                            title="Starting the computer…"
                            isBusy
                            className={underSubBarClass}
                        />
                    </div>
                )}
                {view.kind !== 'agent' && shown === 'paused' && (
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

/** review V4-B: the phone's sheet of shells: each shell (the shown one ticked), then + New shell */
const ShellSheetRows: React.FC<{
    shells: Array<{ id: string; name: string }>
    shownShellId: string | null
    canAdd: boolean
    onShow: (id: string) => void
    onAdd: () => void
}> = ({ shells, shownShellId, canAdd, onShow, onAdd }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {shells.map((shell) => (
                <SheetRow
                    key={shell.id}
                    icon={<TerminalSquare className="w-4 h-4" />}
                    label={shell.name}
                    active={shell.id === shownShellId}
                    trailing={
                        shell.id === shownShellId ? (
                            <Check className="w-4 h-4 text-[#D6D5D4]" />
                        ) : undefined
                    }
                    onClick={() => closeThen(() => onShow(shell.id))}
                />
            ))}
            {canAdd && (
                <SheetRow
                    icon={<Plus className="w-4 h-4" />}
                    label="New shell"
                    onClick={() => closeThen(onAdd)}
                />
            )}
        </>
    )
}
