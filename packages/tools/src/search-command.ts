/**
 * #697: grep, git grep and rg end with exit code 1 when nothing matches. That is an answer,
 * not a failure. The check says yes only to a plain command line of a few known programs;
 * for everything else exit code 1 stays a failure.
 */

const SEARCH_PROGRAMS = new Set(['rg', 'grep', 'egrep', 'fgrep'])

/** programs that print an error when they fail, so exit code 1 with no output is not theirs */
const READERS = new Set(['cd', 'cat', 'ls', 'head', 'tail', 'sort', 'uniq', 'cut', 'find', 'sed'])
const GIT_READERS = new Set(['log', 'show', 'ls-files', 'blame'])

interface PlainCommand {
    words: string[]
    /** what joins it to the command after it: "|", "&&", "||", ";" or "" at the end */
    joinedBy: string
}

/** the commands of a plain line, or null when it has syntax this reader does not follow */
const readCommands = (line: string): PlainCommand[] | null => {
    const commands: PlainCommand[] = [{ words: [], joinedBy: '' }]
    let word = ''
    let inWord = false
    const endWord = () => {
        if (inWord) commands.at(-1)!.words.push(word)
        word = ''
        inWord = false
    }
    for (let i = 0; i < line.length; i++) {
        const char = line[i]!
        if (char === "'") {
            const end = line.indexOf("'", i + 1)
            if (end === -1) return null
            word += line.slice(i + 1, end)
            inWord = true
            i = end
        } else if (char === '"') {
            inWord = true
            for (i++; line[i] !== '"'; i++) {
                if (i >= line.length || line[i] === '`' || line.startsWith('$(', i)) return null
                if (line[i] === '\\') i++
                word += line[i] ?? ''
            }
        } else if (char === '\\') {
            word += line[++i] ?? ''
            inWord = true
        } else if (char === ' ' || char === '\t') {
            endWord()
        } else if ('|&;\n'.includes(char)) {
            const isDouble = char !== '\n' && line[i + 1] === char
            // one & starts a background job
            if (char === '&' && !isDouble) return null
            if (isDouble) i++
            endWord()
            commands.at(-1)!.joinedBy = isDouble ? char + char : char === '\n' ? ';' : char
            commands.push({ words: [], joinedBy: '' })
        } else if ('<>`$()#'.includes(char)) {
            return null
        } else {
            word += char
            inWord = true
        }
    }
    endWord()
    return commands
}

/** the program name: no folder, no .exe */
const programOf = (word = ''): string => word.replace(/^.*[/\\]/, '').replace(/\.exe$/i, '')

/** the git command, after the options of git itself (`git -C dir --no-pager grep`) */
const gitCommandOf = (words: string[]): string => {
    let i = 1
    while (words[i]?.startsWith('-')) i += words[i] === '-C' || words[i] === '-c' ? 2 : 1
    return words[i] ?? ''
}

const isSearch = (words: string[]): boolean => {
    const program = programOf(words[0])
    return SEARCH_PROGRAMS.has(program) || (program === 'git' && gitCommandOf(words) === 'grep')
}

const isReader = (words: string[]): boolean => {
    const program = programOf(words[0])
    return READERS.has(program) || (program === 'git' && GIT_READERS.has(gitCommandOf(words)))
}

export const isSearchWithNoMatch = (
    command: string,
    exitCode: number | null,
    output: string
): boolean => {
    if (exitCode !== 1 || output.trim()) return false
    const hidesErrors = /2>\s*\/dev\/null/.test(command)
    const line = command.trim().replace(/\s2>\s*(\/dev\/null|&1)(?=[\s;|]|$)/g, ' ')
    const commands = readCommands(line)
    if (!commands || !commands.some(({ words }) => isSearch(words))) return false
    return commands.every(({ words, joinedBy }) => {
        if (isSearch(words)) return true
        // `cd missing 2>/dev/null && rg x` failed at cd, with its error hidden. In a pipe
        // the exit code is the one of the last command
        return isReader(words) && (joinedBy === '|' || !hidesErrors)
    })
}
