import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { LspClient } from '@december/agent'
import { getWorkspaceIgnores, noCheckText } from '@december/shared'
import fg from 'fast-glob'

import type { DiagnosticItem } from '@december/shared'

const execFileAsync = promisify(execFile)

/** the user waits for the check before the turn starts */
export const PROBLEMS_CHECK_MS = 15_000
const MAX_FILES = 200
const MAX_PROBLEMS = 50
const MAX_MESSAGE_CHARS = 300

const TYPESCRIPT_FILE = /(?<!\.d)\.(ts|tsx|mts|cts)$/i

/** the files that git lists for this folder, or [] when git gives no answer */
const gitFiles = async (cwd: string, args: string[]): Promise<string[]> => {
    try {
        const { stdout } = await execFileAsync('git', args, {
            cwd,
            timeout: 5000,
            maxBuffer: 32 * 1024 * 1024,
            windowsHide: true,
        })
        return stdout.split('\0').filter(Boolean)
    } catch {
        // Intentionally swallowed: no repository, or one with no commit yet
        return []
    }
}

/** the TypeScript files of the folder that belong to a tsconfig.json, changed files first */
export async function listTypeScriptFiles(workspaceDir: string): Promise<string[]> {
    const [changed, fresh, tracked] = await Promise.all([
        gitFiles(workspaceDir, ['diff', '--name-only', '--relative', '-z', 'HEAD']),
        gitFiles(workspaceDir, ['ls-files', '--others', '--exclude-standard', '-z']),
        gitFiles(workspaceDir, ['ls-files', '-z']),
    ])
    let files = [...[...changed, ...fresh].sort(), ...tracked]
    if (files.length === 0 && fs.existsSync(path.join(workspaceDir, 'tsconfig.json'))) {
        files = await fg('**/*.{ts,tsx,mts,cts}', {
            cwd: workspaceDir,
            ignore: getWorkspaceIgnores(workspaceDir),
        })
    }

    const inProject = new Map<string, boolean>()
    const hasTsconfig = (dir: string): boolean => {
        const known = inProject.get(dir)
        if (known !== undefined) return known
        const parent = path.dirname(dir)
        const found =
            fs.existsSync(path.join(dir, 'tsconfig.json')) ||
            (parent !== dir && hasTsconfig(parent))
        inProject.set(dir, found)
        return found
    }
    return [...new Set(files)].filter((file) => {
        if (!TYPESCRIPT_FILE.test(file) || file.split('/').includes('node_modules')) return false
        const absolute = path.join(workspaceDir, file)
        // a deleted file is in the diff too
        return hasTsconfig(path.dirname(absolute)) && fs.existsSync(absolute)
    })
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const formatProblem = (item: DiagnosticItem, workspaceDir: string): string => {
    const file = path.relative(workspaceDir, item.filePath).split(path.sep).join('/')
    const message = item.message.replace(/\s+/g, ' ').slice(0, MAX_MESSAGE_CHARS)
    return `${file}:${item.line}:${item.column} ${item.severity} ${item.source}: ${message}`
}

/**
 * #706: the real check behind @problems. It asks the TypeScript server about one file after
 * the other until the time is over, and the text says how many files it checked, so the
 * model never reads "no errors" for a file that nothing looked at. The check has a server
 * of its own, which stops with it: the project does not stay in memory.
 */
export async function checkProblems(
    workspaceDir: string,
    options: {
        signal?: AbortSignal
        timeoutMs?: number
        client?: Pick<LspClient, 'checkFile' | 'shutdown'>
    } = {}
): Promise<string> {
    const { signal, timeoutMs = PROBLEMS_CHECK_MS } = options
    const seconds = Math.round(timeoutMs / 1000)

    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const over = new Promise<'over'>((resolve) => {
        onAbort = () => resolve('over')
        timer = setTimeout(onAbort, timeoutMs)
        if (signal?.aborted) onAbort()
        else signal?.addEventListener('abort', onAbort, { once: true })
    })
    let client: Pick<LspClient, 'checkFile' | 'shutdown'> | undefined

    try {
        const files = await Promise.race([listTypeScriptFiles(workspaceDir), over])
        if (files === 'over') return noCheckText(`it did not end in ${seconds} s`)
        if (files.length === 0) {
            return noCheckText('this folder has no TypeScript files with a tsconfig.json')
        }

        client = options.client ?? new LspClient({ workspaceRoot: workspaceDir })
        const problems: DiagnosticItem[] = []
        let checked = 0
        let ranOut = false
        for (const file of files.slice(0, MAX_FILES)) {
            let found: DiagnosticItem[] | null | 'over'
            try {
                found = await Promise.race([client.checkFile(file), over])
            } catch {
                // the server did not start, or it ended: no other file gets an answer
                if (checked === 0) {
                    return noCheckText('typescript-language-server did not start in this project')
                }
                break
            }
            if (found === 'over') {
                ranOut = true
                break
            }
            if (!found) continue
            checked++
            problems.push(...found)
        }
        if (checked === 0) {
            return noCheckText(
                ranOut ? `it did not end in ${seconds} s` : 'no tsconfig.json includes the files'
            )
        }

        const errors = problems.filter((p) => p.severity === 'error').length
        const warnings = problems.length - errors
        const counts = [plural(errors, 'error')]
        if (warnings > 0) counts.push(plural(warnings, 'warning'))
        const rest = files.length - checked
        const lines = [
            `The TypeScript server found ${counts.join(' and ')} in the ${plural(checked, 'file')} that it checked.`,
            rest > 0
                ? `${plural(rest, 'other TypeScript file')} got no check${ranOut ? ` (stopped after ${seconds} s)` : ''}. Changed files go first.`
                : 'These are all TypeScript files of this folder.',
            'No linter and no test ran.',
            ...problems.slice(0, MAX_PROBLEMS).map((item) => formatProblem(item, workspaceDir)),
        ]
        if (problems.length > MAX_PROBLEMS) {
            lines.push(`<... ${problems.length - MAX_PROBLEMS} more ...>`)
        }
        return lines.join('\n')
    } finally {
        clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        client?.shutdown().catch(() => {
            // Intentionally swallowed: the server may already have ended
        })
    }
}
