export type ListArtifacts = {
    userId: string
    sessionId: string
}

export type GetArtifactContent = {
    userId: string
    sessionId: string
    artifactId: string
}

/** the bytes of an artifact and how the API sends them */
export type ArtifactContent = {
    name: string
    /** the type the response carries, never one a browser runs (see servedContentType) */
    contentType: string
    body: Uint8Array
}

export type RemoveArtifact = {
    userId: string
    sessionId: string
    artifactId: string
}

export type DeleteSessionArtifacts = {
    sessionIds: string[]
}

export type ContentDisposition = {
    name: string
    download: boolean
}

export type ByteRangeOf = {
    /** the Range header, if any */
    header: string | undefined
    size: number
}

/** inclusive byte offsets */
export type ByteRange = {
    start: number
    end: number
}
