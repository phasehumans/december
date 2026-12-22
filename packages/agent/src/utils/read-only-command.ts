/**
 * F6: whether a bash command only reads, so it can run at the same time as other reads. The
 * agent searches through bash, and those calls used to wait for each other. The check says
 * yes only to a short list of programs in a plain command line. Everything else, also a
 * command that would be safe, says no and runs alone, as before.
 */

const PLAIN_READERS = new Set([
    'rg',
    'grep',
    'ls',
    'cat',
    'head',
    'tail',
    'wc',
    'pwd',
    'cut',
    'tr',
    'stat',
    'du',
    'jq',
    'echo',
    'basename',
    'dirname',
    'cd',
])

const GIT_READERS = new Set([
    'status',
    'log',
    'show',
    'diff',
    'blame',
    'ls-files',
    'rev-parse',
    'grep',
])

// options that write a file or start another program
const UNSAFE_OPTIONS: Record<string, RegExp> = {
    rg: /^--(pre|hostname-bin)\b/,
    // -f follows and never ends
    tail: /^(-[a-zA-Z0-9]*[fF]|--follow|--retry)/,
    git: /^(--output|-O|--open-files-in-pager|--ext-diff|--textconv)/,
    find: /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/,
}

/**
 * The words of each command of the line, or null when the line is not plain. Quotes are
 * taken away; a character that means something to the shell only counts outside of them.
 */
const splitCommands = (line: string): string[][] | null => {
    const commands: string[][] = [[]]
    let word = ''
    let inWord = false
    const endWord = () => {
        if (inWord) commands.at(-1)!.push(word)
        word = ''
        inWord = false
    }
    for (let i = 0; i < line.length; i++) {
        const char = line[i]!
        if (char === "'" || char === '"') {
            const end = line.indexOf(char, i + 1)
            if (end === -1) return null
            const text = line.slice(i + 1, end)
            // a substitution, or an escaped quote that this reader does not follow
            if (char === '"' && /[`$\\]/.test(text)) return null
            word += text
            inWord = true
            i = end
        } else if (char === ' ' || char === '\t') {
            endWord()
        } else if (char === '|' || char === ';' || char === '&') {
            const isDouble = line[i + 1] === char
            // one & starts a background job
            if (char === '&' && !isDouble) return null
            if (isDouble) i++
            endWord()
            commands.push([])
        } else if ('<>`$\\()\n\r#'.includes(char)) {
            return null
        } else {
            word += char
            inWord = true
        }
    }
    endWord()
    return commands
}

const readsOnly = (words: string[]): boolean => {
    const [name, ...args] = words
    if (!name) return false
    if (UNSAFE_OPTIONS[name] && args.some((arg) => UNSAFE_OPTIONS[name]!.test(arg))) return false
    if (name === 'git') return GIT_READERS.has(args[0] ?? '')
    if (name === 'find') return true
    // only `sed -n 10,20p file`: other sed scripts can write
    if (name === 'sed')
        return (
            args[0] === '-n' &&
            /^\d+(,(\d+|\$))?p$/.test(args[1] ?? '') &&
            !args.slice(2).some((arg) => arg.startsWith('-'))
        )
    return PLAIN_READERS.has(name)
}

export const isReadOnlyCommand = (command: string): boolean => {
    // the two redirects that write nothing
    const line = command.trim().replace(/\s2>(\/dev\/null|&1)(?=\s|$)/g, ' ')
    const commands = splitCommands(line)
    return commands !== null && commands.every(readsOnly)
}

/** the input of a bash call, as an object or as the JSON text the model sent */
export const isReadOnlyBashCall = (input: unknown): boolean => {
    let args = input
    if (typeof args === 'string') {
        try {
            args = JSON.parse(args)
        } catch {
            // not whole JSON: the call runs alone
            return false
        }
    }
    if (!args || typeof args !== 'object') return false
    const { command, cmd, run_in_background: background } = args as Record<string, unknown>
    const text = command ?? cmd
    return background !== true && typeof text === 'string' && isReadOnlyCommand(text)
}
