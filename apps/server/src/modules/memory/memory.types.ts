/** what December remembers in every session (connections, memory tab) */

export type UserRef = {
    userId: string
}

export type SetMemoryEnabled = {
    userId: string
    enabled: boolean
}

export type AddMemory = {
    userId: string
    content: string
}

export type AddNote = {
    userId: string
    content: string
    sessionTitle: string | null
}

export type UpdateNote = {
    userId: string
    id: string
    content: string
}

export type UpdateMemory = {
    userId: string
    id: string
    content?: string
    enabled?: boolean
}

export type MemoryRef = {
    userId: string
    id: string
}

/** user: written on the memory tab (or an old rule); agent: saved by a session */
export type MemorySource = 'user' | 'agent'

export type StoredMemory = {
    id: string
    content: string
    source: string
    enabled: boolean
    sessionId: string | null
    sessionTitle: string | null
    createdAt: Date
    updatedAt: Date
}

export type MemoryChange = {
    content?: string
    enabled?: boolean
}
