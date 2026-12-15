import type { ScreenSizeSource, SessionArtifactView } from '@december/shared'

/** the ⋯ menu of the Computer tab (DT8-A, DT11-A, DT12-A) */

export type ScreenToolsSessionRef = {
    userId: string
    sessionId: string
}

export type RestartTarget = 'chromium' | 'screen'

export type RestartScreenPart = ScreenToolsSessionRef & {
    target: RestartTarget
}

export type SetScreenSize = ScreenToolsSessionRef & {
    width: number
    height: number
}

/** the screen's start lock, held by one restart */
export type StartLock = {
    sessionId: string
    owner: string
}

export type RestartResult = {
    ok: true
    /** Restart screen: the screen is live again when the answer comes (Q2) */
    status?: 'live'
    /** the chat row "You restarted Chromium", or null when it could not be saved */
    notice: unknown
}

export type OpenPort = ScreenToolsSessionRef & {
    port: number
}

export type OpenPortResult = {
    ok: true
}

/** ONE1-B: an HTML artifact of the session opened in the screen's Chromium */
export type OpenArtifact = ScreenToolsSessionRef & {
    artifactId: string
}

export type OpenArtifactResult = {
    ok: true
    /** where the page was written in the sandbox */
    path: string
}

export type ClipboardResult = {
    text: string
}

/** the size the screen has now */
export type ScreenSizeResult = {
    width: number
    height: number
    source: ScreenSizeSource
}

export type ScreenshotResult = {
    artifact: SessionArtifactView
}

export type NewScreenshotArtifact = {
    id: string
    sessionId: string
    name: string
    contentType: string
    sizeBytes: number
    fileKey: string
}

/** what a script printed, read from its marker line */
export type RestartOutcome = 'ok' | 'failed' | 'off'
export type SizeOutcome = 'ok' | 'failed' | 'none'
export type OpenOutcome = 'ok' | 'failed' | 'none'
