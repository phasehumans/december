import React from 'react'

import { WorkspaceEmptyState } from '../WorkspaceEmptyState'

import { WaitingCursor } from './WaitingCursor'
import { XtermView } from './XtermView'

import type { Terminal } from '@xterm/xterm'

import { terminalAPI } from '@/features/preview/api/terminal'
import { terminalFontSize } from '@/features/preview/lib/terminalHelpers'
import { ApiError } from '@/shared/api/client'

// a read every 2.5 s: with the process list every 5 s, well under the 60 a minute limit
const LOG_POLL_MS = 2500

export interface ProcessLogPaneProps {
    sessionId: string
    pid: number
    /** the Terminal tab shows and this log is open: it is read */
    isActive: boolean
    isPhone?: boolean
    onAddToChat?: (text: string) => void
    onOpenPort?: (port: number) => void
}

/**
 * TM3-B: the live log of a background process, read only, in the same place as a shell.
 * The log is the file the process writes its output to.
 */
export const ProcessLogPane: React.FC<ProcessLogPaneProps> = ({
    sessionId,
    pid,
    isActive,
    isPhone = false,
    onAddToChat,
    onOpenPort,
}) => {
    const xtermRef = React.useRef<Terminal | null>(null)
    const offsetRef = React.useRef<number | undefined>(undefined)
    // false: the output goes to a shell or a pipe, not a file
    const [hasLog, setHasLog] = React.useState(true)
    // review B5: a read came back and the log has no text yet; while it runs a cursor waits
    const [isEmpty, setIsEmpty] = React.useState(false)
    const wroteRef = React.useRef(false)
    const [isRunning, setIsRunning] = React.useState(true)
    const fontSize = terminalFontSize(isPhone)

    const onReady = React.useCallback((xterm: Terminal) => {
        xtermRef.current = xterm
        return () => {
            xtermRef.current = null
        }
    }, [])

    React.useEffect(() => {
        offsetRef.current = undefined
        setHasLog(true)
        setIsEmpty(false)
        setIsRunning(true)
        wroteRef.current = false
        xtermRef.current?.reset()
    }, [sessionId, pid])

    React.useEffect(() => {
        if (!isActive) return
        let isCurrent = true
        let timer: number | undefined

        const read = async () => {
            let again: boolean
            try {
                const log = await terminalAPI.readProcessLog(sessionId, pid, offsetRef.current)
                if (!isCurrent) return
                setIsRunning(log.running)
                if (!log.available) {
                    setHasLog(false)
                    again = log.running
                } else {
                    setHasLog(true)
                    const xterm = xtermRef.current
                    // the file was cut short or a part was skipped: the screen starts over
                    if (offsetRef.current !== undefined && log.start !== offsetRef.current) {
                        xterm?.reset()
                    }
                    if (log.data) {
                        xterm?.write(log.data)
                        wroteRef.current = true
                    }
                    setIsEmpty(!wroteRef.current)
                    offsetRef.current = log.offset
                    again = log.running
                }
            } catch (error) {
                // a paused computer or an ended process: the next show reads again
                again = false
                if (error instanceof ApiError && error.status === 404) {
                    // the process is no longer in the list: it ended, its log stays as read
                    if (isCurrent) setIsRunning(false)
                } else {
                    console.warn('[ProcessLogPane] could not read the log', error)
                }
            }
            if (isCurrent && again) timer = window.setTimeout(() => void read(), LOG_POLL_MS)
        }
        void read()

        return () => {
            isCurrent = false
            if (timer !== undefined) window.clearTimeout(timer)
        }
    }, [isActive, sessionId, pid])

    return (
        <div data-testid="process-log" className="absolute inset-0">
            <XtermView
                readOnly
                onReady={onReady}
                isActive={isActive}
                onAddToChat={onAddToChat}
                onOpenPort={onOpenPort}
                focusOnShow={false}
                fontSize={fontSize}
                className={hasLog ? undefined : 'invisible'}
            />
            {hasLog && isEmpty && (
                <div className="absolute inset-0 flex">
                    {isRunning && <WaitingCursor fontSize={fontSize} />}
                    <WorkspaceEmptyState
                        art="terminal"
                        title={isRunning ? 'No output yet' : 'No output'}
                    />
                </div>
            )}
            {!hasLog && (
                <div className="absolute inset-0 flex">
                    <WorkspaceEmptyState art="terminal" title="No log to show" />
                </div>
            )}
        </div>
    )
}
