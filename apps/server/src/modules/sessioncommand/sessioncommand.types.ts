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
    /** the model's name from the model list December ships, null if unknown */
    modelLabel: string | null
}

export type CodeSearchMatch = {
    path: string
    line: number
    preview: string
}

/** how the Editor's Search view and Replace all match (FL5) */
export type FileMatchOptions = {
    query: string
    /** true: the letters must match in case */
    caseSensitive: boolean
    /** true: the query is an extended regular expression; else fixed text */
    regex?: boolean
    /** true: whole words only */
    word?: boolean
    /** globs of the files to look in; none: every file */
    include?: string[]
    /** globs of the files to leave out */
    exclude?: string[]
}

export type SearchSessionFiles = SessionRef & FileMatchOptions

/** Replace all of the Search view (FL5): every match in every matching file */
export type ReplaceSessionFiles = SessionRef &
    FileMatchOptions & {
        replacement: string
    }

/** what Replace all changed */
export type ReplaceResult = {
    files: number
    replacements: number
    paths: string[]
}

/** the file list of the Editor, with the git branch of /workspace (LY5) */
export type SessionFileList = {
    /** every listed path, the ignored ones too */
    files: string[]
    /** the paths of `files` that .gitignore leaves out (.env, dist/): greyed in the Editor */
    ignored: string[]
    truncated: boolean
    /** null when /workspace is not a git folder or HEAD is not on a branch */
    branch: string | null
}

export type CheckSource = 'tsc' | 'eslint' | 'ruff' | 'go vet'

/** one problem a project check found (LS2) */
export type CheckProblem = {
    path: string
    line: number
    column: number
    severity: 'error' | 'warning'
    message: string
    source: CheckSource
    code: string | null
}

/** a problem as the output said it, before its file is found in /workspace */
export type RawCheckProblem = Omit<CheckProblem, 'path'> & {
    /** the file as the tool printed it */
    file: string
    /** the package of a turbo or workspace prefix (`web:typecheck: `), or null */
    pkg: string | null
}

/** the output of one check the check script ran */
export type CheckSection = {
    source: CheckSource
    /** the command, as the web shows it */
    label: string
    output: string
}

/** the answer of POST /session/:id/check */
export type CheckResult = {
    problems: CheckProblem[]
    ran: string[]
    truncated: boolean
    durationMs: number
}

/** a file a check printed, to find in /workspace */
export type CheckFileRef = {
    pkg: string | null
    file: string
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

/** a process the Stop button or the log reader asks for (W9) */
export type FindUserTask = {
    session: RunInSandbox['session']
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
    /** values the command reads as env values, never in the command text */
    envs?: Record<string, string>
}

/** where a /fork starts its clone: the parent's pushed task branch, else the parent's start */
export type ForkStartRef = {
    pushedBranch: string | null
    prBranch: string | null
    gitRef: string | null
}
