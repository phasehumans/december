import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** The user's editor: $VISUAL, $EDITOR, or the first common one that is installed */
export function editorCommand(
    env: Record<string, string | undefined> = process.env,
    platform: NodeJS.Platform = process.platform
): string {
    const chosen = env.VISUAL?.trim() || env.EDITOR?.trim()
    if (chosen) return chosen
    return platform === 'win32'
        ? 'notepad'
        : '"$(command -v nano || command -v vim || command -v vi)"'
}

/**
 * Opens the text in the user's editor and returns it as saved. The editor gets the terminal,
 * so the caller must have left the full-screen mode. Rejects when the editor cannot start or
 * ends with an error, and then the prompt stays as it was.
 */
export async function editInEditor(
    text: string,
    command: string = editorCommand()
): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-prompt-'))
    const file = path.join(dir, 'prompt.md')
    try {
        fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 })
        // the command can hold arguments ("code --wait"), so a shell reads it
        const code = await new Promise<number | null>((resolve, reject) => {
            const child =
                process.platform === 'win32'
                    ? spawn(`${command} "${file}"`, [], { stdio: 'inherit', shell: true })
                    : spawn('sh', ['-c', `${command} "$1"`, 'sh', file], { stdio: 'inherit' })
            ;(child as any).on('error', reject)
            ;(child as any).on('exit', resolve)
        })
        if (code !== 0) throw new Error(`the editor ended with code ${code}`)
        return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
}
