export type BrowserProfileSessionRef = {
    userId: string
    sessionId: string
}

/** what the web shows in the Computer tab's ⋯: whether logins are kept for this repository */
export type BrowserProfileState = {
    saved: boolean
    /** ISO date of the last save, null when nothing is kept */
    savedAt: string | null
    sizeBytes: number | null
    /** `owner/name` of the session's repository, null for a session with no repository */
    repo: string | null
}

/** the session the routes work on: the owner's, with its machine and its repository */
export type BrowserProfileSession = {
    id: string
    vmId: string | null
    sandboxStatus: string | null
    gitProvider: string | null
    githubRepoOwner: string | null
    githubRepoName: string | null
    repoUrl: string | null
    githubRepoUrl: string | null
}

export type SaveProfileRow = {
    userId: string
    repoKey: string
    fileKey: string
    sizeBytes: number
}

export type ProfileOfRepo = {
    userId: string
    repoKey: string
}

export type DeleteUserProfiles = {
    userId: string
}

/** what the save script printed: no profile yet, a tar of this size, or a failure */
export type SaveScriptOutcome =
    | { kind: 'none' }
    | { kind: 'ok'; sizeBytes: number }
    | { kind: 'failed' }

export type ReadStreamBytes = {
    stream: ReadableStream<Uint8Array>
    maxBytes: number
}

export type ProfileStateOf = {
    repoKey: string
    row: { sizeBytes: number; savedAt: Date } | null
}
