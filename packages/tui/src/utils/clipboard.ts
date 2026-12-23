import { spawnSync } from 'child_process'
import * as os from 'os'

/**
 * - copied: a clipboard program took the text
 * - sent: only the terminal got the text (OSC 52), and a terminal gives no answer
 * - failed: no copy path worked
 */
export type ClipboardResult = 'copied' | 'sent' | 'failed'

/** The copy blocks the UI, so a program that hangs is stopped after this time. */
const COPY_TIMEOUT_MS = 500
/** Windows programs, and PowerShell above all, can be slow the first time. */
const WINDOWS_COPY_TIMEOUT_MS = 3000

/** Reads UTF-8 from the input whatever the console code page is. */
const POWERSHELL_COPY = [
    "$ErrorActionPreference = 'Stop'",
    '$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)',
    'Set-Clipboard -Value $in.ReadToEnd()',
].join('; ')

function runCopyProgram(
    command: string,
    args: string[],
    input: string | Buffer,
    timeout = COPY_TIMEOUT_MS
): boolean {
    try {
        const result = spawnSync(command, args, {
            input,
            timeout,
            killSignal: 'SIGKILL',
            windowsHide: true,
            // xclip and xsel stay in the background and keep their output open, so a
            // piped output makes a good copy look like a timeout
            stdio: ['pipe', 'ignore', 'ignore'],
        })
        return !result.error && result.status === 0
    } catch {
        // Intentionally swallowed: the caller reports a program that cannot start
        return false
    }
}

/**
 * clip guesses the encoding of its input. UTF-16LE is right for ASCII text, but for other
 * text the guess can be wrong, and a BOM gets into the pasted text. So clip, which is fast,
 * gets ASCII only and PowerShell gets the rest.
 */
function runWindowsCopy(clip: string, powershell: string, text: string): boolean {
    const input = text.replace(/\r?\n/g, '\r\n')
    // eslint-disable-next-line no-control-regex
    if (/^[\x00-\x7f]*$/.test(input)) {
        return runCopyProgram(clip, [], Buffer.from(input, 'utf16le'), WINDOWS_COPY_TIMEOUT_MS)
    }
    return runCopyProgram(
        powershell,
        ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_COPY],
        input,
        WINDOWS_COPY_TIMEOUT_MS
    )
}

function copyWithSystemProgram(text: string): boolean {
    const platform = os.platform()
    if (platform === 'darwin') return runCopyProgram('pbcopy', [], text)
    if (platform === 'win32') return runWindowsCopy('clip', 'powershell', text)
    if (platform !== 'linux') return false

    const isWsl = !!process.env.WSL_DISTRO_NAME || os.release().toLowerCase().includes('microsoft')
    if (isWsl) return runWindowsCopy('clip.exe', 'powershell.exe', text)

    return (
        runCopyProgram('xclip', ['-selection', 'clipboard', '-in'], text) ||
        runCopyProgram('xsel', ['--clipboard', '--input'], text)
    )
}

export function writeToClipboard(text: string): ClipboardResult {
    if (!text) return 'failed'

    // Write OSC 52 escape sequence for zero-latency terminal clipboard copy
    let sent = false
    try {
        if (process.stdout?.isTTY) {
            const base64 = Buffer.from(text, 'utf8').toString('base64')
            process.stdout.write(`\x1b]52;c;${base64}\x07`)
            sent = true
        }
    } catch {
        // Intentionally swallowed: ignore OSC 52 write errors on unsupported terminals
    }

    const copied = copyWithSystemProgram(text)
    // over SSH the program fills the clipboard of the remote machine, not the user's own
    const isSsh = !!(process.env.SSH_CONNECTION || process.env.SSH_TTY)
    if (copied && !isSsh) return 'copied'
    return sent ? 'sent' : 'failed'
}

/** The toast for a copy: `copiedMessage` shows only when the copy is certain. */
export function clipboardToast(
    result: ClipboardResult,
    copiedMessage: string
): { message: string; variant: 'success' | 'error' | 'info' } {
    if (result === 'copied') return { message: copiedMessage, variant: 'success' }
    if (result === 'sent') return { message: 'Sent to the terminal clipboard.', variant: 'info' }
    return { message: 'Could not copy to the clipboard.', variant: 'error' }
}
