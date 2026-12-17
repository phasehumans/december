import type { SessionArtifactView } from '@/features/preview/api/artifacts'

import { API_BASE_URL, apiRequest } from '@/shared/api/client'

/** the one-use ticket that opens the screen's websocket (60 s) */
export interface ScreenTicket {
    ticket: string
    password: string
    /** `/api/v1/session/:id/screen/ws?ticket=...` on the API server */
    wsPath: string
}

/** the screen's size in screen pixels: it follows the Computer tab's shape (SZ1-C) */
export interface ScreenSizeInfo {
    width: number
    height: number
}

/**
 * LB1-E: the machine, read from the computer itself (never typed into the app). `os` is the
 * system's own pretty name ("Ubuntu 24.04.1 LTS"), `osId` its id ("ubuntu", "debian"),
 * `startedAt` the ISO time of the last start or wake. A part that is not known is null
 */
export interface ScreenMachine {
    os: string | null
    osId: string | null
    cpuCount: number | null
    memoryMb: number | null
    startedAt: string | null
}

/** one file in the screen's ~/Downloads */
export interface ScreenDownload {
    name: string
    sizeBytes: number
    modifiedAt: string | number
}

const enc = encodeURIComponent

// the calls of the Computer tab's real screen. the server checks the owner of the session and
// answers 409 when the session has no machine, it is paused, or the screen is not live
export const screenAPI = {
    /** the screen's state, when the session page opens */
    state: (sessionId: string) =>
        apiRequest<{
            status: 'off' | 'starting' | 'live' | 'sleeping'
            step?: 'screen' | 'desktop' | 'ready'
            /** sleeping: the step that kept the last picture */
            stepId?: string
            /** off after a start of this computer failed (10 min) */
            error?: string
            errorKind?: 'no_screen' | 'failed'
            /** off because the computer pauses now: the tab shows it paused */
            reason?: 'pause'
            /** the screen's size now (SZ1-C) */
            size?: ScreenSizeInfo
            /** LB1-E: the machine; an older server does not send it */
            machine?: Partial<ScreenMachine> | null
        }>(`/session/${enc(sessionId)}/screen`),

    /** starts the desktop; the steps come as ScreenStatus events */
    start: (sessionId: string, tz?: string) =>
        apiRequest<{ status: 'starting' | 'live' }>(`/session/${enc(sessionId)}/screen/start`, {
            method: 'POST',
            body: JSON.stringify(tz ? { tz } : {}),
        }),

    ticket: (sessionId: string) =>
        apiRequest<ScreenTicket>(`/session/${enc(sessionId)}/screen/ticket`, { method: 'POST' }),

    downloads: async (sessionId: string): Promise<ScreenDownload[]> => {
        const data = await apiRequest<{ files: ScreenDownload[] }>(
            `/session/${enc(sessionId)}/screen/downloads`
        )
        return Array.isArray(data?.files) ? data.files : []
    },

    /** the file's bytes as an attachment: a plain link, the cookie goes with it */
    downloadUrl: (sessionId: string, name: string) =>
        `${API_BASE_URL}/session/${enc(sessionId)}/screen/downloads/${enc(name)}`,

    /** DT11-A: restarts the screen's Chromium or the whole screen; the chat gets a row */
    restart: (sessionId: string, target: 'chromium' | 'screen') =>
        apiRequest<{ ok: true }>(`/session/${enc(sessionId)}/screen/restart`, {
            method: 'POST',
            body: JSON.stringify({ target }),
        }),

    /** DT8-A: the computer's clipboard text, read only when the user asks */
    clipboard: async (sessionId: string): Promise<string> => {
        const data = await apiRequest<{ text: string }>(
            `/session/${enc(sessionId)}/screen/clipboard`
        )
        return typeof data?.text === 'string' ? data.text : ''
    },

    /** SZ1-C: the tab's shape as the screen's size; the answer is the size now */
    setSize: (sessionId: string, size: ScreenSizeInfo) =>
        apiRequest<ScreenSizeInfo & { applied: boolean }>(
            `/session/${enc(sessionId)}/screen/size`,
            {
                method: 'POST',
                body: JSON.stringify({ ...size, source: 'tab' }),
            }
        ),

    /** BAR2-A: opens http://localhost:<port> in the screen's Chromium */
    openPort: (sessionId: string, port: number) =>
        apiRequest<{ ok: true }>(`/session/${enc(sessionId)}/screen/open-port`, {
            method: 'POST',
            body: JSON.stringify({ port }),
        }),

    /** saves the screen as it is now as a screenshot artifact */
    screenshot: (sessionId: string) =>
        apiRequest<{ artifact: SessionArtifactView }>(
            `/session/${enc(sessionId)}/screen/screenshot`,
            { method: 'POST' }
        ),
}

/** the session's computer (the sandbox), apart from its screen */
export const machineAPI = {
    /**
     * AS2-B: starts a computer for a session with none (or a stopped one); a paused one wakes.
     * Refusals carry a code (machineRefusalOf)
     */
    start: (sessionId: string) =>
        apiRequest<{ sessionId: string; sandboxStatus: 'STARTING' | 'RUNNING' }>(
            `/session/${enc(sessionId)}/machine/start`,
            { method: 'POST', body: JSON.stringify({}) }
        ),

    /** AS1-B Cancel: stops a start or wake under way (cancelled false: nothing to cancel) */
    pause: (sessionId: string) =>
        apiRequest<{ sessionId: string; cancelled: boolean }>(
            `/session/${enc(sessionId)}/machine/pause`,
            { method: 'POST', body: JSON.stringify({}) }
        ),
}

/** DV2-B: the Chromium logins kept for the session's repository */
export interface BrowserProfileState {
    saved: boolean
    savedAt: string | null
    sizeBytes?: number | null
    repo?: string | null
}

export const browserProfileAPI = {
    get: (sessionId: string) =>
        apiRequest<BrowserProfileState>(`/session/${enc(sessionId)}/browser-profile`),

    /** Keep logins: saves the screen's Chromium profile for the next sessions of this repo */
    save: (sessionId: string) =>
        apiRequest<BrowserProfileState>(`/session/${enc(sessionId)}/browser-profile`, {
            method: 'POST',
            body: JSON.stringify({}),
        }),

    /** Forget logins */
    forget: (sessionId: string) =>
        apiRequest<{ saved: false }>(`/session/${enc(sessionId)}/browser-profile`, {
            method: 'DELETE',
        }),
}
