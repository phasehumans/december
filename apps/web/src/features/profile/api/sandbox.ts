import { apiRequest } from '@/shared/api/client'

export type IdleStopMinutes = 10 | 30 | 60
/** null: never archive */
export type ArchiveAfterDays = 7 | 30 | null

export type SandboxSettings = {
    idleStopMinutes: IdleStopMinutes
    archiveAfterDays: ArchiveAfterDays
}

export type RunningSandbox = {
    sessionId: string
    title: string | null
    repoFullName: string | null
    startedAt: string
    costInCents: number
    sandboxStatus: 'STARTING' | 'RUNNING'
    /** the agent works now, so the idle time does not run. older servers do not send it */
    working?: boolean
    /** when the idle sweep pauses it if nothing happens before; null while the agent works */
    stopsAt?: string | null
}

/** the state a stop leads to. the worker gets there a moment later */
export type StoppedSession = {
    sessionId: string
    vmStatus: string
    sandboxStatus: string | null
}

const getSettings = () => apiRequest<SandboxSettings>('/setting/sandbox')

const updateSettings = (patch: Partial<SandboxSettings>) =>
    apiRequest<SandboxSettings>('/setting/sandbox', {
        method: 'PATCH',
        body: JSON.stringify(patch),
    })

const getRunning = () => apiRequest<{ items: RunningSandbox[] }>('/session/sandboxes')

const stop = (sessionId: string) =>
    apiRequest<StoppedSession>(`/session/${encodeURIComponent(sessionId)}/stop`, {
        method: 'POST',
    })

const stopAll = () =>
    apiRequest<{ stopped: number; failed: number }>('/session/sandboxes/stop', {
        method: 'POST',
    })

export const sandboxAPI = {
    stopAll,
    getSettings,
    updateSettings,
    getRunning,
    stop,
}
