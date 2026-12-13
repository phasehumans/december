import type { SessionArtifactView } from '@/features/preview/api/artifacts'

import { API_BASE_URL, apiRequest } from '@/shared/api/client'

/** who moves the mouse and keys of the session's screen */
export type ScreenControlMode = 'user' | 'agent'

/** the one-use ticket that opens the screen's websocket (60 s) */
export interface ScreenTicket {
    ticket: string
    password: string
    /** `/api/v1/session/:id/screen/ws?ticket=...` on the API server */
    wsPath: string
}

/** the two fixed screen sizes in ⋯ > Screen size (DT12-A) */
export type ScreenSizeName = '1024x768' | '1280x800'

/** tab: the size follows the Computer tab's shape (SZ1-C); user: picked in ⋯, stays (Q1) */
export type ScreenSizeSource = 'tab' | 'user'

/** the screen's size in screen pixels and who set it */
export interface ScreenSizeInfo {
    width: number
    height: number
    source: ScreenSizeSource
}

/** what POST /screen/size says: the size now, and whether the asked size was used */
export interface ScreenSizeResult extends ScreenSizeInfo {
    applied: boolean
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
    /** the screen's state and who has control, when the tab opens */
    state: (sessionId: string) =>
        apiRequest<{
            status: 'off' | 'starting' | 'live' | 'sleeping'
            step?: 'screen' | 'desktop' | 'ready'
            mode: ScreenControlMode
            /** sleeping: the step that kept the last picture */
            stepId?: string
            /** off after a start of this computer failed (10 min) */
            error?: string
            errorKind?: 'no_screen' | 'failed'
            /** off because the computer pauses now: the tab shows it paused */
            reason?: 'pause'
            /** the screen's size now (SZ1-C) */
            size?: ScreenSizeInfo
        }>(`/session/${enc(sessionId)}/screen`),

    /** starts the desktop; the steps come as ScreenStatus events */
    start: (sessionId: string, tz?: string) =>
        apiRequest<{ status: 'starting' | 'live' }>(`/session/${enc(sessionId)}/screen/start`, {
            method: 'POST',
            body: JSON.stringify(tz ? { tz } : {}),
        }),

    ticket: (sessionId: string) =>
        apiRequest<ScreenTicket>(`/session/${enc(sessionId)}/screen/ticket`, { method: 'POST' }),

    /** keepalive: the call still goes when the page closes (give back on leave) */
    control: (sessionId: string, mode: ScreenControlMode, keepalive = false) =>
        apiRequest<{ mode: ScreenControlMode }>(`/session/${enc(sessionId)}/screen/control`, {
            method: 'POST',
            body: JSON.stringify({ mode }),
            ...(keepalive ? { keepalive: true } : {}),
        }),

    downloads: async (sessionId: string): Promise<ScreenDownload[]> => {
        const data = await apiRequest<{ files: ScreenDownload[] }>(
            `/session/${enc(sessionId)}/screen/downloads`
        )
        return Array.isArray(data?.files) ? data.files : []
    },

    /** the file's bytes as an attachment: a plain link, the cookie goes with it */
    downloadUrl: (sessionId: string, name: string) =>
        `${API_BASE_URL}/session/${enc(sessionId)}/screen/downloads/${enc(name)}`,

    /** puts one file on the screen's Desktop */
    putFile: (sessionId: string, file: File) =>
        apiRequest<{ path: string }>(
            `/session/${enc(sessionId)}/screen/files?name=${enc(file.name)}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body: file,
            }
        ),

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

    /**
     * SZ1-C: a size for the screen. source tab: the tab's shape, refused (applied false) while
     * the user's own pick holds; `fit`: "Fit the tab" in ⋯ ends the user's pick (Q1)
     */
    setSize: (
        sessionId: string,
        size: { width: number; height: number; source: ScreenSizeSource; fit?: boolean }
    ) =>
        apiRequest<ScreenSizeResult>(`/session/${enc(sessionId)}/screen/size`, {
            method: 'POST',
            body: JSON.stringify(size),
        }),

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
