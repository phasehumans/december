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

export const sessionFilesAPI = { getSessionFile, listSessionFiles, saveSessionFile }
