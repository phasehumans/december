/** files in and out of the Computer tab's screen (RC5-A, RC6-A) */

export type ScreenSessionRef = {
    userId: string
    sessionId: string
}

export type PutFileOnDesktop = ScreenSessionRef & {
    /** the file name as the browser sent it; it is made safe before it is written */
    name: string
    content: Buffer
}

export type OpenDownload = ScreenSessionRef & {
    /** a file name in ~/Downloads, already checked by the schema */
    name: string
}

export type ScreenMachine = {
    id: string
    vmId: string
}

export type AppendScreenNotice = {
    sessionId: string
    /** what the agent reads in the history */
    content: string
    /** what the chat shows: one notice block */
    blocks: ScreenNoticeBlock[]
}

/** the chat row of a screen event. the web shows `text`; the agent reads the message content */
export type ScreenNoticeBlock = {
    type: 'notice'
    kind: 'screen_file'
    text: string
    path: string
}

export type ScreenNoticeMessage = {
    id: string
    role: 'SYSTEM'
    content: string
    status: string | null
    sequence: number
    blocks: ScreenNoticeBlock[]
    createdAt: string
    updatedAt: string
}

export type DesktopFile = {
    /** the name on the Desktop: the safe name, with -2, -3 when it was taken */
    name: string
    path: string
    notice: ScreenNoticeMessage | null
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

export type ScreenFileNotice = {
    name: string
    path: string
}

export type SaveScreenNotice = ScreenFileNotice & {
    sessionId: string
}
