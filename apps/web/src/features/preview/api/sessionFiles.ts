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

/** some lines of a workspace file (#659); fewer than asked for when the file ends first */
export interface SessionFileLines {
    path: string
    /** the first line asked for, 1-based */
    from: number
    lines: string[]
    /** the lines of the whole file */
    lineCount: number
    binary: boolean
}

export interface SessionFileList {
    /** paths relative to /workspace, sorted: git's files, then the ignored ones */
    files: string[]
    /** the paths of `files` that .gitignore leaves out (.env, dist/): greyed in the Explorer */
    ignored?: string[]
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

/**
 * the lines `from` to `to` of one file (1-based, both ends included, 500 at most). a paused
 * machine is not woken: the server refuses
 */
const getSessionFileLines = async (
    sessionId: string,
    path: string,
    from: number,
    to: number
): Promise<SessionFileLines> => {
    const data = await apiRequest<SessionFileLines>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}&from=${from}&to=${to}`
    )
    if (!data) throw new Error('no lines came back')
    return data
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

/** a new file ("Put back" in the Editor); refused (409) when the path is taken */
const createSessionFile = async (
    sessionId: string,
    path: string,
    content: string,
    executable = false
): Promise<{ path: string; size: number }> => {
    const data = await apiRequest<{ path: string; size: number }>(`/session/${sessionId}/file`, {
        method: 'PUT',
        body: JSON.stringify({ path, content, create: true, ...(executable && { executable }) }),
    })
    return data || { path, size: content.length }
}

/** deletes one file of the session workspace ("Undo changes" of a new file). needs a running machine */
const deleteSessionFile = async (sessionId: string, path: string): Promise<{ path: string }> => {
    const data = await apiRequest<{ path: string }>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}`,
        { method: 'DELETE' }
    )
    return data || { path }
}

/** a picture of the workspace as base64 (FL1); 400 when not a picture, 413 over 5 MB */
const getSessionPicture = async (sessionId: string, path: string): Promise<SessionPicture> => {
    const data = await apiRequest<SessionPicture>(
        `/session/${sessionId}/file?path=${encodeURIComponent(path)}&raw=1`
    )
    if (!data) throw new Error('This file can not be shown')
    return data
}

export const sessionFilesAPI = {
    getSessionFile,
    getSessionFileLines,
    listSessionFiles,
    saveSessionFile,
    createSessionFile,
    deleteSessionFile,
    getSessionPicture,
}
