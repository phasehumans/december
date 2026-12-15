/** files out of the Computer tab's screen (RC6-A) */

export type ScreenSessionRef = {
    userId: string
    sessionId: string
}

export type OpenDownload = ScreenSessionRef & {
    /** a file name in ~/Downloads, already checked by the schema */
    name: string
}

export type ScreenMachine = {
    id: string
    vmId: string
}

export type DownloadFile = {
    name: string
    sizeBytes: number
    /** ISO time */
    modifiedAt: string
}

export type OpenedDownload = {
    name: string
    sizeBytes: number
    stream: ReadableStream<Uint8Array>
}
