import type { SessionArtifactView } from '@december/shared/attachments'

import { sessionPath } from '@/features/sessions/lib/sessionLinks'

/**
 * How the Artifacts tab shows one artifact. HTML runs only in a sandboxed frame with no
 * scripts, SVG only as a picture: neither is ever put in the page as markup.
 */
export type ArtifactViewer =
    | 'image'
    | 'svg'
    | 'markdown'
    | 'csv'
    | 'pdf'
    | 'html'
    | 'text'
    | 'download'

const extensionOf = (name: string): string => {
    const dot = name.lastIndexOf('.')
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const TEXT_EXTENSIONS = new Set(['txt', 'log', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'tsv'])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

export const artifactViewer = (
    artifact: Pick<SessionArtifactView, 'name' | 'contentType'>
): ArtifactViewer => {
    const type = artifact.contentType.toLowerCase().split(';')[0]!.trim()
    const ext = extensionOf(artifact.name)
    if (type === 'image/svg+xml' || ext === 'svg') return 'svg'
    if (type.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return 'image'
    if (type === 'text/markdown' || ext === 'md' || ext === 'markdown') return 'markdown'
    if (type === 'text/csv' || ext === 'csv') return 'csv'
    if (type === 'application/pdf' || ext === 'pdf') return 'pdf'
    if (type === 'text/html' || ext === 'html' || ext === 'htm') return 'html'
    if (type.startsWith('text/') || type === 'application/json' || TEXT_EXTENSIONS.has(ext)) {
        return 'text'
    }
    return 'download'
}

/** the real type of a picture: the server sends svg as plain text */
export const imageTypeOf = (artifact: Pick<SessionArtifactView, 'name' | 'contentType'>) =>
    artifactViewer(artifact) === 'svg' ? 'image/svg+xml' : artifact.contentType

/** the short label on the thumbnail of a file with no picture: "md", "csv", "pdf" */
export const artifactExtensionLabel = (name: string): string => {
    const ext = extensionOf(name)
    return ext && ext.length <= 4 ? ext : 'file'
}

export const formatArtifactSize = (bytes: number): string =>
    bytes < 1024
        ? `${bytes} B`
        : bytes < 1024 * 1024
          ? `${(bytes / 1024).toFixed(1)} KB`
          : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** the grey kind under a row's name: "Screenshot", "File · 1.2 KB" */
export const artifactKindText = (artifact: Pick<SessionArtifactView, 'kind' | 'sizeBytes'>) =>
    artifact.kind === 'screenshot'
        ? 'Screenshot'
        : `File · ${formatArtifactSize(artifact.sizeBytes)}`

/**
 * The artifact a chat row asks for: by id when the chat knows it, else the newest with
 * that name (the list is newest first).
 */
export const findRequestedArtifact = (
    artifacts: SessionArtifactView[],
    request: { artifactId?: string; name?: string }
): SessionArtifactView | null => {
    if (request.artifactId) {
        const byId = artifacts.find((artifact) => artifact.id === request.artifactId)
        if (byId) return byId
    }
    if (!request.name) return null
    return artifacts.find((artifact) => artifact.name === request.name) ?? null
}

/** the app link that opens the session with the Artifacts tab on one artifact */
export const artifactLink = (sessionId: string, artifactId: string): string =>
    `${window.location.origin}${sessionPath(sessionId)}?tab=artifacts&artifact=${encodeURIComponent(artifactId)}`

/**
 * what a session link asks the Artifacts tab for: null when it does not name the tab, an
 * empty target for the tab alone
 */
export const artifactTargetOfSearch = (search: string): { artifactId?: string } | null => {
    const params = new URLSearchParams(search)
    if (params.get('tab') !== 'artifacts') return null
    const artifactId = params.get('artifact')?.trim()
    return artifactId ? { artifactId } : {}
}

export const CSV_MAX_ROWS = 500

/** a plain CSV parse: commas, quoted fields with "" and line breaks inside quotes */
export const parseCsv = (text: string, maxRows = CSV_MAX_ROWS): string[][] => {
    const rows: string[][] = []
    let row: string[] = []
    let field = ''
    let quoted = false
    let i = 0
    const endRow = () => {
        row.push(field)
        rows.push(row)
        row = []
        field = ''
    }
    while (i < text.length && rows.length < maxRows) {
        const char = text[i]!
        if (quoted) {
            if (char === '"') {
                if (text[i + 1] === '"') {
                    field += '"'
                    i += 2
                    continue
                }
                quoted = false
            } else {
                field += char
            }
            i += 1
            continue
        }
        if (char === '"' && field === '') {
            quoted = true
        } else if (char === ',') {
            row.push(field)
            field = ''
        } else if (char === '\n' || char === '\r') {
            endRow()
            if (char === '\r' && text[i + 1] === '\n') i += 1
        } else {
            field += char
        }
        i += 1
    }
    if (rows.length < maxRows && (field !== '' || row.length > 0)) endRow()
    return rows
}

/** the start of a long text: a 20 MB log in one pre stops the page */
export const TEXT_MAX_CHARS = 500_000
