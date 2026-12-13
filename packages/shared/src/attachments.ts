/**
 * Files sent with a prompt in December Cloud (#634). The web checks a file with these
 * rules before the upload, the server checks it again, and the worker uses the same safe
 * name for the path in the sandbox. This file has no imports, so the browser can load it.
 */

// a limit from the env (ATTACHMENT_MAX_FILES, ATTACHMENT_MAX_MB, ATTACHMENT_SESSION_MAX_MB).
// the web build writes the same keys in; a browser without them gets the default
const envLimit = (read: () => string | undefined, fallback: number): number => {
    let raw: string | undefined
    try {
        raw = read()
    } catch {
        // Intentionally swallowed: no process in a browser bundle that was built without the key
        raw = undefined
    }
    const value = Number(raw)
    return raw && Number.isInteger(value) && value > 0 ? value : fallback
}

const MB = 1024 * 1024

export const ATTACHMENT_MAX_FILES = envLimit(() => process.env.ATTACHMENT_MAX_FILES, 5)
/** one file, in MB and in bytes */
export const ATTACHMENT_MAX_MB = envLimit(() => process.env.ATTACHMENT_MAX_MB, 5)
export const ATTACHMENT_MAX_BYTES = ATTACHMENT_MAX_MB * MB
/** all files of one session together, in MB and in bytes */
export const ATTACHMENT_SESSION_MAX_MB = envLimit(() => process.env.ATTACHMENT_SESSION_MAX_MB, 50)
export const ATTACHMENT_SESSION_MAX_BYTES = ATTACHMENT_SESSION_MAX_MB * MB
const ATTACHMENT_NAME_MAX_LENGTH = 100

/**
 * Artifacts: what the agent shows the user in the Artifacts tab of a cloud session. The
 * same env keys as the attachment limits: ARTIFACT_MAX_MB, ARTIFACT_MAX_PER_SESSION,
 * ARTIFACT_MAX_SCREENSHOTS and ARTIFACT_MAX_RECORDINGS.
 */
/** one shared file, in MB and in bytes */
export const ARTIFACT_MAX_MB = envLimit(() => process.env.ARTIFACT_MAX_MB, 20)
export const ARTIFACT_MAX_BYTES = ARTIFACT_MAX_MB * MB
/** the files the agent may share in one session */
export const ARTIFACT_MAX_PER_SESSION = envLimit(() => process.env.ARTIFACT_MAX_PER_SESSION, 50)
/** the screenshots kept for one session */
export const ARTIFACT_MAX_SCREENSHOTS = envLimit(() => process.env.ARTIFACT_MAX_SCREENSHOTS, 30)
/** the screen recordings kept for one session (computer tool, DV3-B) */
export const ARTIFACT_MAX_RECORDINGS = envLimit(() => process.env.ARTIFACT_MAX_RECORDINGS, 10)

/** one artifact as the API lists it and the `ArtifactShared` agent event carries it */
export type SessionArtifactView = {
    id: string
    kind: 'screenshot' | 'file' | 'recording'
    name: string
    title: string | null
    contentType: string
    sizeBytes: number
    /** the sandbox path of a file, or the page URL of a screenshot */
    sourcePath: string | null
    /** ISO date */
    createdAt: string
}

/** a stored artifact row (the server and the worker read it with prisma) as the API shows it */
export const toSessionArtifactView = (row: {
    id: string
    kind: 'SCREENSHOT' | 'FILE' | 'RECORDING'
    name: string
    title: string | null
    contentType: string
    sizeBytes: number
    sourcePath: string | null
    createdAt: Date
}): SessionArtifactView => ({
    id: row.id,
    kind:
        row.kind === 'SCREENSHOT' ? 'screenshot' : row.kind === 'RECORDING' ? 'recording' : 'file',
    name: row.name,
    title: row.title,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    sourcePath: row.sourcePath,
    createdAt: row.createdAt.toISOString(),
})

export const ATTACHMENT_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'] as const

export const ATTACHMENT_TEXT_EXTENSIONS = [
    'txt',
    'md',
    'markdown',
    'json',
    'jsonl',
    'csv',
    'tsv',
    'log',
    'yaml',
    'yml',
    'toml',
    'xml',
    'html',
    'css',
    'scss',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'ts',
    'tsx',
    'py',
    'rb',
    'go',
    'rs',
    'java',
    'kt',
    'swift',
    'c',
    'h',
    'cpp',
    'hpp',
    'cs',
    'php',
    'sh',
    'sql',
    'graphql',
    'proto',
    'ini',
    'conf',
    'diff',
    'patch',
    'vue',
    'svelte',
] as const

export type AttachmentKind = 'image' | 'text'

/** why a file is refused; null when it can be sent */
export type AttachmentProblem = 'count' | 'type' | 'empty' | 'size'

/** what the server and the chat know about a stored file */
export type AttachmentInfo = {
    id: string
    name: string
    contentType: string
    sizeBytes: number
}

/** the value of the `accept` attribute of the file picker */
export const ATTACHMENT_ACCEPT = [...ATTACHMENT_IMAGE_EXTENSIONS, ...ATTACHMENT_TEXT_EXTENSIONS]
    .map((extension) => `.${extension}`)
    .join(',')

const getExtension = (name: string): string => {
    const dot = name.lastIndexOf('.')
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** image or text, from the extension of the name. null for a type that is not allowed */
export const getAttachmentKind = (name: string): AttachmentKind | null => {
    const extension = getExtension(name)
    if ((ATTACHMENT_IMAGE_EXTENSIONS as readonly string[]).includes(extension)) return 'image'
    if ((ATTACHMENT_TEXT_EXTENSIONS as readonly string[]).includes(extension)) return 'text'
    return null
}

/**
 * A file name that is safe as one path segment and inside a shell command: no path parts,
 * no control or direction characters, only letters, digits, dot, dash and underscore. It
 * never starts with a dot or a dash, and it is never empty.
 */
export const safeAttachmentName = (name: string): string => {
    const lastSegment = String(name ?? '')
        .split(/[\\/]/)
        .pop() as string
    const cleaned = lastSegment
        .normalize('NFC')
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .replace(/[^\p{L}\p{N}._-]+/gu, '_')
        .replace(/_+(?=\.)/g, '')
        .replace(/^[._-]+/, '')
        .replace(/[._]+$/, '')
    if (!cleaned) return 'file'
    if (cleaned.length <= ATTACHMENT_NAME_MAX_LENGTH) return cleaned

    const dot = cleaned.lastIndexOf('.')
    const extension = dot > 0 && cleaned.length - dot <= 16 ? cleaned.slice(dot) : ''
    return cleaned.slice(0, ATTACHMENT_NAME_MAX_LENGTH - extension.length) + extension
}

/** the check before a file joins the prompt. `count` is the number of files already there */
export const checkAttachment = (data: {
    name: string
    size: number
    count: number
}): AttachmentProblem | null => {
    const { name, size, count } = data
    if (count >= ATTACHMENT_MAX_FILES) return 'count'
    if (!getAttachmentKind(name)) return 'type'
    if (size <= 0) return 'empty'
    if (size > ATTACHMENT_MAX_BYTES) return 'size'
    return null
}

/** a file dropped on the Computer tab's screen goes to ~/Desktop in the sandbox (RC5-A) */
export const SCREEN_FILE_MAX_MB = 20
export const SCREEN_FILE_MAX_BYTES = SCREEN_FILE_MAX_MB * MB
