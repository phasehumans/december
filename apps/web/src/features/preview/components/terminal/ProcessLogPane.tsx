import React from 'react'

import { WorkspaceEmptyState } from '../WorkspaceEmptyState'

import { XtermView } from './XtermView'

import type { Terminal } from '@xterm/xterm'

import { terminalAPI } from '@/features/preview/api/terminal'

// a read every 2.5 s: with the process list every 5 s, well under the 60 a minute limit
const LOG_POLL_MS = 2500

export interface ProcessLogPaneProps {
    sessionId: string
    pid: number
    /** the Terminal tab shows and this log is open: it is read */
    isActive: boolean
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
    onAddToChat,
    onOpenPort,
}) => {
    const xtermRef = React.useRef<Terminal | null>(null)
    const offsetRef = React.useRef<number | undefined>(undefined)
    // false: the output goes to a shell or a pipe, not a file
    const [hasLog, setHasLog] = React.useState(true)

    const onReady = React.useCallback((xterm: Terminal) => {
        xtermRef.current = xterm
        return () => {
            xtermRef.current = null
        }
    }, [])

    React.useEffect(() => {
        offsetRef.current = undefined
        setHasLog(true)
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
                    if (log.data) xterm?.write(log.data)
                    offsetRef.current = log.offset
                    again = log.running
                }
            } catch (error) {
                // a paused computer or an ended process: the next show reads again
                console.warn('[ProcessLogPane] could not read the log', error)
                again = false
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
                className={hasLog ? undefined : 'invisible'}
            />
            {!hasLog && (
                <div className="absolute inset-0 flex">
                    <WorkspaceEmptyState art="terminal" title="No log to show" />
                </div>
            )}
        </div>
    )
}
