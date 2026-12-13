import type { DownloadFile, ScreenFileNotice, ScreenNoticeBlock } from './screenfiles.types'

/** the folders of the sandbox user the screen shows (task D's template) */
export const DESKTOP_DIR = '/home/user/Desktop'
export const DOWNLOADS_DIR = '/home/user/Downloads'

/** how many names a dropped file tries before it gives up: name, name-2 ... name-100 */
export const DESKTOP_NAME_TRIES = 100

/** the Downloads list shows at most this many files, newest first */
export const DOWNLOADS_MAX_FILES = 100

/** a download streams through the server; bigger files go through share_file */
export const DOWNLOAD_MAX_MB = 200
export const DOWNLOAD_MAX_BYTES = DOWNLOAD_MAX_MB * 1024 * 1024

const DOUBLE_EXTENSION = /\.tar\.[a-z0-9]{1,4}$/i

/** `report.pdf`, `report-2.pdf`, `report-3.pdf` ... the first free one is taken */
export const desktopNameCandidates = (name: string, tries = DESKTOP_NAME_TRIES): string[] => {
    const double = name.match(DOUBLE_EXTENSION)
    const dot = double ? (double.index ?? -1) : name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ''
    const names = [name]
    for (let n = 2; n <= tries; n++) names.push(`${stem}-${n}${extension}`)
    return names
}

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
 * Puts the uploaded bytes ($TMP, beside the Desktop) under the first free name of $NAMES
 * (one per line) in $DIR. `ln` fails when the name is taken, so nothing is overwritten,
 * not even by a file that appears meanwhile; `mv -n` is the way for a file system with no
 * hard links. Prints DECEMBER_SAVED:<name>, or DECEMBER_NO_NAME when every name is taken.
 */
export const PUT_ON_DESKTOP_SCRIPT = `mkdir -p -- "$DIR" || exit 1
while IFS= read -r name; do
    [ -n "$name" ] || continue
    target="$DIR/$name"
    if [ -e "$target" ] || [ -L "$target" ]; then continue; fi
    if ln -T -- "$TMP" "$target" 2>/dev/null; then
        rm -f -- "$TMP"
        printf 'DECEMBER_SAVED:%s\\n' "$name"
        exit 0
    fi
    if [ ! -e "$target" ] && [ ! -L "$target" ] && mv -n -T -- "$TMP" "$target" 2>/dev/null && [ ! -e "$TMP" ]; then
        printf 'DECEMBER_SAVED:%s\\n' "$name"
        exit 0
    fi
done <<DECEMBER_NAMES
$NAMES
DECEMBER_NAMES
rm -f -- "$TMP"
echo DECEMBER_NO_NAME`

/** removes the upload when the move did not finish */
export const REMOVE_TMP_SCRIPT = 'rm -f -- "$TMP"'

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

/** the name the move script took, or null */
export const parseSavedName = (stdout: string): string | null => {
    const match = stdout.match(/DECEMBER_SAVED:(.+)/)
    return match?.[1]?.trim() || null
}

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

/** the chat row: the web shows the block, the agent reads the content in its history */
export const screenFileNotice = (
    data: ScreenFileNotice
): { content: string; blocks: ScreenNoticeBlock[] } => {
    const { name, path } = data
    return {
        content: `The user put ${name} on the Desktop: ${path}`,
        blocks: [
            {
                type: 'notice',
                kind: 'screen_file',
                text: `You put ${name} on the Desktop`,
                path,
            },
        ],
    }
}
