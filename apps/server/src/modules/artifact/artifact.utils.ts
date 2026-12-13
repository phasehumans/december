import type { ByteRange, ByteRangeOf, ContentDisposition } from './artifact.types'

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
    // screen recordings of the computer tool (DV3-B)
    'video/mp4': 'video/mp4',
    'video/webm': 'video/webm',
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

/**
 * One `Range: bytes=` range of a body this size (the <video> of a recording seeks with
 * them). Null to send the whole body: no header, another unit, or several ranges.
 * `unsatisfiable` (416) when the range starts past the end.
 */
export const parseByteRange = (data: ByteRangeOf): ByteRange | 'unsatisfiable' | null => {
    const { header, size } = data
    if (!header) return null
    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
    if (!match || (!match[1] && !match[2])) return null
    if (size === 0) return 'unsatisfiable'
    if (!match[1]) {
        // the last N bytes
        const suffix = Number(match[2])
        if (suffix === 0) return 'unsatisfiable'
        return { start: Math.max(0, size - suffix), end: size - 1 }
    }
    const start = Number(match[1])
    if (start >= size) return 'unsatisfiable'
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
    if (end < start) return null
    return { start, end }
}
