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
    source: ScreenSizeSource
    /** Fit the tab: a `tab` size that ends a picked one (Q1) */
    fit: boolean
}

export type RestartResult = {
    ok: true
    /** the chat row "You restarted Chromium", or null when it could not be saved */
    notice: unknown
}

export type OpenPort = ScreenToolsSessionRef & {
    port: number
}

export type OpenPortResult = {
    ok: true
}

export type ClipboardResult = {
    text: string
}

/** `applied: false`: a tab size while the user's pick holds (Q1); the size is the current one */
export type ScreenSizeResult = {
    width: number
    height: number
    source: ScreenSizeSource
    applied: boolean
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
