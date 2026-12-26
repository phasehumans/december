import React from 'react'

import { terminalAPI, type SandboxProcess } from '@/features/preview/api/terminal'
import { processChips, type ProcessChip } from '@/features/preview/lib/terminalHelpers'

const PROCESS_POLL_MS = 5000

const sameChips = (a: ProcessChip[], b: ProcessChip[]) =>
    a.length === b.length &&
    a.every(
        (chip, index) =>
            chip.pid === b[index]?.pid &&
            chip.label === b[index]?.label &&
            chip.ports.join(',') === b[index]?.ports.join(',')
    )

/**
 * TM3-B: the dev servers running on the session's computer, read every 5 s while the
 * Terminal shows and the computer runs. Nothing is read on a paused or missing computer.
 */
export const useProcessChips = (sessionId: string | null | undefined, enabled: boolean) => {
    const [chips, setChips] = React.useState<ProcessChip[]>([])
    // every process, for what runs in a shell (review V5)
    const [tasks, setTasks] = React.useState<SandboxProcess[]>([])
    const [readCount, setReadCount] = React.useState(0)

    React.useEffect(() => {
        setChips([])
        setTasks([])
    }, [sessionId])

    React.useEffect(() => {
        if (!sessionId || !enabled) return
        let isCurrent = true
        let timer: number | undefined
        const read = async () => {
            try {
                const tasks = await terminalAPI.getProcesses(sessionId)
                if (!isCurrent) return
                setTasks(tasks)
                const next = processChips(tasks)
                setChips((prev) => (sameChips(prev, next) ? prev : next))
            } catch (error) {
                // paused or no computer (409): the chips wait for the next status change
                console.warn('[useProcessChips] could not read the processes', error)
                if (isCurrent) {
                    setChips([])
                    setTasks([])
                }
                return
            }
            if (isCurrent) timer = window.setTimeout(() => void read(), PROCESS_POLL_MS)
        }
        void read()
        return () => {
            isCurrent = false
            if (timer !== undefined) window.clearTimeout(timer)
        }
    }, [sessionId, enabled, readCount])

    // after a Stop: read again now
    const refresh = React.useCallback(() => setReadCount((count) => count + 1), [])

    // review R5: the process a Stop is on its way to ("Stopping…")
    const [stoppingPid, setStoppingPid] = React.useState<number | null>(null)
    const stoppingRef = React.useRef<number | null>(null)

    const stop = React.useCallback(
        async (pid: number) => {
            if (!sessionId || stoppingRef.current === pid) return
            stoppingRef.current = pid
            setStoppingPid(pid)
            try {
                await terminalAPI.stopProcess(sessionId, pid)
            } catch (error) {
                console.warn('[useProcessChips] could not stop the process', error)
            }
            stoppingRef.current = null
            setStoppingPid(null)
            refresh()
        },
        [sessionId, refresh]
    )

    return { chips, tasks, stop, stoppingPid, refresh }
}
