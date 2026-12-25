/**
 * Reads a shell line into its simple commands, for the safety checks (#707). It is loose on
 * purpose: it finds what a normal command line runs, reads and writes, so the checks do not
 * stop text (a search pattern, a commit message). It is not a sandbox.
 */

export interface ShellCommand {
    /** the program and its arguments, without quotes */
    words: string[]
    /** the files that `>` and `>>` write */
    writes: string[]
    /** the files that `<` reads */
    reads: string[]
    /** the text of a here-document */
    body?: string
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell'])

/** words that start another command, and which of their options take a value */
const WRAPPERS: Record<string, RegExp> = {
    sudo: /^-[ugUChp]$/,
    doas: /^-[uC]$/,
    env: /^-[uC]$/,
    xargs: /^-[InPLdsa]$/,
    nice: /^-n$/,
    timeout: /^-[sk]$/,
    command: /^$/,
    builtin: /^$/,
    nohup: /^$/,
    exec: /^-a$/,
    time: /^$/,
    // words of the shell language in front of a command
    ...Object.fromEntries(
        ['!', '{', 'if', 'then', 'elif', 'else', 'do', 'while', 'until'].map((word) => [word, /^$/])
    ),
}

const programName = (word = ''): string =>
    word
        .replace(/^.*[/\\]/, '')
        .replace(/\.exe$/i, '')
        .toLowerCase()

/** the program that a command runs, past `sudo`, `env A=1` and the like */
export function programOf({ words }: Pick<ShellCommand, 'words'>): {
    name: string
    args: string[]
} {
    let i = 0
    while (i < words.length) {
        if (/^\w+=/.test(words[i]!)) {
            i++
            continue
        }
        const wrapper = Object.hasOwn(WRAPPERS, programName(words[i]))
            ? WRAPPERS[programName(words[i])]!
            : undefined
        if (!wrapper) break
        i++
        while (/^-|^\d+(\.\d+)?[smhd]?$/.test(words[i] ?? '')) i += wrapper.test(words[i]!) ? 2 : 1
    }
    return { name: programName(words[i]), args: words.slice(i + 1) }
}

export const isShell = (name: string): boolean => SHELLS.has(name)

/** a shell that runs what it reads from its input: `curl ... | sh` */
export const isShellOnInput = (command: ShellCommand): boolean => {
    const { name, args } = programOf(command)
    return SHELLS.has(name) && args.every((arg) => arg.startsWith('-') && !/^-[a-z]*c$/i.test(arg))
}

/** takes each here-document out of the text into `bodies`: a mark stays in its place */
const takeBodies = (text: string, bodies: string[]): string => {
    const kept: string[] = []
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
        let end = i
        kept.push(
            lines[i]!.replace(
                /(?<!<)<<(-?)\s*(['"]?)([\w.-]+)\2/g,
                (all, _dash, _quote, name: string) => {
                    // no last line: not a here-document (`1 << 2`), or not whole
                    const close = lines.findIndex((line, n) => n > end && line.trim() === name)
                    if (close === -1) return all
                    bodies.push(lines.slice(end + 1, close).join('\n'))
                    end = close
                    return `<<\0${bodies.length - 1}\0`
                }
            )
        )
        i = end
    }
    return kept.join('\n')
}

/** where a `$(...)` or a backtick that starts at `start` ends, and the command in it */
const readSubstitution = (line: string, start: number): { text: string; end: number } => {
    if (line[start] === '`') {
        const close = line.indexOf('`', start + 1)
        const end = close === -1 ? line.length : close
        return { text: line.slice(start + 1, end), end }
    }
    let depth = 0
    for (let i = start + 1; i < line.length; i++) {
        if (line[i] === '(') depth++
        else if (line[i] === ')' && --depth === 0) return { text: line.slice(start + 2, i), end: i }
    }
    return { text: line.slice(start + 2), end: line.length }
}

const MAX_DEPTH = 5

/** every command of a line, also those in `$(...)`, in `bash -c "..."` and in `eval` */
export function parseShellCommands(text: string, depth = 0, bodies: string[] = []): ShellCommand[] {
    if (depth > MAX_DEPTH) return []
    const line = takeBodies(text, bodies)
    const found: ShellCommand[] = []
    const inner: string[] = []

    let command: ShellCommand = { words: [], writes: [], reads: [] }
    let word = ''
    let inWord = false
    let target: 'writes' | 'reads' | undefined
    const endWord = () => {
        if (inWord) command[target ?? 'words'].push(word)
        if (inWord) target = undefined
        word = ''
        inWord = false
    }
    const endCommand = () => {
        endWord()
        target = undefined
        if (command.words.length + command.writes.length + command.reads.length > 0) {
            found.push(command)
        }
        command = { words: [], writes: [], reads: [] }
    }
    const substitute = (start: number): number => {
        const { text: nested, end } = readSubstitution(line, start)
        inner.push(nested)
        inWord = true
        return end
    }

    for (let i = 0; i < line.length; i++) {
        const char = line[i]!
        const next = line[i + 1]
        if (char === '\\') {
            // `C:\dir` keeps its backslash: only a character that needs it loses it
            if (next === '\n') i++
            else if (next !== undefined && /[^\w.]/.test(next)) {
                word += next
                inWord = true
                i++
            } else {
                word += char
                inWord = true
            }
        } else if (char === "'") {
            const close = line.indexOf("'", i + 1)
            const end = close === -1 ? line.length : close
            word += line.slice(i + 1, end)
            inWord = true
            i = end
        } else if (char === '"') {
            inWord = true
            for (i++; i < line.length && line[i] !== '"'; i++) {
                if (line[i] === '\\' && /["\\$`\n]/.test(line[i + 1] ?? '')) word += line[++i]
                else if (line[i] === '`' || (line[i] === '$' && line[i + 1] === '(')) {
                    i = substitute(i)
                } else word += line[i]
            }
        } else if (char === '`' || (char === '$' && next === '(')) {
            i = substitute(i)
        } else if (char === '#' && !inWord) {
            const end = line.indexOf('\n', i)
            i = (end === -1 ? line.length : end) - 1
        } else if (char === '>' || (char === '&' && next === '>')) {
            // the number of `2>` is not a word
            if (/^\d+$/.test(word)) {
                word = ''
                inWord = false
            }
            endWord()
            if (char === '&') i++
            while (line[i + 1] === '>' || line[i + 1] === '|') i++
            const copy = /^&(\d+|-)/.exec(line.slice(i + 1, i + 6))
            if (copy) i += copy[0].length
            else {
                if (line[i + 1] === '&') i++
                target = 'writes'
            }
        } else if (char === '<') {
            const mark = /^<<\0(\d+)\0/.exec(line.slice(i, i + 12))
            endWord()
            if (mark) {
                command.body = bodies[Number(mark[1])]
                i += mark[0].length - 1
            } else if (next === '<') {
                // `<<< text`: the text is input, not a file
                while (line[i + 1] === '<') i++
            } else target = 'reads'
        } else if (';|&()\n'.includes(char)) {
            endCommand()
        } else if (/\s/.test(char)) {
            endWord()
        } else {
            word += char
            inWord = true
        }
    }
    endCommand()

    for (const each of found) {
        const { name, args } = programOf(each)
        if (name === 'eval') inner.push(args.join(' '))
        if (!SHELLS.has(name)) continue
        const at = args.findIndex((arg) => /^-[a-z]*c$|^-command$/i.test(arg))
        if (at !== -1 && args[at + 1]) inner.push(args[at + 1]!)
        if (each.body) inner.push(each.body)
    }
    return [...found, ...inner.flatMap((nested) => parseShellCommands(nested, depth + 1, bodies))]
}
