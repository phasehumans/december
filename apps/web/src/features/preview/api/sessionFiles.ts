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

/** fixed text in the files of the session workspace (the Search view). needs a running machine */
const searchSessionFiles = async (
    sessionId: string,
    query: string,
    matchCase: boolean
): Promise<SessionFileSearch> => {
    const params = new URLSearchParams({ q: query, case: matchCase ? '1' : '0' })
    const data = await apiRequest<SessionFileSearch>(
        `/session/${sessionId}/files/search?${params.toString()}`
    )
    return data || { matches: [], truncated: false }
}

export const sessionFilesAPI = {
    getSessionFile,
    listSessionFiles,
    saveSessionFile,
    createSessionFile,
    deleteSessionFile,
    renameSessionFile,
    searchSessionFiles,
}
