/** the session commands the web runs from the slash menu (#632 section 3) */

export type SessionRef = {
    userId: string
    sessionId: string
}

export type CompactSession = SessionRef & {
    /** what the summary should keep, from `/compact <focus>` */
    focus?: string
}

export type RewindSession = SessionRef & {
    /** the user message to go back to: it and everything after it are removed */
    sequence: number
}

export type AskSideQuestion = SessionRef & {
    question: string
}

export type SearchSessionCode = SessionRef & {
    query: string
}

export type GetCheck = {
    userId: string
    sessionId?: string
}

export type StartReview = {
    userId: string
    url: string
}

export type RunCommandPrompt = {
    userId: string
    system: string
    prompt: string
    /** the usage kind, one daily usage row per kind */
    kind: string
    maxOutputChars?: number
}

export type ContextUsage = {
    usedTokens: number
    limitTokens: number | null
    percent: number | null
    messages: number
    model: string | null
}

export type CodeSearchMatch = {
    path: string
    line: number
    preview: string
}

export type SearchSessionFiles = SessionRef & {
    query: string
    /** true: the letters must match in case */
    caseSensitive: boolean
}

/** one line of a file that has the searched text (the Editor's Search view) */
export type FileSearchMatch = {
    path: string
    line: number
    /** the line, trimmed at the start, at most FILE_SEARCH_LINE_CHARS long */
    preview: string
    /** where the text starts in `preview`; -1 when it is cut off */
    matchStart: number
    matchLength: number
}

export type SandboxTask = {
    pid: number
    /** seconds since the process started */
    elapsedSeconds: number
    command: string
    /** the TCP ports this process listens on */
    ports: number[]
    /** the process that started this one, when the machine said (TM3-B) */
    parentPid?: number
}

export type ReadSessionTaskLog = SessionRef & {
    pid: number
    /** the bytes the web has read so far; none: the last 64 KB */
    offset?: number
}

/** a part of the log of a running process (TM3-B) */
export type SandboxTaskLog = {
    /** false when its output goes to no file (a shell, a pipe) */
    available: boolean
    running: boolean
    /** where `data` starts in the file; not the asked offset when the file was cut short */
    start: number
    /** the size of the file: the next read starts here */
    offset: number
    data: string
}

export type StopSessionTask = SessionRef & {
    pid: number
}

export type RunInSandbox = {
    session: {
        id: string
        vmId: string | null
        sandboxStatus: string | null
    }
    command: string
    timeoutMs?: number
    /** false: a paused machine is not woken (lists the web polls); the default wakes it */
    allowPaused?: boolean
}
