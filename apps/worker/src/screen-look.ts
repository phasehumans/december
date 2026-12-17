import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { LOOK_NUMBER_PATH } from './screen-machine'
import { shellQuote } from './shell-quote'

/**
 * LG2-B: computers made before a change of the look get the new look. A session's computer
 * can live 30 days, and its desktop files (icons, the bar, the dock, the wallpaper) are
 * baked into the image it was made from. So when a screen starts, the worker reads the look
 * number on the computer's disk; when it is older than LOOK_NUMBER, the worker copies the
 * look files to the computer first, then the new number is on the disk. About 1 s, once
 * per change and computer.
 *
 * The look files are the folders of apps/worker/sandbox-template that the template copies
 * into the image (LOOK_SOURCES holds the same targets as template.ts). The worker reads
 * them from its own disk at run time: the worker image holds apps/worker whole.
 */

/**
 * The number of the look this worker ships.
 *
 * EVERY CHANGE OF THE LOOK MUST BUMP IT: any change to a file under LOOK_SOURCES
 * (sandbox-template/files/bin, icons, themes, applications, xdg, and assets). Add 1 here,
 * write the same number to sandbox-template/files/xdg/december/look, and set
 * LOOK_FILES_HASH to the value the unit test prints (screen-look.unit.test.ts fails until
 * all three agree). A computer with a lower number, or none, gets the files at its next
 * screen start.
 *
 * 2: the bar's left button says "December" and has no icon (LG1-D); the smallest screen is
 *    800 x 500 (ZM1-C, december-screen).
 */
export const LOOK_NUMBER = 2

/** sha256 of the look files this number stands for (see lookFilesHash) */
export const LOOK_FILES_HASH = 'd46305b4be2106440a4a67b1f426630388347b61d93f77ea0a68b1e7403ab8da'

/** the repo file that holds the number for new images (copied to LOOK_NUMBER_PATH) */
export const LOOK_NUMBER_FILE = 'files/xdg/december/look'

export interface LookSource {
    /** a folder of apps/worker/sandbox-template */
    from: string
    /** where template.ts copies it to on the computer */
    to: string
    /** the mode of its files (the template: 755 for bin, else readable by all) */
    mode: number
}

/** the same copies as template.ts (a unit test reads template.ts to keep them the same) */
export const LOOK_SOURCES: readonly LookSource[] = [
    { from: 'files/bin', to: '/usr/local/bin', mode: 0o755 },
    { from: 'files/icons/december', to: '/usr/share/icons/december', mode: 0o644 },
    { from: 'files/themes/december', to: '/usr/share/themes/december', mode: 0o644 },
    { from: 'files/applications', to: '/usr/share/applications', mode: 0o644 },
    { from: 'files/xdg', to: '/etc/xdg', mode: 0o644 },
    { from: 'assets', to: '/usr/share/backgrounds/december', mode: 0o644 },
]

export interface LookFile {
    /** the absolute path on the computer */
    path: string
    mode: number
    data: Buffer
}

const TEMPLATE_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../sandbox-template'
)

/** where the archive lands on the computer before it is unpacked */
export const LOOK_ARCHIVE_PATH = '/tmp/december-look.tgz'
const APPLY_TIMEOUT_MS = 30_000

/**
 * old number -> copy, same number -> nothing. A computer with no number was made before
 * the numbers: older than every look. One with a higher number got its look from a newer
 * worker (two versions run during a deploy): it is never taken back.
 */
export const needsLookRefresh = (data: { onComputer: number | null; shipped: number }): boolean => {
    const { onComputer, shipped } = data
    return onComputer === null || onComputer < shipped
}

/** every look file of the repo, sorted by its path on the computer (not the number file) */
export const readLookFiles = async (templateDir: string = TEMPLATE_DIR): Promise<LookFile[]> => {
    const files: LookFile[] = []
    for (const source of LOOK_SOURCES) {
        const root = path.join(templateDir, source.from)
        const entries = await readdir(root, { recursive: true, withFileTypes: true })
        for (const entry of entries) {
            if (!entry.isFile()) continue
            const full = path.join(entry.parentPath, entry.name)
            const relative = path.relative(root, full).split(path.sep).join('/')
            const target = `${source.to}/${relative}`
            if (target === LOOK_NUMBER_PATH) continue
            files.push({ path: target, mode: source.mode, data: await readFile(full) })
        }
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** one hash of every look file's path, mode and bytes: it changes when the look does */
export const lookFilesHash = (files: LookFile[]): string => {
    const hash = createHash('sha256')
    for (const file of files) {
        hash.update(`${file.path}\0${file.mode.toString(8)}\0${file.data.length}\0`)
        hash.update(file.data)
    }
    return hash.digest('hex')
}

const octal = (value: number, length: number) => value.toString(8).padStart(length - 1, '0') + '\0'

/** one ustar header (512 bytes) of a plain file owned by root */
const tarHeader = (file: LookFile, mtimeSeconds: number): Buffer => {
    const name = file.path.replace(/^\/+/, '')
    if (Buffer.byteLength(name) > 100) throw new Error(`look file path too long: ${name}`)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100, 'utf8')
    header.write(octal(file.mode, 8), 100, 8, 'ascii')
    header.write(octal(0, 8), 108, 8, 'ascii')
    header.write(octal(0, 8), 116, 8, 'ascii')
    header.write(octal(file.data.length, 12), 124, 12, 'ascii')
    header.write(octal(mtimeSeconds, 12), 136, 12, 'ascii')
    // the checksum is counted with its own field as 8 spaces
    header.write('        ', 148, 8, 'ascii')
    header.write('0', 156, 1, 'ascii')
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    header.write('root', 265, 32, 'ascii')
    header.write('root', 297, 32, 'ascii')
    let sum = 0
    for (const byte of header) sum += byte
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    return header
}

/**
 * The look as one .tar.gz with paths from `/`: the look files, then the number file LAST,
 * so a copy that stops half way leaves the old number and runs again at the next start.
 */
export const buildLookArchive = (data: {
    files: LookFile[]
    number: number
    /** the time the files get on the computer (ms) */
    now?: number
}): Buffer => {
    const { files, number, now = Date.now() } = data
    const mtime = Math.floor(now / 1000)
    const numberFile: LookFile = {
        path: LOOK_NUMBER_PATH,
        mode: 0o644,
        data: Buffer.from(`${number}\n`),
    }
    const parts: Buffer[] = []
    for (const file of [...files, numberFile]) {
        parts.push(tarHeader(file, mtime), file.data)
        const rest = file.data.length % 512
        if (rest) parts.push(Buffer.alloc(512 - rest))
    }
    parts.push(Buffer.alloc(1024))
    return gzipSync(Buffer.concat(parts))
}

/** the user's own copies of the settings the look ships: they would hide the new ones */
const userSettingsCopies = (files: LookFile[]): string[] => {
    const folder = '/etc/xdg/xfce4/xfconf/xfce-perchannel-xml/'
    return files
        .filter((file) => file.path.startsWith(folder) && file.path.endsWith('.xml'))
        .map(
            (file) =>
                `/home/user/.config/xfce4/xfconf/xfce-perchannel-xml/${file.path.slice(folder.length)}`
        )
}

/**
 * Unpacks the archive as root (the targets are the system's folders; `user` has sudo with
 * no password, as december-screen's iptables rule needs), then what the template does after
 * its copies: the icon cache and the app list. Last, what the user's home holds of the old
 * look: xfconf's own copies of the shipped settings (the settings service is stopped
 * first, so it does not write them back), and the app icons december-screen copied to
 * ~/Desktop once. The screen is off while this runs.
 */
export const lookApplyCommand = (files: LookFile[]): string => {
    const script = [
        'set -e',
        `tar -xzf ${LOOK_ARCHIVE_PATH} -C / --no-same-owner`,
        'gtk-update-icon-cache -f /usr/share/icons/december >/dev/null 2>&1 || true',
        'update-desktop-database /usr/share/applications >/dev/null 2>&1 || true',
        'pkill -u user -x xfconfd >/dev/null 2>&1 || true',
        ...userSettingsCopies(files).map((copy) => `rm -f ${shellQuote(copy)}`),
        'for app in chromium files terminal; do if [ -e "/home/user/Desktop/$app.desktop" ] && [ -e "/usr/share/applications/december-$app.desktop" ]; then install -o user -g user -m 755 "/usr/share/applications/december-$app.desktop" "/home/user/Desktop/$app.desktop"; fi; done',
        `rm -f ${LOOK_ARCHIVE_PATH}`,
    ].join('\n')
    return `sudo -n sh -c ${shellQuote(script)}`
}

/** the part of a sandbox the refresh uses: the E2B Sandbox, or a test double */
export interface LookSandbox {
    files?: {
        write: (
            path: string,
            data: ArrayBuffer,
            options?: Record<string, unknown>
        ) => Promise<unknown>
    }
    commands: {
        run: (command: string, options?: Record<string, unknown>) => Promise<any>
    }
}

export type LookRefreshResult = 'current' | 'copied' | 'unknown' | 'failed'

interface ShippedLook {
    files: LookFile[]
    archive: Buffer
}

let shipped: Promise<ShippedLook> | null = null
let templateDirOverride: string | null = null

/** the look of this worker, read from its disk once */
const shippedLook = (): Promise<ShippedLook> => {
    if (!shipped) {
        shipped = readLookFiles(templateDirOverride ?? TEMPLATE_DIR).then((files) => ({
            files,
            archive: buildLookArchive({ files, number: LOOK_NUMBER }),
        }))
        // a read that failed is tried again at the next screen start
        shipped.catch(() => {
            shipped = null
        })
    }
    return shipped
}

/**
 * Before a screen start: copies the look to a computer whose look number is older. Never
 * throws: a screen with the old look is better than no screen, and the old number on the
 * disk means the next start tries again.
 * - `current`: the same number (or a newer one): nothing is done
 * - `copied`: the files and the new number are on the computer
 * - `unknown`: the computer did not answer the look question: nothing is done
 * - `failed`: the copy did not work (logged)
 */
const refreshLook = async (data: {
    sessionId: string
    sandbox: LookSandbox
    /** the computer answered the look question */
    lookRead: boolean
    /** the number on its disk, null when it has none */
    onComputer: number | null
}): Promise<LookRefreshResult> => {
    const { sessionId, sandbox, lookRead, onComputer } = data
    if (!lookRead) return 'unknown'
    if (!needsLookRefresh({ onComputer, shipped: LOOK_NUMBER })) return 'current'
    const startedAt = Date.now()
    try {
        if (typeof sandbox.files?.write !== 'function') {
            throw new Error('this sandbox takes no files')
        }
        const { files, archive } = await shippedLook()
        const bytes = archive.buffer.slice(
            archive.byteOffset,
            archive.byteOffset + archive.byteLength
        ) as ArrayBuffer
        await sandbox.files.write(LOOK_ARCHIVE_PATH, bytes)
        await sandbox.commands.run(lookApplyCommand(files), { timeoutMs: APPLY_TIMEOUT_MS })
        console.log(
            `[Screen] new look ${LOOK_NUMBER} (was ${onComputer ?? 'none'}) on the computer of ${sessionId}: ${files.length} files, ${Date.now() - startedAt} ms`
        )
        return 'copied'
    } catch (error) {
        console.warn(
            `[Screen] could not copy look ${LOOK_NUMBER} to the computer of ${sessionId}:`,
            (error as Error)?.message || error
        )
        return 'failed'
    }
}

const setTemplateDirForTesting = (dir: string | null) => {
    templateDirOverride = dir
    shipped = null
}

export const ScreenLook = {
    refreshLook,
    setTemplateDirForTesting,
}
