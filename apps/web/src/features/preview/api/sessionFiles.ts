import { apiRequest } from '@/shared/api/client'

export interface SessionFileContent {
    path: string
    /** empty when the file is empty or is not in the workspace */
    content: string
    /** a binary file: no text to show */
    binary?: boolean
    /** the file is over 1 MB: only its start came back */
    truncated?: boolean
    /** in bytes; none when the file is not in the workspace */
    size?: number
}

export interface SessionFileList {
    /** paths relative to /workspace, sorted: git's files (tracked and new, not ignored) */
    files: string[]
    truncated: boolean
    /** the checked out branch; null when not a git folder or detached (LY5) */
    branch?: string | null
}

/** a picture of the workspace as bytes (FL1), up to 5 MB */
export interface SessionPicture {
    path: string
    size: number
    mime: string
    base64: string
}

/** one file of the session workspace, read from the session machine */
const getSessionFile = async (sessionId: string, path: string): Promise<SessionFileContent> => {
    const data = await apiRequest<SessionFileContent>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}`
    )
    return data || { path, content: '' }
}

/** the files of the session workspace, for the Editor's list and ⌘P. needs a running machine */
const listSessionFiles = async (sessionId: string): Promise<SessionFileList> => {
    const data = await apiRequest<SessionFileList>(`/session/${sessionId}/files`)
    return data || { files: [], truncated: false }
}

/** writes one file of the session workspace (the Editor's ⌘S). needs a running machine */
const saveSessionFile = async (
    sessionId: string,
    path: string,
    content: string
): Promise<{ path: string; size: number }> => {
    const data = await apiRequest<{ path: string; size: number }>(`/session/${sessionId}/file`, {
        method: 'PUT',
        body: JSON.stringify({ path, content }),
    })
    return data || { path, size: content.length }
}

/** a new empty file of the Explorer; refused (409) when the path is taken */
const createSessionFile = async (
    sessionId: string,
    path: string
): Promise<{ path: string; size: number }> => {
    const data = await apiRequest<{ path: string; size: number }>(`/session/${sessionId}/file`, {
        method: 'PUT',
        body: JSON.stringify({ path, content: '', create: true }),
    })
    return data || { path, size: 0 }
}

/** deletes one file of the session workspace (the Explorer). needs a running machine */
const deleteSessionFile = async (sessionId: string, path: string): Promise<{ path: string }> => {
    const data = await apiRequest<{ path: string }>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}`,
        { method: 'DELETE' }
    )
    return data || { path }
}

/** renames or moves one file of the session workspace (the Explorer) */
const renameSessionFile = async (
    sessionId: string,
    from: string,
    to: string
): Promise<{ from: string; to: string }> => {
    const data = await apiRequest<{ from: string; to: string }>(
        `/session/${sessionId}/file/rename`,
        { method: 'POST', body: JSON.stringify({ from, to }) }
    )
    return data || { from, to }
}

/** one line of a file that has the searched text */
export interface SessionFileSearchMatch {
    path: string
    line: number
    /** the line, trimmed at the start and cut near the match */
    preview: string
    /** where the text starts in `preview`; -1 when it is cut off */
    matchStart: number
    matchLength: number
}

export interface SessionFileSearch {
    matches: SessionFileSearchMatch[]
    /** there were more than 300 lines */
    truncated: boolean
}

/** how the Search view searches (FL5): whole words, a regex, and globs, comma separated */
export interface SessionFileSearchOptions {
    matchCase: boolean
    word?: boolean
    regex?: boolean
    include?: string
    exclude?: string
}

/** text in the files of the session workspace (the Search view). needs a running machine */
const searchSessionFiles = async (
    sessionId: string,
    query: string,
    options: SessionFileSearchOptions
): Promise<SessionFileSearch> => {
    const { matchCase, word = false, regex = false, include = '', exclude = '' } = options
    const params = new URLSearchParams({ q: query, case: matchCase ? '1' : '0' })
    if (word) params.set('word', '1')
    if (regex) params.set('regex', '1')
    if (include.trim()) params.set('include', include.trim())
    if (exclude.trim()) params.set('exclude', exclude.trim())
    const data = await apiRequest<SessionFileSearch>(
        `/session/${sessionId}/files/search?${params.toString()}`
    )
    return data || { matches: [], truncated: false }
}

/** replaces every match in the files of the workspace (FL5); the web asks first */
const replaceInSessionFiles = async (
    sessionId: string,
    body: {
        query: string
        replacement: string
        matchCase: boolean
        regex: boolean
        word: boolean
        include?: string
        exclude?: string
    }
): Promise<{ files: number; replacements: number; paths: string[] }> => {
    const data = await apiRequest<{ files: number; replacements: number; paths: string[] }>(
        `/session/${sessionId}/files/replace`,
        { method: 'POST', body: JSON.stringify(body) }
    )
    return data || { files: 0, replacements: 0, paths: [] }
}

/** a picture of the workspace as base64 (FL1); 400 when not a picture, 413 over 5 MB */
const getSessionPicture = async (sessionId: string, path: string): Promise<SessionPicture> => {
    const data = await apiRequest<SessionPicture>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}&raw=1`
    )
    if (!data) throw new Error('This file can not be shown')
    return data
}

/** a new folder (and its parents) of the Explorer (FL3); 409 when the name is taken */
const createSessionFolder = async (sessionId: string, path: string): Promise<{ path: string }> => {
    const data = await apiRequest<{ path: string }>(`/session/${sessionId}/folder`, {
        method: 'POST',
        body: JSON.stringify({ path }),
    })
    return data || { path }
}

/** deletes a folder and everything in it (FL3) */
const deleteSessionFolder = async (sessionId: string, path: string): Promise<{ path: string }> => {
    const data = await apiRequest<{ path: string }>(
        `/session/${sessionId}/folder?path=${encodeURIComponent(path)}`,
        { method: 'DELETE' }
    )
    return data || { path }
}

/** one problem of the project's own checks (LS2) */
export interface SessionCheckProblem {
    path: string
    line: number
    column: number
    severity: 'error' | 'warning'
    message: string
    source: 'tsc' | 'eslint' | 'ruff' | 'go vet'
    code: string | null
}

export interface SessionCheck {
    problems: SessionCheckProblem[]
    /** the checks that ran; empty when the project has none */
    ran: string[]
    truncated: boolean
    durationMs: number
}

/** runs the project's typecheck and lint in the machine (LS2); 409 while one runs */
const checkSession = async (sessionId: string): Promise<SessionCheck> => {
    const data = await apiRequest<SessionCheck>(`/session/${sessionId}/check`, {
        method: 'POST',
        body: JSON.stringify({}),
    })
    return data || { problems: [], ran: [], truncated: false, durationMs: 0 }
}

/** the text formatted by the project's formatter (LS4); the file is not written */
const formatSessionFile = async (
    sessionId: string,
    path: string,
    content: string
): Promise<{ path: string; content: string; formatter: string }> => {
    const data = await apiRequest<{ path: string; content: string; formatter: string }>(
        `/session/${sessionId}/file/format`,
        { method: 'POST', body: JSON.stringify({ path, content }) }
    )
    if (!data) throw new Error('Could not format the file.')
    return data
}

export const sessionFilesAPI = {
    getSessionFile,
    listSessionFiles,
    saveSessionFile,
    createSessionFile,
    deleteSessionFile,
    renameSessionFile,
    searchSessionFiles,
    replaceInSessionFiles,
    getSessionPicture,
    createSessionFolder,
    deleteSessionFolder,
    checkSession,
    formatSessionFile,
}
