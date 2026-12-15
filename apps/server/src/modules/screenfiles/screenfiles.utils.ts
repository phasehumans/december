import type { DownloadFile } from './screenfiles.types'

/** the Downloads folder of the sandbox user (task D's template) */
export const DOWNLOADS_DIR = '/home/user/Downloads'

/** the Downloads list shows at most this many files, newest first */
export const DOWNLOADS_MAX_FILES = 100

/** a download streams through the server; bigger files go through share_file */
export const DOWNLOAD_MAX_MB = 200
export const DOWNLOAD_MAX_BYTES = DOWNLOAD_MAX_MB * 1024 * 1024

/** a plain file name: no folder part, no `..`, no control characters, not hidden */
export const isSafeDownloadName = (name: string): boolean =>
    name.length > 0 &&
    name.length <= 255 &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('..') &&
    !name.startsWith('.') &&
    !/\p{Cc}/u.test(name)

/**
 * The regular files of $DIR (no folders, no links, no hidden files, no Chromium partial
 * downloads), newest first: `<mtime>\t<size>\t<name>` each ending in a zero byte, so any
 * name is read right. A Downloads folder that is a link lists nothing.
 */
export const LIST_DOWNLOADS_SCRIPT = `if [ ! -d "$DIR" ] || [ -L "$DIR" ]; then exit 0; fi
find "$DIR" -mindepth 1 -maxdepth 1 -type f ! -name '.*' ! -name '*.crdownload' -printf '%T@\\t%s\\t%f\\0' 2>/dev/null | LC_ALL=C sort -z -r -g | head -z -n ${DOWNLOADS_MAX_FILES * 2}`

/** DECEMBER_FILE:<size> when $DIR/$NAME is a regular file and no link is on the way */
export const CHECK_DOWNLOAD_SCRIPT = `p="$DIR/$NAME"
if [ -L "$DIR" ] || [ -L "$p" ] || [ ! -f "$p" ]; then echo DECEMBER_NOT_FILE; exit 0; fi
printf 'DECEMBER_FILE:%s\\n' "$(stat -c %s -- "$p")"`

/** the size from the check script, or null when the name is not a plain file */
export const parseCheckedSize = (stdout: string): number | null => {
    const match = stdout.match(/DECEMBER_FILE:(\d+)/)
    if (!match?.[1]) return null
    const size = Number(match[1])
    return Number.isSafeInteger(size) ? size : null
}

export const parseDownloadsOutput = (stdout: string): DownloadFile[] => {
    const files: DownloadFile[] = []
    for (const entry of stdout.split('\0')) {
        if (files.length >= DOWNLOADS_MAX_FILES) break
        const [mtime, size, ...rest] = entry.replace(/^\n+/, '').split('\t')
        const name = rest.join('\t')
        const seconds = Number(mtime)
        const sizeBytes = Number(size)
        if (!name || !isSafeDownloadName(name)) continue
        if (!Number.isFinite(seconds) || !Number.isSafeInteger(sizeBytes)) continue
        files.push({ name, sizeBytes, modifiedAt: new Date(seconds * 1000).toISOString() })
    }
    return files
}

/** `attachment`, with an ASCII name and the full name in filename* */
export const attachmentDisposition = (name: string): string => {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}
