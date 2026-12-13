import type { ContentDisposition } from './artifact.types'

/** every artifact of a session is under the session prefix, so a session wipe removes it */
export const artifactPrefix = (sessionId: string) => `sessions/${sessionId}/artifacts/`

// the types sent as they are stored. text gets a charset, so the bytes read as UTF-8
const SERVED_AS_STORED: Record<string, string> = {
    'image/png': 'image/png',
    'image/jpeg': 'image/jpeg',
    'image/gif': 'image/gif',
    'image/webp': 'image/webp',
    'application/pdf': 'application/pdf',
    'application/json': 'application/json; charset=utf-8',
    'text/plain': 'text/plain; charset=utf-8',
    'text/markdown': 'text/markdown; charset=utf-8',
    'text/csv': 'text/csv; charset=utf-8',
}

const PLAIN_TEXT = 'text/plain; charset=utf-8'

/**
 * The Content-Type of an artifact response. HTML and SVG come from the agent, so they are
 * sent as plain text: they never run on the API origin (the web shows them in a sandboxed
 * frame or as an image). A type not in the list goes out as bytes to save.
 */
export const servedContentType = (stored: string): string => {
    const base = stored.split(';')[0]!.trim().toLowerCase()
    if (SERVED_AS_STORED[base]) return SERVED_AS_STORED[base]
    if (base === 'text/html' || base === 'image/svg+xml' || base.startsWith('text/')) {
        return PLAIN_TEXT
    }
    return 'application/octet-stream'
}

/** `inline` or `attachment`, with the name; a name with other than ASCII adds filename* */
export const contentDisposition = (data: ContentDisposition): string => {
    const { name, download } = data
    const type = download ? 'attachment' : 'inline'
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    if (ascii === name) return `${type}; filename="${name}"`
    return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}
