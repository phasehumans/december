/**
 * Asks the session workspace to show one of its tabs, from outside the workspace
 * (a pull request row, a "Shared" chat row, the /diff, /tasks and /open commands). The workspace may not be
 * mounted yet, so the request waits here until the workspace reads it.
 */
type RequestedWorkspaceTab =
    | 'changes'
    | 'pull_requests'
    | 'shell'
    | 'file'
    | 'artifacts'
    // the Computer tab: a "Used the computer" chat row or one of its steps (DT2-B, DT4-A)
    | 'desktop'
    // the phone Chat tab: a review sent from Changes (SN3-A); phones only
    | 'chat'

const REQUEST_EVENT = 'december:workspace-tab'
// a request for a session that never loads must not land on the next session opened
const MAX_AGE_MS = 20_000

/** the artifact a "Shared" chat row asks for: its id when known, else its name */
export interface ArtifactTarget {
    artifactId?: string
    name?: string
}

let pending: {
    tab: RequestedWorkspaceTab
    path?: string
    line?: number
    /** the side of a Changes line: old-file lines of deleted code */
    side?: 'old' | 'new'
    artifact?: ArtifactTarget
    at: number
} | null = null

export const requestWorkspaceTab = (tab: Exclude<RequestedWorkspaceTab, 'file' | 'artifacts'>) => {
    pending = { tab, at: Date.now() }
    window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

/**
 * opens the Changes tab at one file's diff (a file row or the "Review" row in the chat).
 * no path: the tab opens at the top
 */
export const requestWorkspaceChanges = (path?: string, line?: number, side?: 'old' | 'new') => {
    pending = {
        tab: 'changes',
        ...(path ? { path } : {}),
        ...(path && line ? { line, ...(side ? { side } : {}) } : {}),
        at: Date.now(),
    }
    window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

/**
 * opens a file of the session workspace in the Editor tab (the /open command, "Open in
 * Editor" in Changes), at a line when one is given
 */
export const requestWorkspaceFile = (path: string, line?: number) => {
    pending = { tab: 'file', path, ...(line ? { line } : {}), at: Date.now() }
    window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

/** opens the Artifacts tab, at one artifact when a target is given (a "Shared" chat row) */
export const requestWorkspaceArtifact = (target?: ArtifactTarget) => {
    pending = { tab: 'artifacts', ...(target ? { artifact: target } : {}), at: Date.now() }
    window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

export const peekWorkspaceTabRequest = (): RequestedWorkspaceTab | null => {
    if (!pending) return null
    if (Date.now() - pending.at > MAX_AGE_MS) {
        pending = null
        return null
    }
    return pending.tab
}

/** the file of a pending file tab request */
export const peekWorkspaceFilePath = (): string | null =>
    peekWorkspaceTabRequest() === 'file' ? (pending?.path ?? null) : null

/** the line a pending file request asks for, if any */
export const peekWorkspaceFileLine = (): number | null =>
    peekWorkspaceTabRequest() === 'file' ? (pending?.line ?? null) : null

/** the file whose diff a pending Changes request asks for, if any */
export const peekWorkspaceChangesPath = (): string | null =>
    peekWorkspaceTabRequest() === 'changes' ? (pending?.path ?? null) : null

/** the line (and its side) a pending Changes request asks for, if any (CH2) */
export const peekWorkspaceChangesLine = (): { line: number; side?: 'old' | 'new' } | null => {
    if (peekWorkspaceTabRequest() !== 'changes' || !pending?.line) return null
    return { line: pending.line, ...(pending.side ? { side: pending.side } : {}) }
}

/** the artifact a pending Artifacts request asks for, if any */
export const peekWorkspaceArtifact = (): ArtifactTarget | null =>
    peekWorkspaceTabRequest() === 'artifacts' ? (pending?.artifact ?? null) : null

export const clearWorkspaceTabRequest = () => {
    pending = null
}

export const onWorkspaceTabRequest = (handler: () => void) => {
    window.addEventListener(REQUEST_EVENT, handler)
    return () => window.removeEventListener(REQUEST_EVENT, handler)
}
