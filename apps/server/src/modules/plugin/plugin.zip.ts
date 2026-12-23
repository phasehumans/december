import { inflateRawSync } from 'node:zlib'

import { AppError } from '../../shared/appError'

import { MAX_PLUGIN_BYTES, MAX_PLUGIN_FILES, MAX_PLUGIN_FILE_BYTES } from './plugin.utils'

import type { PluginFile } from './plugin.types'

// reads an uploaded plugin .zip in memory. nothing is written to disk and nothing in it is
// run. sizes in a zip are only claims, so each file is unzipped with a hard limit

export const MAX_ZIP_BYTES = 5 * 1024 * 1024
/** counts folders and the left out files too (.git, __MACOSX) */
const MAX_ZIP_ENTRIES = 5000

const END_SIGNATURE = 0x06054b50
const ENTRY_SIGNATURE = 0x02014b50
const FILE_SIGNATURE = 0x04034b50
const END_BYTES = 22
const MAX_COMMENT_BYTES = 0xffff

const TYPE_MASK = 0o170000
const TYPE_FILE = 0o100000
const TYPE_FOLDER = 0o040000

const badZip = () => new AppError('The .zip could not be read.', 422)

const findEnd = (zip: Buffer): number => {
    const first = Math.max(0, zip.length - END_BYTES - MAX_COMMENT_BYTES)
    for (let at = zip.length - END_BYTES; at >= first; at -= 1) {
        if (
            zip.readUInt32LE(at) === END_SIGNATURE &&
            at + END_BYTES + zip.readUInt16LE(at + 20) === zip.length
        ) {
            return at
        }
    }
    throw badZip()
}

/** the parts of a path; a path that leaves the folder is refused */
const safeParts = (name: string): string[] => {
    // some windows tools write "\" between folders
    const path = name.replace(/\\/g, '/')
    const parts = path.split('/').filter((part) => part.length > 0 && part !== '.')
    if (path.startsWith('/') || path.includes('\0') || parts.includes('..')) {
        throw new AppError('The .zip has a path that leaves its folder.', 400)
    }
    return parts
}

/** version control data and what macos adds to a zip */
const isLeftOut = (parts: string[]) =>
    parts.includes('.git') || parts[0] === '__MACOSX' || parts.at(-1) === '.DS_Store'

const unzipFile = (data: {
    zip: Buffer
    offset: number
    method: number
    packedSize: number
    size: number
    limit: number
}): Buffer => {
    const { zip, offset, method, packedSize, size, limit } = data
    if (zip.readUInt32LE(offset) !== FILE_SIGNATURE) throw badZip()
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
    if (start + packedSize > zip.length) throw badZip()
    const packed = zip.subarray(start, start + packedSize)
    let content: Buffer
    if (method === 0) content = Buffer.from(packed)
    else if (method === 8) {
        content = inflateRawSync(packed, { maxOutputLength: Math.max(1, Math.min(size, limit)) })
    } else throw new AppError('The .zip uses a compression that is not supported.', 422)
    if (content.length !== size) throw badZip()
    return content
}

const readEntries = (zip: Buffer): PluginFile[] => {
    const end = findEnd(zip)
    const count = zip.readUInt16LE(end + 10)
    if (count > MAX_ZIP_ENTRIES) throw new AppError('The .zip has too many files.', 413)

    const files = new Map<string, PluginFile>()
    let at = zip.readUInt32LE(end + 16)
    let total = 0
    for (let index = 0; index < count; index += 1) {
        if (zip.readUInt32LE(at) !== ENTRY_SIGNATURE) throw badZip()
        const system = zip.readUInt8(at + 5)
        const flags = zip.readUInt16LE(at + 8)
        const method = zip.readUInt16LE(at + 10)
        const packedSize = zip.readUInt32LE(at + 20)
        const size = zip.readUInt32LE(at + 24)
        const nameLength = zip.readUInt16LE(at + 28)
        const attributes = zip.readUInt32LE(at + 38)
        const offset = zip.readUInt32LE(at + 42)
        const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8')
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)

        const parts = safeParts(name)
        // only unix (3) and macos (19) zips carry a file mode
        const mode = system === 3 || system === 19 ? attributes >>> 16 : 0
        const type = mode & TYPE_MASK
        if (parts.length === 0 || /[\\/]$/.test(name) || type === TYPE_FOLDER) continue
        if (isLeftOut(parts)) continue
        const path = parts.join('/')
        if (type !== 0 && type !== TYPE_FILE) {
            throw new AppError(`${path.slice(0, 200)} is a link. Links are not supported.`, 400)
        }
        if (flags & 1) throw new AppError('The .zip has a password. Upload one without.', 400)
        if (files.has(path)) throw badZip()
        if (files.size >= MAX_PLUGIN_FILES) {
            throw new AppError(`The plugin has more than ${MAX_PLUGIN_FILES} files.`, 413)
        }
        if (size > MAX_PLUGIN_FILE_BYTES) {
            throw new AppError(
                `${path.slice(0, 200)} is over 1 MB. The plugin is too big to install.`,
                413
            )
        }
        total += size
        if (total > MAX_PLUGIN_BYTES) throw new AppError('The plugin is over 3 MB.', 413)
        files.set(path, {
            path,
            mode: mode & 0o777 || 0o644,
            data: unzipFile({
                zip,
                offset,
                method,
                packedSize,
                size,
                limit: MAX_PLUGIN_FILE_BYTES,
            }),
        })
    }
    return [...files.values()]
}

/** a folder name of the plugin format itself is never the folder around the plugin */
const FORMAT_FOLDERS = new Set(['skills', '.claude-plugin', '.december-plugin'])

/**
 * The files of an uploaded plugin. A zip of a folder has that folder around every file: it
 * is taken off, and `folder` is its name.
 */
export const readPluginZip = (zip: Buffer): { files: PluginFile[]; folder: string | null } => {
    let files: PluginFile[]
    try {
        files = readEntries(zip)
    } catch (error) {
        if (error instanceof AppError) throw error
        // a read past the end, or data that does not unzip to the size it claims
        throw badZip()
    }
    if (files.length === 0) throw new AppError('The .zip is empty.', 400)
    const folder = files[0]?.path.split('/')[0] ?? ''
    const isWrapped = files.every((file) => file.path.startsWith(`${folder}/`))
    if (!isWrapped || FORMAT_FOLDERS.has(folder)) return { files, folder: null }
    return {
        files: files.map((file) => ({ ...file, path: file.path.slice(folder.length + 1) })),
        folder,
    }
}
