import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync, inflateRawSync } from 'node:zlib'

import { findTools } from '@december/agent'

import { getConfigDir } from '../config'

/**
 * ripgrep for a computer that has none. The package does not carry it, as each system needs
 * its own file. The first start without rg downloads the official release in the background,
 * checks it against the checksum below and keeps it in the config folder. Until then, and
 * when the download fails, the search uses git grep.
 */
const VERSION = '16.0.0'
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000

/** the release file for each system, with its sha256. Change both with VERSION */
export const RIPGREP_FILES: Record<string, { target: string; sha256: string }> = {
    'darwin-arm64': {
        target: 'aarch64-apple-darwin.tar.gz',
        sha256: '5a145656d5067144001bfce6648767fd3254599aa736f1ffdb7fb907760b8ca1',
    },
    'darwin-x64': {
        target: 'x86_64-apple-darwin.tar.gz',
        sha256: 'aa9183b0e0bfac03c5818895ad18b75001c402d230063898abfe5a58cd413caa',
    },
    // musl: one file that runs on every Linux
    'linux-arm64': {
        target: 'aarch64-unknown-linux-musl.tar.gz',
        sha256: '374f1886be881e8e8683d7107278f7af1b6017fda75eb97de71f5783f42b0110',
    },
    'linux-x64': {
        target: 'x86_64-unknown-linux-musl.tar.gz',
        sha256: '54268ab4643c00a290a29b0086066d64b3f56236dd805ec64629a86f9bd29fd0',
    },
    'win32-arm64': {
        target: 'aarch64-pc-windows-msvc.zip',
        sha256: '3302ede09745d33ca2b287bf3c6434c54cb35c3b408a7d3a265939961add5a1a',
    },
    'win32-x64': {
        target: 'x86_64-pc-windows-msvc.zip',
        sha256: 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931',
    },
}

const isProgram = (name: string) => /(^|\/)rg(\.exe)?$/.test(name)

/** rg in a tar: blocks of 512 bytes, a header with name and size before each file */
const findInTar = (tar: Buffer): Buffer | undefined => {
    let at = 0
    while (at + 512 <= tar.length && tar[at] !== 0) {
        const name = tar.toString('utf8', at, at + 100).replace(/\0.*$/s, '')
        const size = parseInt(tar.toString('latin1', at + 124, at + 136), 8) || 0
        const isFile = tar[at + 156] === 0x30 || tar[at + 156] === 0
        if (isFile && isProgram(name)) return tar.subarray(at + 512, at + 512 + size)
        at += 512 + Math.ceil(size / 512) * 512
    }
    return undefined
}

/** rg.exe in a zip: the list at the end names each file and where it starts */
const findInZip = (zip: Buffer): Buffer | undefined => {
    const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
    if (end === -1) return undefined
    let at = zip.readUInt32LE(end + 16)
    while (at + 46 <= end && zip.readUInt32LE(at) === 0x02014b50) {
        const nameLength = zip.readUInt16LE(at + 28)
        const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
        if (isProgram(name)) {
            const local = zip.readUInt32LE(at + 42)
            const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
            const data = zip.subarray(start, start + zip.readUInt32LE(at + 20))
            return zip.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)
        }
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    }
    return undefined
}

export const extractRipgrep = (archive: Buffer, target: string): Buffer => {
    const program = target.endsWith('.zip') ? findInZip(archive) : findInTar(gunzipSync(archive))
    if (!program) throw new Error('the ripgrep release file has no rg in it')
    return program
}

export interface InstallRipgrepOptions {
    folder: string
    system?: string
    download?: (url: string) => Promise<Buffer>
}

const downloadFile = async (url: string): Promise<Buffer> => {
    const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`download failed with status ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
}

const programName = (system: string) => (system.startsWith('win32') ? 'rg.exe' : 'rg')

/** downloads, checks and saves rg in `folder`; false when there is no file for this system */
export async function installRipgrep(options: InstallRipgrepOptions): Promise<boolean> {
    const { folder, system = `${process.platform}-${process.arch}` } = options
    const { download = downloadFile } = options
    const file = RIPGREP_FILES[system]
    if (!file) return false

    const archive = await download(
        `https://github.com/BurntSushi/ripgrep/releases/download/${VERSION}/ripgrep-${VERSION}-${file.target}`
    )
    if (createHash('sha256').update(archive).digest('hex') !== file.sha256) {
        throw new Error('the ripgrep download has a wrong checksum')
    }

    fs.mkdirSync(folder, { recursive: true })
    // two December windows can start at the same time: each writes its own file first. The
    // name ends like the program, because Windows runs only .exe files
    const part = path.join(folder, `${process.pid}-${programName(system)}`)
    try {
        fs.writeFileSync(part, extractRipgrep(archive, file.target), { mode: 0o755 })
        if (system === `${process.platform}-${process.arch}`) {
            await new Promise<void>((resolve, reject) => {
                execFile(part, ['--version'], (error) => (error ? reject(error) : resolve()))
            })
        }
        fs.renameSync(part, path.join(folder, programName(system)))
    } finally {
        fs.rmSync(part, { force: true })
    }
    return true
}

const ripgrepFolder = () => path.join(getConfigDir(), 'bin', `ripgrep-${VERSION}`)

/** the folders of other ripgrep versions: an update changed VERSION, and only one is used */
const removeOtherVersions = (folder: string) => {
    const bin = path.dirname(folder)
    for (const name of fs.readdirSync(bin)) {
        if (!name.startsWith('ripgrep-') || name === path.basename(folder)) continue
        try {
            fs.rmSync(path.join(bin, name), { recursive: true, force: true })
        } catch {
            // Intentionally swallowed: another December window can have the old file open
        }
    }
}

/**
 * The ripgrep step of the curl and PowerShell installs (`december doctor --ripgrep`). The
 * installer runs it after each install and each update, so the first start needs no
 * download. It returns one line for the installer and throws when the download fails: the
 * first start then tries again.
 */
export async function installRipgrepNow(
    options: { install?: typeof installRipgrep } = {}
): Promise<string> {
    const { install = installRipgrep } = options
    if (findTools(['rg']).length > 0) return 'ripgrep found on your PATH'

    const folder = ripgrepFolder()
    const system = `${process.platform}-${process.arch}`
    if (!fs.existsSync(path.join(folder, programName(system)))) {
        // a CI machine is new each time and would download it on every install
        if (process.env.CI) return 'ripgrep is not downloaded on a CI machine'
        if (!(await install({ folder }))) return `ripgrep has no file for ${system}`
    }
    removeOtherVersions(folder)
    return `ripgrep ${VERSION} is ready`
}

const addToPath = (folder: string) => {
    const current = process.env.PATH ?? ''
    if (current.split(path.delimiter).includes(folder)) return
    // at the end: an rg that the user installs later comes first
    process.env.PATH = current ? `${current}${path.delimiter}${folder}` : folder
}

/**
 * Makes rg available to December and to the commands of the agent. Call it before the
 * harness is made, which reads the tools on PATH. A download runs in the background and
 * `onInstalled` is called at its end; the prompt names rg from the next start on.
 */
export function setupRipgrep(options: {
    onInstalled: () => void
    install?: typeof installRipgrep
}): Promise<void> {
    const { onInstalled, install = installRipgrep } = options
    if (findTools(['rg']).length > 0) return Promise.resolve()

    const folder = ripgrepFolder()
    const system = `${process.platform}-${process.arch}`
    if (fs.existsSync(path.join(folder, programName(system)))) {
        addToPath(folder)
        return Promise.resolve()
    }
    // a CI machine is new each time and would download it on every run
    if (process.env.CI || process.env.NODE_ENV === 'test') return Promise.resolve()

    return install({ folder })
        .then((installed) => {
            if (!installed) return
            addToPath(folder)
            onInstalled()
        })
        .catch(() => {
            // Intentionally swallowed: offline or blocked. git grep is used, and the next
            // start tries again
        })
}
