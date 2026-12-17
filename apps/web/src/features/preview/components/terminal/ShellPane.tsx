import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import React from 'react'

import { WaitingCursor } from './WaitingCursor'
import { XtermView } from './XtermView'

import type { TerminalSocket } from '@/features/preview/hooks/useTerminalSocket'
import type { Terminal } from '@xterm/xterm'

import { PHONE_KEYS, terminalFontSize, withCtrl } from '@/features/preview/lib/terminalHelpers'
import { TypeAhead } from '@/features/preview/lib/typeAhead'
import { cn } from '@/shared/lib/utils'

export interface ShellPaneHandle {
    /** Clear in the shell's menu: the screen starts empty */
    clear: () => void
}

export interface ShellPaneProps {
    shellId: string
    socket: Pick<TerminalSocket, 'send' | 'resize' | 'register'>
    /** this shell is the one shown */
    isActive: boolean
    /** the computer is off, starting or paused: the screen is kept but not drawn */
    isCovered: boolean
    /** the socket is lost: the screen is dimmed */
    isLost: boolean
    isPhone: boolean
    onAddToChat?: (text: string) => void
    onOpenPort?: (port: number) => void
}

// review F9: the four arrows drawn from one icon set, so they are the same size
const ARROW_ICONS: Record<string, React.ReactNode> = {
    up: <ArrowUp className="w-4 h-4" />,
    down: <ArrowDown className="w-4 h-4" />,
    left: <ArrowLeft className="w-4 h-4" />,
    right: <ArrowRight className="w-4 h-4" />,
}

/** TM5-A: Esc, Tab, Ctrl and the arrows over the phone keyboard */
const KeyRow: React.FC<{
    isCtrlOn: boolean
    onKey: (send: string) => void
    onCtrl: () => void
}> = ({ isCtrlOn, onKey, onCtrl }) => (
    <div
        data-testid="terminal-key-row"
        className="shrink-0 flex items-center gap-1 px-2 py-1.5 border-t border-[#232323] bg-[var(--ws-bg,#191919)] overflow-x-auto no-scrollbar font-sans"
    >
        {PHONE_KEYS.map((key) => {
            const isCtrl = key.id === 'ctrl'
            return (
                <button
                    key={key.id}
                    type="button"
                    aria-label={key.name}
                    aria-pressed={isCtrl ? isCtrlOn : undefined}
                    // the shell keeps the focus, so the phone keyboard stays open
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => (isCtrl ? onCtrl() : key.send && onKey(key.send))}
                    className={cn(
                        'min-w-[38px] h-8 px-2 inline-flex items-center justify-center rounded-md text-[13px] text-[#E4E4E7] bg-[#262626] active:bg-[#333] outline-none cursor-pointer',
                        isCtrl && isCtrlOn && 'bg-[#E4E4E7] text-[#191919] active:bg-white'
                    )}
                >
                    {ARROW_ICONS[key.id] ?? key.label}
                </button>
            )
        })}
    </div>
)

/** one of the user's shells (TM2-B): its own PTY, kept in the page while others show */
export const ShellPane = React.forwardRef<ShellPaneHandle, ShellPaneProps>(
    ({ shellId, socket, isActive, isCovered, isLost, isPhone, onAddToChat, onOpenPort }, ref) => {
        const { send, resize, register } = socket
        const xtermRef = React.useRef<Terminal | null>(null)
        // typed letters drawn at once, before the sandbox echoes them
        const typeAheadRef = React.useRef<TypeAhead | null>(null)
        const [isCtrlOn, setIsCtrlOn] = React.useState(false)
        const ctrlRef = React.useRef(false)
        // the shell has printed its first text (the prompt): until then a cursor waits (K3-B)
        const [hasOutput, setHasOutput] = React.useState(false)
        const hasOutputRef = React.useRef(false)
        const fontSize = terminalFontSize(isPhone)
        // the latest send, for the keys of a screen made once
        const sendRef = React.useRef(send)
        sendRef.current = send

        React.useImperativeHandle(
            ref,
            () => ({
                clear: () => {
                    typeAheadRef.current?.reset()
                    xtermRef.current?.clear()
                },
            }),
            []
        )

        // every key to the shell: a safe letter is drawn early (typeAhead.ts), then sent
        const sendKey = React.useCallback(
            (data: string) => {
                typeAheadRef.current?.onKey(data)
                sendRef.current(shellId, data)
            },
            [shellId]
        )

        const onReady = React.useCallback(
            (xterm: Terminal) => {
                xtermRef.current = xterm
                const typeAhead = new TypeAhead(xterm)
                typeAheadRef.current = typeAhead
                const unregister = register(shellId, (data, replay) => {
                    // the old output of a shell: the screen starts over, so a reconnect does not repeat it
                    if (replay) {
                        typeAhead.reset()
                        xterm.reset()
                    }
                    xterm.write(typeAhead.onOutput(data))
                    if (data && !hasOutputRef.current) {
                        hasOutputRef.current = true
                        setHasOutput(true)
                    }
                })
                const keys = xterm.onData((data) => {
                    if (ctrlRef.current) {
                        ctrlRef.current = false
                        setIsCtrlOn(false)
                        sendKey(withCtrl(data))
                        return
                    }
                    sendKey(data)
                })
                return () => {
                    unregister()
                    keys.dispose()
                    typeAhead.reset()
                    typeAheadRef.current = null
                    xtermRef.current = null
                }
            },
            [register, shellId, sendKey]
        )

        const onResize = React.useCallback(
            (cols: number, rows: number) => resize(shellId, cols, rows),
            [resize, shellId]
        )

        const toggleCtrl = () => {
            ctrlRef.current = !ctrlRef.current
            setIsCtrlOn(ctrlRef.current)
            xtermRef.current?.focus()
        }

        return (
            <div
                data-testid="shell-pane"
                data-shell={shellId}
                className={cn('absolute inset-0 flex flex-col', !isActive && 'hidden')}
            >
                <div
                    className={cn(
                        'relative flex-1 min-h-0 transition-opacity',
                        isLost && 'opacity-45',
                        isCovered && 'invisible'
                    )}
                >
                    <XtermView
                        onReady={onReady}
                        isActive={isActive && !isCovered}
                        onResize={onResize}
                        onAddToChat={onAddToChat}
                        onOpenPort={onOpenPort}
                        focusOnShow={!isPhone}
                        fontSize={fontSize}
                    />
                    {!hasOutput && <WaitingCursor fontSize={fontSize} />}
                </div>
                {isPhone && isActive && !isCovered && (
                    <KeyRow
                        isCtrlOn={isCtrlOn}
                        onKey={(sequence) => {
                            sendKey(sequence)
                            xtermRef.current?.focus()
                        }}
                        onCtrl={toggleCtrl}
                    />
                )}
            </div>
        )
    }
)
ShellPane.displayName = 'ShellPane'
