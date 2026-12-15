import { apiRequest } from '@/shared/api/client'

// what December remembers in every session (connections, memory tab). server module: memory

export type ApiMemory = {
    id: string
    content: string
    /** agent: saved by a session (up to 500 characters); user: written by the user (16 KiB) */
    source: 'agent' | 'user'
    /** off: kept, but not put in the prompt */
    enabled: boolean
    sessionId: string | null
    sessionTitle: string | null
    createdAt: string
    updatedAt: string
}

export type MemoryList = {
    /** "Let December save memories": December saves and reads its own while this is on */
    enabled: boolean
    /** newest saved first */
    memories: ApiMemory[]
}

const memoryPath = (id: string) => `/connections/memory/${encodeURIComponent(id)}`

const listMemories = () => apiRequest<MemoryList>('/connections/memory')

const setMemoryEnabled = (enabled: boolean) =>
    apiRequest<{ enabled: boolean }>('/connections/memory/settings', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
    })

const addMemory = async (content: string) => {
    const data = await apiRequest<{ memory: ApiMemory }>('/connections/memory', {
        method: 'POST',
        body: JSON.stringify({ content }),
    })
    return data.memory
}

/** a new text, the switch, or both */
const updateMemory = async (id: string, change: { content?: string; enabled?: boolean }) => {
    const data = await apiRequest<{ memory: ApiMemory }>(memoryPath(id), {
        method: 'PATCH',
        body: JSON.stringify(change),
    })
    return data.memory
}

const deleteMemory = (id: string) =>
    apiRequest<{ deleted: boolean }>(memoryPath(id), { method: 'DELETE' })

const deleteAllMemories = () =>
    apiRequest<{ deleted: number }>('/connections/memory', { method: 'DELETE' })

export const memoryAPI = {
    listMemories,
    setMemoryEnabled,
    addMemory,
    updateMemory,
    deleteMemory,
    deleteAllMemories,
}
