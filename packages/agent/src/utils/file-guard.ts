import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { readToolPaths, safeParseJson } from '@december/shared'

import { isReadOnlyBashCall } from './read-only-command'

import type { ToolCall } from '@december/shared'

/**
 * #700: notices when a person or another agent changes a file that December read or wrote.
 * It keeps the state of each of these files. Before an edit, or a command that restores or
 * deletes files, it compares the state with the disk: when they differ and December did not
 * do it, the call does not run, and the model is told to read the file again.
 *
 * December's own commands change files too (a formatter, a code generator), so the states
 * are read again after each of them.
 */

const READ_TOOLS = new Set(['read_file', 'read'])
const EDIT_TOOLS = new Set(['edit_file', 'edit', 'write_file', 'write', 'edit_diff'])

/** a larger file is compared by its size and time only */
const MAX_HASHED_BYTES = 10 * 1024 * 1024

interface FileState {
    /** undefined: there is no file */
    hash?: string
    size?: number
    mtimeMs?: number
}

const MISSING: FileState = {}

/** the state on disk; `known` saves the read when the size and the time are the same */
const readState = (file: string, known?: FileState): FileState => {
    try {
        const { size, mtimeMs } = fs.statSync(file)
        if (known?.hash && known.size === size && known.mtimeMs === mtimeMs) return known
        const hash =
            size > MAX_HASHED_BYTES
                ? `${size}:${mtimeMs}`
                : createHash('sha1').update(fs.readFileSync(file)).digest('hex')
        return { hash, size, mtimeMs }
    } catch {
        // Intentionally swallowed: a file that is gone or cannot be read has no state
        return MISSING
    }
}

/** the commands of a line, each as its words. Loose: quotes are read, the rest is plain text */
const splitWords = (line: string): string[][] => {
    const commands: string[][] = [[]]
    let word = ''
    let inWord = false
    const endWord = () => {
        if (inWord) commands.at(-1)!.push(word)
        word = ''
        inWord = false
    }
    let quote = ''
    for (const char of line) {
        if (quote) {
            if (char === quote) quote = ''
            else word += char
        } else if (char === '"' || char === "'") {
            quote = char
            inWord = true
        } else if (/\s/.test(char) && char !== '\n') {
            endWord()
        } else if ('\n;|&()'.includes(char)) {
            endWord()
            if (commands.at(-1)!.length > 0) commands.push([])
        } else {
            word += char
            inWord = true
        }
    }
    endWord()
    return commands.filter((words) => words.length > 0)
}

export interface FileCommand {
    kind: 'restore' | 'delete'
    /** absolute paths of files or folders */
    targets: string[]
}

/** the parts of a command line that restore or delete files */
export const readFileCommands = (line: string, cwd: string): FileCommand[] => {
    const found: FileCommand[] = []
    let dir = cwd
    for (const words of splitWords(line)) {
        const [program = '', ...rest] = words
        const name = path.basename(program).replace(/\.exe$/i, '')
        // `src/*.ts` stands for the folder it is in
        const resolveAll = (base: string, args: string[]) =>
            args
                .filter((arg) => !arg.startsWith('-'))
                .map((arg) => path.resolve(base, arg.replace(/[^/\\]*[*?[].*$/, '') || '.'))

        if (name === 'cd') {
            if (rest[0]) dir = path.resolve(dir, rest[0])
        } else if (name === 'rm' || name === 'unlink') {
            found.push({ kind: 'delete', targets: resolveAll(dir, rest) })
        } else if (name === 'git') {
            let base = dir
            let i = 0
            while (rest[i]?.startsWith('-')) {
                if (rest[i] === '-C' && rest[i + 1]) base = path.resolve(base, rest[i + 1]!)
                i += rest[i] === '-C' || rest[i] === '-c' ? 2 : 1
            }
            const command = rest[i]
            const args = rest.slice(i + 1)
            if (command === 'rm') {
                found.push({ kind: 'delete', targets: resolveAll(base, args) })
            } else if (command === 'checkout') {
                // a branch name matches no file that December knows
                found.push({ kind: 'restore', targets: resolveAll(base, args) })
            } else if (command === 'restore') {
                // --staged alone changes the index, not the files
                const indexOnly =
                    args.some((arg) => arg === '--staged' || arg === '-S') &&
                    !args.some((arg) => arg === '--worktree' || arg === '-W')
                if (!indexOnly) found.push({ kind: 'restore', targets: resolveAll(base, args) })
            } else if (command === 'reset' && args.includes('--hard')) {
                found.push({ kind: 'restore', targets: [base] })
            }
        }
    }
    return found
}

const isInside = (file: string, target: string): boolean => {
    const relative = path.relative(target, file)
    return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** the message of the user this turn works on */
export interface GuardTurn {
    id: unknown
    text: string
}

export class FileGuard {
    private readonly states = new Map<string, FileState>()
    /** per running call: the files that others had changed before it started */
    private readonly changedBefore = new Map<string, Set<string>>()
    /** file to the turn in which a call on it was stopped */
    private readonly stopped = new Map<string, unknown>()

    constructor(private readonly cwd: () => string) {}

    /** forgets everything: December itself put files back (/rewind) */
    public reset(): void {
        this.states.clear()
        this.stopped.clear()
    }

    /** the reason to stop this call, or undefined when it can run */
    public before(toolCall: ToolCall, turn: GuardTurn): string | undefined {
        if (READ_TOOLS.has(toolCall.name)) return undefined
        if (EDIT_TOOLS.has(toolCall.name)) {
            const changed = this.pathsOf(toolCall).filter((file) => this.isChanged(file))
            return this.stop(changed, turn)
        }
        if (toolCall.name === 'bash' && isReadOnlyBashCall(toolCall.input)) return undefined

        const changed = [...this.states.keys()].filter((file) => this.isChanged(file))
        const hit =
            toolCall.name === 'bash' && changed.length > 0
                ? readFileCommands(this.commandOf(toolCall), this.cwd()).flatMap(
                      ({ kind, targets }) =>
                          changed.filter(
                              (file) =>
                                  targets.some((target) => isInside(file, target)) &&
                                  // a file that is gone cannot be deleted again
                                  (kind === 'restore' || fs.existsSync(file))
                          )
                  )
                : []
        const reason = this.stop([...new Set(hit)], turn)
        if (!reason) {
            // the user allowed these: what the command does to them is December's own change
            const allowed = new Set(hit)
            this.changedBefore.set(
                toolCall.id,
                new Set(changed.filter((file) => !allowed.has(file)))
            )
        }
        return reason
    }

    /** keeps the state of the files after a call that ran */
    public after(toolCall: ToolCall): void {
        if (READ_TOOLS.has(toolCall.name) || EDIT_TOOLS.has(toolCall.name)) {
            for (const file of this.pathsOf(toolCall)) {
                this.states.set(file, readState(file))
                this.stopped.delete(file)
            }
            return
        }
        const others = this.changedBefore.get(toolCall.id)
        if (!others) return
        this.changedBefore.delete(toolCall.id)
        for (const [file, state] of this.states) {
            if (!others.has(file)) this.states.set(file, readState(file, state))
        }
    }

    private isChanged(file: string): boolean {
        const known = this.states.get(file)
        return known !== undefined && readState(file, known).hash !== known.hash
    }

    private pathsOf(toolCall: ToolCall): string[] {
        return readToolPaths(toolCall.input).map((file) => path.resolve(this.cwd(), file))
    }

    private commandOf(toolCall: ToolCall): string {
        const input: unknown = toolCall.input
        const args = (typeof input === 'string' ? safeParseJson(input) : input) as {
            command?: unknown
            cmd?: unknown
        } | null
        const command = args?.command ?? args?.cmd
        return typeof command === 'string' ? command : ''
    }

    /**
     * The user can want exactly this ("bring back app.ts"): a file they name is let through,
     * and so is one that was stopped in an earlier turn, as they have answered since.
     */
    private stop(files: string[], turn: GuardTurn): string | undefined {
        const refused = files.filter((file) => {
            if (turn.text.includes(path.basename(file))) return false
            const stoppedIn = this.stopped.get(file)
            return stoppedIn === undefined || stoppedIn === turn.id
        })
        if (refused.length === 0) return undefined
        for (const file of refused) this.stopped.set(file, turn.id)

        const name = (file: string) => {
            const relative = path.relative(this.cwd(), file)
            return relative.startsWith('..') ? file : relative
        }
        const gone = refused.filter((file) => !fs.existsSync(file)).map(name)
        const changed = refused.filter((file) => fs.existsSync(file)).map(name)
        return [
            changed.length > 0
                ? `${changed.join(', ')} changed since you last read or wrote it, and you did not make that change. Read it again and work with what is there now. Do not undo that change.`
                : '',
            gone.length > 0
                ? `${gone.join(', ')} was deleted or moved, and you did not do it. Do not bring it back: look for where it went, or go on without it.`
                : '',
            'Another person or agent works in this folder. If the task needs their change undone, ask the user.',
        ]
            .filter(Boolean)
            .join(' ')
    }
}
