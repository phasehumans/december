import { apiRequest } from '@/shared/api/client'

/** one process of the session's computer (GET /session/:id/tasks), oldest first */
export interface SandboxProcess {
    pid: number
    elapsedSeconds: number
    command: string
    /** the TCP ports it listens on */
    ports: number[]
    /** the process that started it, when the computer said */
    parentPid?: number
}

/** a part of the log of a running process (TM3-B) */
export interface ProcessLog {
    /** false when its output goes to no file (a shell, a pipe) */
    available: boolean
    running: boolean
    /** where `data` starts in the file; not the asked offset when the file was cut short */
    start: number
    /** the size of the file: the next read starts here */
    offset: number
    data: string
}

const enc = encodeURIComponent

// the Terminal's background processes (TM3-B). each call runs a command on the session's
// computer; the server checks the owner and answers 409 when it is paused or off
export const terminalAPI = {
    getProcesses: async (sessionId: string): Promise<SandboxProcess[]> => {
        const data = await apiRequest<{ tasks: SandboxProcess[] }>(
            `/session/${enc(sessionId)}/tasks`
        )
        return Array.isArray(data?.tasks) ? data.tasks : []
    },

    stopProcess: (sessionId: string, pid: number) =>
        apiRequest<{ stopped: boolean }>(`/session/${enc(sessionId)}/tasks/${pid}/stop`, {
            method: 'POST',
        }),

    /** no offset: the last 64 KB */
    readProcessLog: (sessionId: string, pid: number, offset?: number) =>
        apiRequest<ProcessLog>(
            `/session/${enc(sessionId)}/tasks/${pid}/log${
                offset === undefined ? '' : `?offset=${offset}`
            }`
        ),
}
