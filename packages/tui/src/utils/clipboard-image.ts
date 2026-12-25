/**
 * Reads a picture from the clipboard for the prompt box. A terminal pastes text only, so the
 * picture is read with a program of the system and saved as a file. The prompt then gets a
 * mention of the file, and the agent opens it with view_image.
 *
 * - macOS: pngpaste when it is installed, else osascript
 * - Linux: wl-paste on Wayland, xclip on X11
 * - Windows and WSL: PowerShell
 *
 * The read never blocks the screen: every program runs apart from the app, with a time limit.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { sniffPictureKind } from '@december/shared'

/**
 * - picture: the picture is saved at `path`
 * - none: the clipboard has no picture (it is empty, or has text only)
 * - no-tool: the computer has no program for this; `message` is one line for the user
 * - timeout: the program did not answer in time
 */
export type ClipboardPicture =
    | { kind: 'picture'; path: string }
    | { kind: 'none' }
    | { kind: 'no-tool'; message: string }
    | { kind: 'timeout'; message: string }

export interface CommandResult {
    /** missing: the computer does not have the program */
    status: 'ok' | 'failed' | 'missing' | 'timeout'
    stdout: Buffer
}

export type RunCommand = (
    command: string,
    args: string[],
    timeoutMs: number
) => Promise<CommandResult>

export interface ReadClipboardPictureOptions {
    /** the folder for the saved picture; it is made when it is needed */
    dir: string
    run?: RunCommand
    platform?: NodeJS.Platform
    isWsl?: boolean
    env?: Record<string, string | undefined>
    /** the file name with no extension; tests pass a fixed one */
    name?: () => string
}

const READ_TIMEOUT_MS = 3000
/** PowerShell is slow to start: the first read of a session can take 6 seconds */
const WINDOWS_READ_TIMEOUT_MS = 10_000
/** a screenshot of a large screen, as base64 text from PowerShell */
const MAX_OUTPUT_BYTES = 96 * 1024 * 1024

const TIMEOUT_MESSAGE = 'The clipboard did not answer in time.'

const runCommand: RunCommand = (command, args, timeoutMs) =>
    new Promise((resolve) => {
        execFile(
            command,
            args,
            {
                timeout: timeoutMs,
                killSignal: 'SIGKILL',
                windowsHide: true,
                encoding: 'buffer',
                maxBuffer: MAX_OUTPUT_BYTES,
            },
            (error, stdout) => {
                const out = Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0)
                if (!error) return resolve({ status: 'ok', stdout: out })
                const failure = error as NodeJS.ErrnoException & { killed?: boolean }
                if (failure.code === 'ENOENT') return resolve({ status: 'missing', stdout: out })
                resolve({ status: failure.killed ? 'timeout' : 'failed', stdout: out })
            }
        )
    })

/** exit code 3: the clipboard has no picture. The PNG goes out as base64 text, so WSL needs no Windows path */
const POWERSHELL_READ = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$image = [System.Windows.Forms.Clipboard]::GetImage()',
    'if ($null -eq $image) { exit 3 }',
    '$stream = New-Object System.IO.MemoryStream',
    '$image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)',
    '[Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))',
].join('; ')

/** the picture types of the clipboard that the agent can open, best first */
const PICTURE_TYPES = [
    { type: 'image/png', extension: 'png' },
    { type: 'image/jpeg', extension: 'jpg' },
] as const

let pictureCount = 0
const nextName = (): string => String(++pictureCount)

const appleScriptText = (text: string): string => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** only the user of the session reads the pictures: the temp folder can be open to all */
const makeDir = (dir: string): void => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
}

/** saves the bytes when they are a picture */
const savePicture = (bytes: Buffer, file: string): ClipboardPicture => {
    if (sniffPictureKind(bytes) === null) return { kind: 'none' }
    makeDir(path.dirname(file))
    fs.writeFileSync(file, bytes, { mode: 0o600 })
    return { kind: 'picture', path: file }
}

/** the result for a file that a program of the system wrote */
const writtenPicture = (file: string): ClipboardPicture => {
    try {
        if (fs.statSync(file).size > 0) return { kind: 'picture', path: file }
        fs.rmSync(file, { force: true })
    } catch {
        // Intentionally swallowed: no file means that the clipboard had no picture
    }
    return { kind: 'none' }
}

type Reader = (run: RunCommand, base: string) => Promise<ClipboardPicture | 'missing'>

const readMac: Reader = async (run, base) => {
    const file = `${base}.png`
    makeDir(path.dirname(file))
    // pngpaste also turns a TIFF of the clipboard into a PNG
    const pasted = await run('pngpaste', [file], READ_TIMEOUT_MS)
    if (pasted.status === 'timeout') return { kind: 'timeout', message: TIMEOUT_MESSAGE }
    if (pasted.status !== 'missing') return writtenPicture(file)

    const script = [
        'set png to (the clipboard as «class PNGf»)',
        `set f to open for access POSIX file "${appleScriptText(file)}" with write permission`,
        'write png to f',
        'close access f',
    ]
    const result = await run(
        'osascript',
        script.flatMap((line) => ['-e', line]),
        READ_TIMEOUT_MS
    )
    if (result.status === 'missing') return 'missing'
    if (result.status === 'timeout') return { kind: 'timeout', message: TIMEOUT_MESSAGE }
    // a clipboard with no picture is an error of the script
    return result.status === 'ok' ? writtenPicture(file) : { kind: 'none' }
}

/** a program that lists the types of the clipboard, then prints one of them */
const readByType = async (
    run: RunCommand,
    base: string,
    command: string,
    listArgs: string[],
    readArgs: (type: string) => string[]
): Promise<ClipboardPicture | 'missing'> => {
    const listed = await run(command, listArgs, READ_TIMEOUT_MS)
    if (listed.status === 'missing') return 'missing'
    if (listed.status === 'timeout') return { kind: 'timeout', message: TIMEOUT_MESSAGE }
    // an empty clipboard is an error of the program
    if (listed.status !== 'ok') return { kind: 'none' }
    const types = listed.stdout.toString('utf8').split(/\r?\n/)
    const wanted = PICTURE_TYPES.find((each) => types.includes(each.type))
    if (!wanted) return { kind: 'none' }
    const read = await run(command, readArgs(wanted.type), READ_TIMEOUT_MS)
    if (read.status === 'timeout') return { kind: 'timeout', message: TIMEOUT_MESSAGE }
    if (read.status !== 'ok') return { kind: 'none' }
    return savePicture(read.stdout, `${base}.${wanted.extension}`)
}

const readWayland: Reader = (run, base) =>
    readByType(run, base, 'wl-paste', ['--list-types'], (type) => ['--type', type])

const readX11: Reader = (run, base) =>
    readByType(run, base, 'xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'], (type) => [
        '-selection',
        'clipboard',
        '-t',
        type,
        '-o',
    ])

const readPowerShell =
    (command: string): Reader =>
    async (run, base) => {
        const result = await run(
            command,
            ['-NoProfile', '-NonInteractive', '-Sta', '-Command', POWERSHELL_READ],
            WINDOWS_READ_TIMEOUT_MS
        )
        if (result.status === 'missing') return 'missing'
        if (result.status === 'timeout') return { kind: 'timeout', message: TIMEOUT_MESSAGE }
        if (result.status !== 'ok') return { kind: 'none' }
        const bytes = Buffer.from(result.stdout.toString('ascii').trim(), 'base64')
        return savePicture(bytes, `${base}.png`)
    }

export async function readClipboardPicture(
    options: ReadClipboardPictureOptions
): Promise<ClipboardPicture> {
    const {
        dir,
        run = runCommand,
        platform = os.platform(),
        env = process.env,
        isWsl = platform === 'linux' &&
            (!!env.WSL_DISTRO_NAME || os.release().toLowerCase().includes('microsoft')),
        name = nextName,
    } = options

    // each system: the programs to try in order, and the line for when it has none of them
    let readers: Reader[]
    let noTool: string
    if (platform === 'darwin') {
        readers = [readMac]
        noTool = 'osascript is needed to paste a picture.'
    } else if (platform === 'win32') {
        readers = [readPowerShell('powershell')]
        noTool = 'PowerShell is needed to paste a picture.'
    } else if (platform === 'linux') {
        // WSL: the clipboard of the user is the one of Windows
        readers = isWsl ? [readPowerShell('powershell.exe')] : []
        if (env.WAYLAND_DISPLAY) readers.push(readWayland)
        if (env.DISPLAY) readers.push(readX11)
        noTool = isWsl
            ? 'powershell.exe is needed to paste a picture.'
            : env.WAYLAND_DISPLAY
              ? 'Install wl-clipboard to paste a picture.'
              : env.DISPLAY
                ? 'Install xclip to paste a picture.'
                : 'No clipboard with pictures in this session.'
    } else {
        return { kind: 'no-tool', message: 'Picture paste is not supported on this system.' }
    }

    const base = path.join(dir, name())
    try {
        for (const reader of readers) {
            const result = await reader(run, base)
            if (result !== 'missing') return result
        }
    } catch {
        // a folder that cannot be made, or a program that cannot start: nothing was pasted
        return { kind: 'none' }
    }
    return { kind: 'no-tool', message: noTool }
}
