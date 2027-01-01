import { WALLET_HELPER_MODEL } from '@december/shared'

import type {
    CheckFileRef,
    CheckProblem,
    CheckSection,
    CheckSource,
    FileMatchOptions,
    FileSearchMatch,
    CodeSearchMatch,
    RawCheckProblem,
    ReplaceResult,
    SandboxTask,
    SandboxTaskLog,
    SessionFileList,
    ForkStartRef,
} from './sessioncommand.types'

/**
 * The model behind the commands that need one on the server (/btw, /compact, titles):
 * a small call on December credits, Claude Haiku 5.5
 */
export const COMMAND_MODEL = WALLET_HELPER_MODEL

/**
 * The start point of a /fork: the task branch the parent pushed (`pushedBranch` when it is
 * the parent's `prBranch`, so a pushed branch of another session never counts), else the
 * parent's own start point
 */
export const toForkStartRef = (data: ForkStartRef): string | null => {
    const { pushedBranch, prBranch, gitRef } = data
    return pushedBranch && pushedBranch === prBranch ? pushedBranch : gitRef
}

/** a rough count: about 4 characters per token */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4)

/** the tokens a cloud agent spends before the conversation: system prompt and tools */
export const AGENT_OVERHEAD_TOKENS = 8000

type StoredMessage = { role: string; content: string; blocks?: unknown; status?: string | null }

/** the text of a message as the agent sees it, tool output included */
export const messageText = (message: StoredMessage): string => {
    const blocks = Array.isArray(message.blocks) ? (message.blocks as any[]) : []
    const toolText = blocks
        .filter((block) => block && block.type === 'command')
        .map((block) => `${block.toolName ?? 'tool'}: ${String(block.output ?? '').slice(0, 4000)}`)
        .join('\n')
    return [message.content, toolText].filter(Boolean).join('\n')
}

/** a plain transcript for a summary or a side question, newest text kept when too long */
export const buildTranscript = (messages: StoredMessage[], maxChars = 60_000): string => {
    const lines = messages
        .map((message) => {
            const who = message.role === 'USER' ? 'User' : 'Assistant'
            return `${who}: ${messageText(message).trim()}`
        })
        .filter((line) => !line.endsWith(':'))
    const text = lines.join('\n\n')
    return text.length > maxChars ? `[earlier messages cut]\n${text.slice(-maxChars)}` : text
}

export const COMPACT_SYSTEM_PROMPT = `You summarize a coding session between a user and an AI coding agent, so the agent can continue the work with this summary in place of the conversation.
Write plain text with these parts:
- Goal: what the user wants.
- Done: what was changed, with file paths.
- Decisions: choices made and why.
- Open: what is left, and any error that is not fixed.
Keep names, paths, commands and numbers exact. Leave out greetings and tool output that no longer matters. At most 400 words.`

export const SIDE_QUESTION_SYSTEM_PROMPT = `You answer a quick side question about a coding session between a user and an AI coding agent. The transcript of the session is below the question. Answer in a few sentences, from the transcript. If the transcript does not have the answer, say so. Do not suggest that you will do any work.`

export const TITLE_SYSTEM_PROMPT = `You name coding sessions. Reply with a title of 3 to 7 words that says what the work is, in sentence case, with no quotes and no period.`

/** a model's title, cleaned: one line, no quotes, at most 80 characters */
export const cleanTitle = (raw: string): string =>
    raw
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean)
        ?.replace(/^title:\s*/i, '')
        .replace(/^["'`*]+|["'`*.]+$/g, '')
        .trim()
        .slice(0, 80) ?? ''

/** a value for a single-quoted shell argument */
export const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`

export const CODE_SEARCH_LIMIT = 200

/** a fixed-text search in /workspace: ripgrep when the machine has it, else grep */
export const buildCodeSearchCommand = (query: string): string => {
    const q = shellQuote(query)
    return [
        `(command -v rg >/dev/null 2>&1`,
        `&& rg -n -F -S --no-heading --color never -m 5 --max-columns 300 -- ${q} .`,
        `|| grep -rnIF --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=.next -m 5 -- ${q} .)`,
        `2>/dev/null | head -n ${CODE_SEARCH_LIMIT}`,
    ].join(' ')
}

/** `path:line:text` lines from rg or grep */
export const parseCodeSearchOutput = (stdout: string): CodeSearchMatch[] =>
    stdout
        .split('\n')
        .map((line) => line.match(/^(?:\.\/)?([^:]+):(\d+):(.*)$/))
        .filter((match): match is RegExpMatchArray => Boolean(match))
        .map((match) => ({
            path: match[1] ?? '',
            line: Number(match[2]),
            preview: (match[3] ?? '').trim().slice(0, 300),
        }))

/** the line between the process list and the listening ports in the /tasks output */
export const TASKS_PORTS_MARKER = '__DECEMBER_PORTS__'

/** the line before the parent of each process (TM3-B groups a dev server with its children) */
export const TASKS_PARENTS_MARKER = '__DECEMBER_PARENTS__'

/** the processes, oldest first, then the TCP ports they listen on, then their parents */
export const TASKS_COMMAND = `ps -eo pid=,etimes=,args= --sort=start_time; echo ${TASKS_PORTS_MARKER}; ss -ltnpH 2>/dev/null || true; echo ${TASKS_PARENTS_MARKER}; ps -eo pid=,ppid=`

// processes of the machine itself, not started by the agent or the terminal
const SYSTEM_PROCESS =
    /^(\[|\/sbin\/init|\/usr\/bin\/envd|envd|ps |sudo |\/bin\/sh -c ps |sh -c ps |systemd|tini)/

/**
 * December's own processes (W9): the screen of the Computer tab (Xvnc, websockify, Xfce,
 * dbus), the agent's browser and its scripts, screen recordings (ffmpeg of the X screen),
 * the agent's hands daemon and envd. They are listed, but the Stop button and the log
 * reader refuse them. The PTY shells of the Terminal are the user's own and can be stopped.
 */
export const DECEMBER_PROCESS =
    /december-(browser-daemon|screencast|screen|desktop|sysload)|hands-daemon|\bXvfb\b|\bXvnc\b|\bXtigervnc\b|x11vnc|websockify|xfce|xfwm|xfdesktop|\bdbus-(daemon|launch)\b|\benvd\b|chrom(e|ium)|ms-playwright|\bffmpeg\b.*\bx11grab\b/i

/** true for a process December runs itself, which the user may not stop or read */
export const isDecemberProcess = (command: string): boolean => DECEMBER_PROCESS.test(command)

/** pid to listening ports, from `ss -ltnpH` lines such as `LISTEN 0 511 *:3000 *:* users:(("node",pid=340,fd=19))` */
export const parseListeningPorts = (stdout: string): Map<number, number[]> => {
    const ports = new Map<number, number[]>()
    for (const line of stdout.split('\n')) {
        const fields = line.trim().split(/\s+/)
        const local = fields[3]
        const port = Number(local?.match(/:(\d+)$/)?.[1])
        if (!Number.isInteger(port) || port <= 0) continue
        for (const match of line.matchAll(/pid=(\d+)/g)) {
            const pid = Number(match[1])
            const list = ports.get(pid) ?? []
            if (!list.includes(port)) list.push(port)
            ports.set(pid, list)
        }
    }
    for (const list of ports.values()) list.sort((a, b) => a - b)
    return ports
}

/**
 * Every port of the /tasks output that something listens on, lowest first: also the ones ss
 * names no process for (another user's) and the ones of processes the list leaves out.
 */
export const parseOpenPorts = (stdout: string): number[] => {
    const lines = stdout.split('\n').map((line) => line.trim())
    const markerAt = lines.indexOf(TASKS_PORTS_MARKER)
    if (markerAt === -1) return []
    const parentsAt = lines.indexOf(TASKS_PARENTS_MARKER)
    const ports = lines
        .slice(markerAt + 1, parentsAt > markerAt ? parentsAt : undefined)
        .map((line) => Number(line.split(/\s+/)[3]?.match(/:(\d+)$/)?.[1]))
        .filter((port) => Number.isInteger(port) && port > 0)
    return [...new Set(ports)].sort((a, b) => a - b)
}

/** the processes the agent or the terminal started, oldest first, with their ports */
export const parseTasksOutput = (stdout: string): SandboxTask[] => {
    // the marker alone on a line: the shell that runs the command has it in its own line too
    const lines = stdout.split('\n')
    const markerAt = lines.findIndex((line) => line.trim() === TASKS_PORTS_MARKER)
    const parentsAt = lines.findIndex((line) => line.trim() === TASKS_PARENTS_MARKER)
    const processLines = markerAt === -1 ? lines : lines.slice(0, markerAt)
    const ports =
        markerAt === -1
            ? new Map<number, number[]>()
            : parseListeningPorts(
                  lines.slice(markerAt + 1, parentsAt > markerAt ? parentsAt : undefined).join('\n')
              )
    const parents = new Map<number, number>()
    if (parentsAt !== -1) {
        for (const line of lines.slice(parentsAt + 1)) {
            const match = line.trim().match(/^(\d+)\s+(\d+)$/)
            if (match) parents.set(Number(match[1]), Number(match[2]))
        }
    }
    return processLines
        .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/))
        .filter((match): match is RegExpMatchArray => Boolean(match))
        .map((match) => ({
            pid: Number(match[1]),
            elapsedSeconds: Number(match[2]),
            command: (match[3] ?? '').slice(0, 500),
            ports: [] as number[],
        }))
        .filter(
            (task) =>
                task.pid !== 1 &&
                !SYSTEM_PROCESS.test(task.command) &&
                // the shell that runs this very command
                !task.command.includes(TASKS_PORTS_MARKER)
        )
        .map((task) => {
            const parentPid = parents.get(task.pid)
            return {
                ...task,
                ports: ports.get(task.pid) ?? [],
                ...(parentPid !== undefined && { parentPid }),
            }
        })
}

/** stops a process and its children: TERM first, KILL after about 3 seconds */
export const buildStopTaskCommand = (pid: number): string => {
    const id = String(Math.trunc(pid))
    return [
        `pkill -TERM -P ${id} 2>/dev/null; kill -TERM ${id} 2>/dev/null`,
        `for i in 1 2 3 4 5 6; do kill -0 ${id} 2>/dev/null || exit 0; sleep 0.5; done`,
        `pkill -KILL -P ${id} 2>/dev/null; kill -KILL ${id} 2>/dev/null; true`,
    ].join('; ')
}

/** the most of a process log one read sends (TM3-B) */
export const TASK_LOG_MAX_BYTES = 64 * 1024

/** the first line of a log read: `__DECEMBER_LOG__ <running 0|1> <start> <size>` or `... none` */
export const TASK_LOG_MARKER = '__DECEMBER_LOG__'

/**
 * Reads the log of a running process (TM3-B): the file its output goes to (the process or
 * one of its children writes to a file, e.g. `bun run dev > dev.log 2>&1 &`), else the log
 * of a hands-daemon op with that pid. From `offset` on, or the last 64 KB when the web has
 * none, the file got shorter, or more than 64 KB is new.
 */
export const buildTaskLogCommand = (pid: number, offset?: number): string => {
    const id = String(Math.trunc(pid))
    const from = offset === undefined ? -1 : Math.max(0, Math.trunc(offset))
    const max = TASK_LOG_MAX_BYTES
    return [
        `p=${id}; f=''; r=0; kill -0 $p 2>/dev/null && r=1`,
        `for c in $p $(pgrep -P $p 2>/dev/null); do t=$(readlink /proc/$c/fd/1 2>/dev/null); case "$t" in /*) if [ -f "$t" ]; then f=$t; break; fi;; esac; done`,
        `if [ -z "$f" ]; then for m in \${DECEMBER_OPS_DIR:-/tmp/december-ops}/*.meta.json; do [ -f "$m" ] || continue; if grep -q '"pid":'"$p"'[,}]' "$m"; then f="\${m%.meta.json}.log"; break; fi; done; fi`,
        `if [ -z "$f" ] || [ ! -f "$f" ]; then echo "${TASK_LOG_MARKER} $r none"; exit 0; fi`,
        `s=$(stat -c %s "$f"); o=${from}`,
        `if [ "$o" -lt 0 ] || [ "$o" -gt "$s" ] || [ $((s - o)) -gt ${max} ]; then o=$((s > ${max} ? s - ${max} : 0)); fi`,
        `echo "${TASK_LOG_MARKER} $r $o $s"`,
        `tail -c +$((o + 1)) "$f" 2>/dev/null | head -c $((s - o))`,
        `exit 0`,
    ].join('\n')
}

/** the answer of a log read; `available: false` when the output goes to no file we can read */
export const parseTaskLogOutput = (stdout: string): SandboxTaskLog => {
    const at = stdout.indexOf(TASK_LOG_MARKER)
    const empty = { available: false, running: false, start: 0, offset: 0, data: '' }
    if (at === -1) return empty
    const lineEnd = stdout.indexOf('\n', at)
    const header = stdout
        .slice(at, lineEnd === -1 ? undefined : lineEnd)
        .trim()
        .split(/\s+/)
    const running = header[1] === '1'
    if (header[2] === 'none' || header.length < 4) return { ...empty, running }
    const start = Number(header[2])
    const size = Number(header[3])
    if (!Number.isFinite(start) || !Number.isFinite(size)) return { ...empty, running }
    const data = lineEnd === -1 ? '' : stdout.slice(lineEnd + 1)
    return { available: true, running, start, offset: size, data }
}

export const FILE_LIST_LIMIT = 5000

/** the first line of the file list: the git branch of /workspace (LY5), empty when none */
export const BRANCH_MARKER = '__DECEMBER_BRANCH__'

/** the entry after which the files .gitignore leaves out are listed (greyed in the Editor) */
export const IGNORED_MARKER = '__DECEMBER_IGNORED__'

/**
 * folders that are never listed, ignored or not: installs, builds caches and envs. They
 * hold thousands of files that would push the code out of the FILE_LIST_LIMIT
 */
export const HEAVY_FOLDERS = [
    'node_modules',
    '.git',
    '.next',
    '.nuxt',
    '.svelte-kit',
    '.turbo',
    '.cache',
    '.parcel-cache',
    '.pnpm-store',
    '.gradle',
    '.venv',
    'venv',
    '__pycache__',
    'target',
]

const HEAVY_PRUNE = HEAVY_FOLDERS.map((name) => `-name ${name}`).join(' -o ')
const HEAVY_CASE = HEAVY_FOLDERS.join('|')
const HEAVY_INSIDE = HEAVY_FOLDERS.map((name) => `*/${name}/*`).join('|')

/**
 * the files of /workspace. The first line is the branch (`git symbolic-ref` prints nothing
 * on a detached HEAD or outside git); the paths after it are NUL-separated (`-z`), so a
 * name with a quote or a tab is not quoted by git.
 * - git's files: every tracked one, and the new ones outside the HEAVY_FOLDERS (an install
 *   with no .gitignore); a folder that is a git repo of its own
 *   (create-next-app, `npm create vite` and git init) is one "app/" entry in git's list,
 *   so its own files are listed in its place
 * - then IGNORED_MARKER and the files .gitignore leaves out (.env, dist/), without the
 *   HEAVY_FOLDERS
 * - outside git: find, without the HEAVY_FOLDERS
 * Only plain files are listed: a tracked file that was deleted, and a link that points
 * outside /workspace, are left out, so no row opens a file that is not there
 */
export const FILES_COMMAND = [
    `echo "${BRANCH_MARKER} $(git symbolic-ref --short -q HEAD 2>/dev/null)";`,
    `root=$(pwd -P);`,
    `files() { git -c core.quotepath=off ls-files -z --cached 2>/dev/null;`,
    `git -c core.quotepath=off ls-files -z --others --exclude-standard 2>/dev/null`,
    `| while IFS= read -r -d '' p; do case "/$p" in ${HEAVY_INSIDE}) ;; *) printf '%s\\0' "$p" ;; esac; done; };`,
    `found() { find "\${1:-.}" \\( ${HEAVY_PRUNE} \\) -prune -o \\( -type f -o -type l \\) -print0 2>/dev/null; };`,
    `inside() { git rev-parse --is-inside-work-tree >/dev/null 2>&1; };`,
    `keep() { if [ -L "$1" ]; then r=$(realpath -- "$1" 2>/dev/null) || return 0;`,
    `case "$r" in "$root"/*) [ -f "$r" ] && printf '%s\\0' "$1" ;; esac;`,
    `elif [ -f "$1" ]; then printf '%s\\0' "$1"; fi; return 0; };`,
    `{ if inside; then files | while IFS= read -r -d '' p; do case "$p" in`,
    `*/) (cd -- "$p" 2>/dev/null && if inside; then files; else found; fi)`,
    `| while IFS= read -r -d '' q; do keep "$p\${q#./}"; done ;;`,
    `*) keep "$p" ;; esac; done;`,
    `printf '%s\\0' "${IGNORED_MARKER}";`,
    `git -c core.quotepath=off ls-files -z --others --ignored --exclude-standard --directory 2>/dev/null`,
    `| while IFS= read -r -d '' p; do case "$p" in`,
    `*/) d=\${p%/}; case "\${d##*/}" in ${HEAVY_CASE}) ;;`,
    `*) found "$d" | while IFS= read -r -d '' q; do keep "$q"; done ;; esac ;;`,
    `*) keep "$p" ;; esac; done;`,
    `else found | while IFS= read -r -d '' q; do keep "\${q#./}"; done; fi; }`,
    `| head -z -n ${FILE_LIST_LIMIT + 2}`,
].join(' ')

/** the paths after the branch line: NUL-separated from FILES_COMMAND, one a line before */
const listedPaths = (body: string): string[] =>
    body.includes('\0')
        ? body.split('\0').map((path) => path.replace(/^\.\//, ''))
        : body.split('\n').map((line) => line.trim().replace(/^\.\//, ''))

const isListedPath = (path: string) =>
    path.length > 0 && !path.startsWith('../') && !path.endsWith('/')

/**
 * sorted paths relative to /workspace, at most FILE_LIST_LIMIT (git's files first, so the
 * ignored ones are the ones cut), the ignored ones among them, and the git branch
 */
export const parseFilesOutput = (stdout: string): SessionFileList => {
    const newline = stdout.indexOf('\n')
    const firstLine = newline === -1 ? stdout : stdout.slice(0, newline)
    const hasBranch = firstLine.startsWith(`${BRANCH_MARKER} `)
    const branchName = hasBranch ? firstLine.slice(BRANCH_MARKER.length).trim() : ''
    const entries = listedPaths(hasBranch ? stdout.slice(firstLine.length + 1) : stdout)
    const markerAt = entries.indexOf(IGNORED_MARKER)
    const own = (markerAt === -1 ? entries : entries.slice(0, markerAt)).filter(isListedPath)
    const ownSet = new Set(own)
    const ignored = (markerAt === -1 ? [] : entries.slice(markerAt + 1)).filter(
        (path) => isListedPath(path) && !ownSet.has(path)
    )
    const all = Array.from(new Set([...own, ...ignored]))
    const kept = all.slice(0, FILE_LIST_LIMIT)
    const keptSet = new Set(kept)
    return {
        files: kept.sort(),
        ignored: Array.from(new Set(ignored))
            .filter((path) => keptSet.has(path))
            .sort(),
        truncated: all.length > FILE_LIST_LIMIT,
        branch: branchName && branchName !== 'HEAD' ? branchName : null,
    }
}

export const FILE_SEARCH_LIMIT = 300
export const FILE_SEARCH_LINE_CHARS = 200
// a minified file has lines of megabytes: the machine cuts each line before it is sent
const FILE_SEARCH_LINE_BYTES = 2000

/** the most globs of one "files to include" or "files to exclude" box (FL5) */
export const GLOB_LIMIT = 10
export const GLOB_CHARS = 100

/** a glob from the web: `./` and slashes at the ends taken off; anchored when it has a slash */
const normalizeGlob = (glob: string): { pattern: string; anchored: boolean } => {
    const rooted = /^\.?\//.test(glob)
    const pattern = glob
        .replace(/^(\.\/)+/, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
    return { pattern, anchored: rooted || pattern.includes('/') }
}

/** a glob in JS regex text: `**` any folders, `*` and `?` inside one name, `[...]` a class */
const globBody = (pattern: string): string => {
    let out = ''
    for (let i = 0; i < pattern.length; i++) {
        const char = pattern[i] ?? ''
        if (char === '*' && pattern[i + 1] === '*') {
            if (pattern[i + 2] === '/') {
                out += '(?:.*/)?'
                i += 2
            } else {
                out += '.*'
                i += 1
            }
        } else if (char === '*') {
            out += '[^/]*'
        } else if (char === '?') {
            out += '[^/]'
        } else if (char === '[' && pattern.indexOf(']', i + 2) !== -1) {
            const end = pattern.indexOf(']', i + 2)
            const inner = pattern.slice(i + 1, end).replace(/\\/g, '\\\\')
            out += `[${inner.startsWith('!') ? `^${inner.slice(1)}` : inner}]`
            i = end
        } else {
            out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
        }
    }
    return out
}

/**
 * The globs of a box as one JS regex text for a path relative to /workspace, the same
 * rules as the git pathspecs of toGitPathspecs: a glob with no slash matches a name in any
 * folder (`*.ts`, `node_modules`), one with a slash matches from /workspace (`src/**`); a
 * folder matches the files in it. Null when there are no globs.
 */
export const globsToRegExpSource = (globs: string[] | undefined): string | null => {
    const parts = (globs ?? [])
        .map(normalizeGlob)
        .filter((glob) => glob.pattern.length > 0)
        .map((glob) => `${glob.anchored ? '' : '(?:.*/)?'}${globBody(glob.pattern)}(?:/.*)?`)
    return parts.length > 0 ? `^(?:${parts.join('|')})$` : null
}

/** true when the globs can be used: each one makes a valid regex */
export const areGlobsValid = (globs: string[] | undefined): boolean => {
    const source = globsToRegExpSource(globs)
    if (source === null) return true
    try {
        new RegExp(source)
        return true
    } catch {
        // Intentionally swallowed: a glob like `[z-a]` is not valid, the caller answers 400
        return false
    }
}

/** the globs as quoted git pathspecs: `:(glob)**\/x` and `:(glob)**\/x/**` (a folder) */
export const toGitPathspecs = (data: { include?: string[]; exclude?: string[] }): string[] => {
    const { include, exclude } = data
    const specs = (globs: string[] | undefined, magic: string) =>
        (globs ?? [])
            .map(normalizeGlob)
            .filter((glob) => glob.pattern.length > 0)
            .flatMap((glob) => {
                const pattern = glob.anchored ? glob.pattern : `**/${glob.pattern}`
                return [`:(${magic})${pattern}`, `:(${magic})${pattern}/**`]
            })
            .map(shellQuote)
    return [...specs(include, 'glob'), ...specs(exclude, 'exclude,glob')]
}

/** grep's own leave-outs for globs with no slash (a folder or file name anywhere) */
const toGrepExcludes = (exclude: string[] | undefined): string[] =>
    (exclude ?? [])
        .map(normalizeGlob)
        .filter((glob) => glob.pattern.length > 0 && !glob.anchored)
        .flatMap((glob) => [
            `--exclude=${shellQuote(glob.pattern)}`,
            `--exclude-dir=${shellQuote(glob.pattern)}`,
        ])

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The JS regex text and flags of a search (FL5): fixed text escaped, whole words between
 * non-word letters (grep -w's words: letters, digits and _), `i` unless match case, `g` so
 * a line is searched for every match. The machine matches it one line at a time, so `^`
 * and `$` are the ends of a line and no match goes over a line end.
 */
export const toMatchRegExp = (data: FileMatchOptions): { source: string; flags: string } => {
    const { query, caseSensitive, regex, word } = data
    const text = regex ? query : escapeRegExp(query)
    const source = word ? `(?<![A-Za-z0-9_])(?:${text})(?![A-Za-z0-9_])` : text
    return { source, flags: caseSensitive ? 'g' : 'gi' }
}

/** the regex of a search, or null when JS can not read the pattern */
export const buildMatchRegExp = (data: FileMatchOptions): RegExp | null => {
    const { source, flags } = toMatchRegExp(data)
    try {
        return new RegExp(source, flags)
    } catch {
        // Intentionally swallowed: not a valid pattern, the caller answers 400
        return null
    }
}

/** Replace all (FL5): at most this many files are changed, each at most this big */
export const REPLACE_FILE_LIMIT = 200
export const REPLACE_FILE_BYTES = 1_000_000

/** the node script reads at most this many files for one search or replace */
export const MATCH_SCAN_LIMIT = 20_000

/** the line with the answer of the replace script */
export const REPLACE_MARKER = '__DECEMBER_REPLACE__'

/** the search or replace printed this when the machine has no node */
export const NO_NODE_MARKER = '__DECEMBER_NO_NODE__'

/**
 * The node script of the Search view and Replace all (FL5), run in the machine with the
 * JS regex of toMatchRegExp. It reads NUL-separated file names on stdin; everything else
 * comes as env values: MODE (search or replace), SOURCE and FLAGS, REPLACEMENT, LITERAL=1
 * for fixed text, the globs as regex text (INCLUDE_RE, EXCLUDE_RE). Each file is matched
 * one line at a time (split on \n, line ends kept), so a match never joins two lines.
 * An empty match (`\b`, `(?=x)`) is never a match: it is not counted, not replaced and
 * does not make a line a search result. A link, a file over MAX_BYTES, a binary file,
 * text that is not UTF-8 or a file outside ROOT is left out; at most MAX_SCAN files are
 * read. search prints `path:line:text` lines like `git grep -n`, at most MAX_LINES;
 * replace changes at most MAX_FILES files, expands `$$`, `$&`, `$1`..`$99` and `$<name>`
 * in a regex replacement, and prints REPLACE_MARKER and the counts as JSON.
 */
export const MATCH_NODE_SCRIPT = String.raw`import fs from 'node:fs'
import path from 'node:path'
const env = process.env
const root = fs.realpathSync(env.ROOT)
const pattern = new RegExp(env.SOURCE, env.FLAGS)
const search = env.MODE === 'search'
const literal = env.LITERAL === '1'
const replacement = env.REPLACEMENT || ''
const include = env.INCLUDE_RE ? new RegExp(env.INCLUDE_RE) : null
const exclude = env.EXCLUDE_RE ? new RegExp(env.EXCLUDE_RE) : null
const maxFiles = Number(env.MAX_FILES)
const maxScan = Number(env.MAX_SCAN)
const maxBytes = Number(env.MAX_BYTES)
const maxLines = Number(env.MAX_LINES)
process.stdout.on('error', () => process.exit(0))
const expand = (args) => {
    const match = args[0]
    const last = args[args.length - 1]
    const groups = last !== null && typeof last === 'object' ? last : undefined
    const captures = args.slice(1, groups ? -3 : -2)
    const capture = (n) => (n >= 1 && n <= captures.length ? captures[n - 1] ?? '' : null)
    return replacement.replace(/\$(\$|&|<([^>]*)>|(\d{1,2}))/g, (whole, token, name, digits) => {
        if (token === '$') return '$'
        if (token === '&') return match
        if (name !== undefined) return groups ? groups[name] ?? '' : whole
        const two = capture(Number(digits))
        if (two !== null) return two
        if (digits.length === 2) {
            const one = capture(Number(digits[0]))
            if (one !== null) return one + digits[1]
        }
        return whole
    })
}
const hasMatch = (line) => {
    for (const found of line.matchAll(pattern)) if (found[0] !== '') return true
    return false
}
const readText = (name) => {
    try {
        const file = path.join(root, name)
        const dir = fs.realpathSync(path.dirname(file))
        if (dir !== root && !dir.startsWith(root + path.sep)) return null
        const stat = fs.lstatSync(file)
        if (!stat.isFile() || stat.size > maxBytes) return null
        const bytes = fs.readFileSync(file)
        if (bytes.includes(0)) return null
        const text = bytes.toString('utf8')
        return Buffer.from(text, 'utf8').equals(bytes) ? text : null
    } catch (error) {
        // a file that can not be read is left out
        process.stderr.write(String(error) + '\n')
        return null
    }
}
const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const names = Buffer.concat(chunks).toString('utf8').split('\0').map((name) => name.replace(/^\.\//, '')).filter(Boolean)
const out = []
const paths = []
let scanned = 0
let files = 0
let replacements = 0
scan: for (const name of names) {
    if (include && !include.test(name)) continue
    if (exclude && exclude.test(name)) continue
    if (scanned >= maxScan) break
    if (!search && files >= maxFiles) break
    const text = readText(name)
    if (text === null) continue
    scanned += 1
    const lines = text.split('\n')
    if (search) {
        for (let i = 0; i < lines.length; i++) {
            if (!hasMatch(lines[i])) continue
            out.push(name + ':' + (i + 1) + ':' + lines[i].slice(0, 2000))
            if (out.length >= maxLines) break scan
        }
        continue
    }
    let count = 0
    const next = lines
        .map((line) => line.replace(pattern, (...args) => {
            if (args[0] === '') return ''
            count += 1
            return literal ? replacement : expand(args)
        }))
        .join('\n')
    if (count === 0) continue
    try {
        if (next !== text) fs.writeFileSync(path.join(root, name), next)
    } catch (error) {
        // a file that can not be written is left as it is
        process.stderr.write(String(error) + '\n')
        continue
    }
    files += 1
    replacements += count
    paths.push(name)
}
if (search) {
    if (out.length > 0) process.stdout.write(out.join('\n') + '\n')
} else {
    process.stdout.write(env.MARKER + ' ' + JSON.stringify({ files, replacements, paths }) + '\n')
}
`

/** stops the command with NO_NODE_MARKER when the machine has no node */
const NEED_NODE = `command -v node >/dev/null 2>&1 || { echo ${NO_NODE_MARKER}; exit 0; }`

/** runs MATCH_NODE_SCRIPT on the names it gets on stdin */
const RUN_MATCH_SCRIPT = `node --input-type=module -e "$SCRIPT"`

/** the files of /workspace, NUL-separated: git's list (tracked and new, not ignored) or find */
const FIND_FILES = `find . \\( -name node_modules -o -name .git \\) -prune -o -type f -print0`
const LIST_MATCH_FILES = [
    `{ if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then`,
    `git -c core.quotepath=off ls-files -z --cached --others --exclude-standard;`,
    `else ${FIND_FILES}; fi; } 2>/dev/null`,
].join(' ')

/** the env values of the node match script */
const buildMatchEnvs = (
    data: FileMatchOptions & { mode: 'search' | 'replace'; replacement?: string }
): Record<string, string> => {
    const { mode, replacement = '', regex, include, exclude } = data
    const { source, flags } = toMatchRegExp(data)
    const includeSource = globsToRegExpSource(include)
    const excludeSource = globsToRegExpSource(exclude)
    return {
        SCRIPT: MATCH_NODE_SCRIPT,
        MODE: mode,
        ROOT: '/workspace',
        SOURCE: source,
        FLAGS: flags,
        REPLACEMENT: replacement,
        LITERAL: regex ? '0' : '1',
        MAX_FILES: String(REPLACE_FILE_LIMIT),
        MAX_SCAN: String(MATCH_SCAN_LIMIT),
        MAX_BYTES: String(REPLACE_FILE_BYTES),
        MAX_LINES: String(FILE_SEARCH_LIMIT + 2),
        MARKER: REPLACE_MARKER,
        ...(includeSource ? { INCLUDE_RE: includeSource } : {}),
        ...(excludeSource ? { EXCLUDE_RE: excludeSource } : {}),
    }
}

/**
 * Fixed text with grep: git's files with the globs as pathspecs in a git folder, else grep
 * with node_modules, .git and the excluded names left out. The query is one quoted argument
 * after -e, so it is never read as an option.
 */
const buildFixedGrep = (data: FileMatchOptions & { gitFlags: string; grepFlags: string }) => {
    const { query, caseSensitive, word, include, exclude, gitFlags, grepFlags } = data
    const q = shellQuote(query)
    const options = `${caseSensitive ? '' : ' -i'}${word ? ' -w' : ''}`
    const pathspecs = toGitPathspecs({ include, exclude }).map((spec) => ` ${spec}`)
    const excludes = toGrepExcludes(exclude).map((flag) => ` ${flag}`)
    return {
        git: `git -c core.quotepath=off grep --untracked ${gitFlags} -I --no-color -F${options} -e ${q} --${pathspecs.join('')}`,
        plain: `grep -r${grepFlags}IF${options} --exclude-dir=node_modules --exclude-dir=.git${excludes.join('')} -e ${q} -- .`,
    }
}

/**
 * The Editor's Search view (FL5): at most FILE_SEARCH_LIMIT lines, each cut in the machine.
 * Fixed text in a git folder is git grep -F with the globs as pathspecs; a regex, and fixed
 * text outside git, go through MATCH_NODE_SCRIPT (JS regex, one line at a time, globs
 * checked before the limit). Needs buildFileSearchEnvs.
 */
export const buildFileSearchCommand = (data: FileMatchOptions) => {
    const tail = `| head -n ${FILE_SEARCH_LIMIT + 2} | cut -c1-${FILE_SEARCH_LINE_BYTES}`
    if (data.regex) {
        return `{ ${NEED_NODE}; ${LIST_MATCH_FILES} | ${RUN_MATCH_SCRIPT}; } ${tail}`
    }
    const grep = buildFixedGrep({ ...data, gitFlags: '-n', grepFlags: 'n' })
    return [
        `(if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then ${grep.git};`,
        `else ${NEED_NODE}; ${FIND_FILES} | ${RUN_MATCH_SCRIPT}; fi) 2>/dev/null`,
        tail,
    ].join(' ')
}

/** the env values of the search command */
export const buildFileSearchEnvs = (data: FileMatchOptions): Record<string, string> =>
    buildMatchEnvs({ ...data, mode: 'search' })

/** true when the search or replace said the machine has no node */
export const isNoNodeOutput = (stdout: string): boolean =>
    stdout.split('\n').some((line) => line.trim() === NO_NODE_MARKER)

/** where the query is in a line: indexOf for fixed text, the first non-empty regex match else */
const findMatch = (data: {
    text: string
    query: string
    caseSensitive: boolean
    pattern: RegExp | null
}): { at: number; length: number } => {
    const { text, query, caseSensitive, pattern } = data
    if (!pattern) {
        const at = caseSensitive
            ? text.indexOf(query)
            : text.toLowerCase().indexOf(query.toLowerCase())
        return { at, length: query.length }
    }
    for (const match of text.matchAll(pattern)) {
        if (match[0] !== '') return { at: match.index, length: match[0].length }
    }
    return { at: -1, length: 0 }
}

/** one `path:line:text` line as a match, the text cut to show where it matched */
const toFileSearchMatch = (data: {
    path: string
    line: number
    text: string
    query: string
    caseSensitive: boolean
    pattern: RegExp | null
}): FileSearchMatch => {
    const { path, line, text, query, caseSensitive, pattern } = data
    const trimmed = text.trimStart()
    const { at, length } = findMatch({ text: trimmed, query, caseSensitive, pattern })
    // a match far along the line: the preview starts a little before it
    const start = at > FILE_SEARCH_LINE_CHARS - 80 ? at - 40 : 0
    const preview = trimmed.slice(start, start + FILE_SEARCH_LINE_CHARS)
    const matchStart = at === -1 ? -1 : at - start
    const fits = matchStart >= 0 && matchStart < preview.length
    return {
        path,
        line,
        preview,
        matchStart: fits ? matchStart : -1,
        matchLength: fits ? Math.min(length, preview.length - matchStart) : 0,
    }
}

/** the `path:line:text` lines of the search, at most FILE_SEARCH_LIMIT, and whether there were more */
export const parseFileSearchOutput = (
    data: FileMatchOptions & { stdout: string }
): { matches: FileSearchMatch[]; truncated: boolean } => {
    const { stdout, query, caseSensitive, regex, word } = data
    const pattern = regex || word ? buildMatchRegExp({ query, caseSensitive, regex, word }) : null
    const rows = stdout
        .split('\n')
        // a line of a file with CRLF ends keeps its \r: `.` would not match it
        .map((line) => line.match(/^(?:\.\/)?([^\n]+?):(\d+):([^\n]*)$/))
        .filter((match): match is RegExpMatchArray => Boolean(match))
    return {
        matches: rows.slice(0, FILE_SEARCH_LIMIT).map((match) =>
            toFileSearchMatch({
                path: match[1] ?? '',
                line: Number(match[2]),
                text: (match[3] ?? '').replace(/\r$/, ''),
                query,
                caseSensitive,
                pattern,
            })
        ),
        truncated: rows.length > FILE_SEARCH_LIMIT,
    }
}

/**
 * Replace all (FL5): MATCH_NODE_SCRIPT changes the files. A regex goes over every file of
 * /workspace (git's list or find); fixed text first picks the files with grep -l -F (the
 * same files the Search view shows). The query is quoted; the replacement and the script
 * come as env values (buildReplaceEnvs), never in the text.
 */
export const buildReplaceCommand = (data: FileMatchOptions) => {
    if (data.regex) return `${NEED_NODE}; ${LIST_MATCH_FILES} | ${RUN_MATCH_SCRIPT}`
    const grep = buildFixedGrep({ ...data, gitFlags: '-l -z', grepFlags: 'lZ' })
    return [
        `${NEED_NODE};`,
        `(if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then ${grep.git};`,
        `else ${grep.plain}; fi) 2>/dev/null | ${RUN_MATCH_SCRIPT}`,
    ].join(' ')
}

/** the env values of the replace command */
export const buildReplaceEnvs = (
    data: FileMatchOptions & { replacement: string }
): Record<string, string> => buildMatchEnvs({ ...data, mode: 'replace' })

/** what the replace printed: the counts, no node, or null when it said nothing readable */
export const parseReplaceOutput = (stdout: string): ReplaceResult | 'noNode' | null => {
    if (isNoNodeOutput(stdout)) return 'noNode'
    const line = stdout.split('\n').find((item) => item.startsWith(`${REPLACE_MARKER} `))
    if (!line) return null
    try {
        const parsed = JSON.parse(line.slice(REPLACE_MARKER.length + 1)) as Partial<ReplaceResult>
        if (
            typeof parsed.files !== 'number' ||
            typeof parsed.replacements !== 'number' ||
            !Array.isArray(parsed.paths)
        ) {
            return null
        }
        return {
            files: parsed.files,
            replacements: parsed.replacements,
            paths: parsed.paths.filter((item): item is string => typeof item === 'string'),
        }
    } catch {
        // Intentionally swallowed: not the script's answer, the caller answers 502
        return null
    }
}

/** the project checks of the Problems panel (LS2): each one, and all of them, at most */
export const CHECK_EACH_SECONDS = 120
export const CHECK_TOTAL_SECONDS = 180
/** the most output of one check that is read */
const CHECK_OUTPUT_BYTES = 2_000_000
/** the most problems one check answers with */
export const CHECK_PROBLEM_LIMIT = 500
/** the most files of the output that are looked for in /workspace */
const CHECK_FILE_LIMIT = 2000

const CHECK_SOURCES: Record<string, CheckSource> = {
    tsc: 'tsc',
    eslint: 'eslint',
    ruff: 'ruff',
    govet: 'go vet',
}

/**
 * Runs the project's own checks in /workspace (LS2), each that applies: typescript (a
 * typecheck script of package.json, else tsc when tsconfig.json and node_modules/.bin/tsc
 * are there), eslint (a lint script that runs eslint, else eslint with its config), ruff
 * (with pyproject.toml or ruff.toml) and go vet (with go.mod). bun runs the scripts when
 * the project has bun.lock. Each one is cut at CHECK_EACH_SECONDS and all of them at
 * CHECK_TOTAL_SECONDS. Each output is printed between `<marker> start <source> <command>`
 * and `<marker> end <source>` lines; the marker has the NONCE env value, so a project's
 * output can not end a section.
 */
export const CHECK_SCRIPT = [
    'export NO_COLOR=1 FORCE_COLOR=0 TERM=dumb',
    'M="__DECEMBER_CHECK_${NONCE}__"',
    'start=$SECONDS',
    'run() {',
    '    src=$1; label=$2; shift 2',
    `    left=$((${CHECK_TOTAL_SECONDS} - (SECONDS - start)))`,
    '    [ "$left" -gt 0 ] || return 0',
    `    t=${CHECK_EACH_SECONDS}; [ "$left" -lt "$t" ] && t=$left`,
    '    echo "$M start $src $label"',
    `    timeout -k 5 "$t" "$@" < /dev/null 2>&1 | head -c ${CHECK_OUTPUT_BYTES}`,
    '    echo',
    '    echo "$M end $src"',
    '}',
    'has_script() { [ -f package.json ] && grep -Eq "\\"$1\\"[[:space:]]*:" package.json; }',
    'has_eslint_config() { for f in eslint.config.* .eslintrc*; do [ -e "$f" ] && return 0; done; return 1; }',
    'pm=npm',
    'if { [ -f bun.lock ] || [ -f bun.lockb ]; } && command -v bun >/dev/null 2>&1; then pm=bun; fi',
    'ts=""',
    'for s in typecheck type-check check-types; do if has_script "$s"; then ts=$s; break; fi; done',
    'if [ -n "$ts" ]; then run tsc "$pm run $ts" "$pm" run "$ts"',
    'elif [ -f tsconfig.json ] && [ -x node_modules/.bin/tsc ]; then run tsc "npx --no-install tsc --noEmit -p ." npx --no-install tsc --noEmit -p .',
    'fi',
    `if [ -f package.json ] && grep -Eq '"lint"[[:space:]]*:[[:space:]]*"[^"]*eslint' package.json; then run eslint "$pm run lint" "$pm" run lint`,
    'elif [ -x node_modules/.bin/eslint ] && has_eslint_config; then run eslint "npx --no-install eslint --format unix ." npx --no-install eslint --format unix .',
    'fi',
    'if command -v ruff >/dev/null 2>&1 && { [ -f pyproject.toml ] || [ -f ruff.toml ]; }; then run ruff "ruff check --output-format=concise ." ruff check --output-format=concise .; fi',
    'if [ -f go.mod ] && command -v go >/dev/null 2>&1; then run govet "go vet ./..." go vet ./...; fi',
    'echo "$M done"',
    'exit 0',
].join('\n')

/** the outputs of the checks the check script ran, in order */
export const parseCheckSections = (data: { stdout: string; nonce: string }): CheckSection[] => {
    const { stdout, nonce } = data
    const marker = `__DECEMBER_CHECK_${nonce}__ `
    const sections: CheckSection[] = []
    let current: { source: CheckSource; label: string; lines: string[] } | null = null
    for (const line of stdout.split('\n')) {
        if (line.startsWith(marker)) {
            const [kind, source, ...label] = line.slice(marker.length).trim().split(' ')
            const known = source ? CHECK_SOURCES[source] : undefined
            if (kind === 'start' && known) {
                current = { source: known, label: label.join(' '), lines: [] }
            } else if (kind === 'end' && current) {
                sections.push({
                    source: current.source,
                    label: current.label,
                    output: current.lines.join('\n'),
                })
                current = null
            }
            continue
        }
        current?.lines.push(line)
    }
    // a check cut short by the command timeout still counts as run
    if (current) {
        sections.push({
            source: current.source,
            label: current.label,
            output: current.lines.join('\n'),
        })
    }
    return sections
}

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;?]*[A-Za-z]/g

// `web:typecheck: ` or `@december/web:lint: ` before each line of turbo's output; the task
// starts with a letter, so `src/a.ts:3:1: ` is never read as one
const TURBO_PREFIX = /^(@?[\w./-]+):([A-Za-z][\w-]*(?::[A-Za-z][\w-]*)*):(?: |$)/

/** a line of output with its colours and turbo prefix taken off, and the prefix's package */
export const stripCheckLine = (raw: string): { pkg: string | null; text: string } => {
    const line = raw.replace(ANSI_PATTERN, '').replace(/\r$/, '')
    const prefix = line.match(TURBO_PREFIX)
    if (!prefix) return { pkg: null, text: line }
    const name = prefix[1] ?? ''
    return { pkg: name.split('/').pop() || null, text: line.slice(prefix[0].length) }
}

const TSC_LINE = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/
const TSC_PRETTY_LINE = /^(.+?):(\d+):(\d+) - (error|warning) (TS\d+): (.*)$/
const ESLINT_UNIX_LINE = /^(.+?):(\d+):(\d+): (.*) \[(Error|Warning)(?:\/([^\]]+))?\]$/
const ESLINT_STYLISH_FILE = /^(\/\S+|[\w@.][^\s:]*\.[A-Za-z0-9]+)$/
const ESLINT_STYLISH_LINE = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.*?)(?:\s{2,}(\S+))?\s*$/
const RUFF_LINE = /^(.+?):(\d+):(\d+): (?:([A-Z][A-Z0-9]*\d) )?(?:\[\*\] )?(.*)$/
const GO_VET_LINE = /^(?:vet: )?(.+?\.go):(\d+):(\d+): (.*)$/

const toProblem = (data: {
    pkg: string | null
    file: string
    line: string | undefined
    column: string | undefined
    severity: 'error' | 'warning'
    message: string | undefined
    source: CheckSource
    code: string | null | undefined
}): RawCheckProblem => {
    const { pkg, file, line, column, severity, message, source, code } = data
    return {
        pkg,
        file: file.trim(),
        line: Math.max(1, Number(line) || 1),
        column: Math.max(1, Number(column) || 1),
        severity,
        message: (message ?? '').trim().slice(0, 1000),
        source,
        code: code || null,
    }
}

/** the problems in the output of one check, in the format of its tool (LS2) */
export const parseCheckProblems = (section: CheckSection): RawCheckProblem[] => {
    const { source, output } = section
    const problems: RawCheckProblem[] = []
    // eslint's default (stylish) format: a file line, then its problems under it
    const stylishFile = new Map<string, string>()
    for (const raw of output.split('\n')) {
        const { pkg, text } = stripCheckLine(raw)
        if (!text.trim()) continue
        if (source === 'tsc') {
            const match = text.match(TSC_LINE) ?? text.match(TSC_PRETTY_LINE)
            if (!match) continue
            const [, file, line, column, level, code, message] = match
            problems.push(
                toProblem({
                    pkg,
                    file: file ?? '',
                    line,
                    column,
                    severity: level === 'warning' ? 'warning' : 'error',
                    message,
                    source,
                    code,
                })
            )
        } else if (source === 'eslint') {
            const unix = text.match(ESLINT_UNIX_LINE)
            if (unix) {
                const [, file, line, column, message, level, rule] = unix
                problems.push(
                    toProblem({
                        pkg,
                        file: file ?? '',
                        line,
                        column,
                        severity: level === 'Warning' ? 'warning' : 'error',
                        message,
                        source,
                        code: rule,
                    })
                )
                continue
            }
            const stylish = text.match(ESLINT_STYLISH_LINE)
            const file = stylishFile.get(pkg ?? '')
            if (stylish && file) {
                const [, line, column, level, message, rule] = stylish
                problems.push(
                    toProblem({
                        pkg,
                        file,
                        line,
                        column,
                        severity: level === 'warning' ? 'warning' : 'error',
                        message,
                        source,
                        code: rule,
                    })
                )
                continue
            }
            if (ESLINT_STYLISH_FILE.test(text.trim()) && !/^\s/.test(text)) {
                stylishFile.set(pkg ?? '', text.trim())
            }
        } else if (source === 'ruff') {
            const match = text.match(RUFF_LINE)
            if (!match) continue
            const [, file, line, column, code, message] = match
            problems.push(
                toProblem({
                    pkg,
                    file: file ?? '',
                    line,
                    column,
                    severity: 'error',
                    message,
                    source,
                    code,
                })
            )
        } else {
            const match = text.match(GO_VET_LINE)
            if (!match) continue
            const [, file, line, column, message] = match
            problems.push(
                toProblem({
                    pkg,
                    file: file ?? '',
                    line,
                    column,
                    severity: 'error',
                    message,
                    source,
                    code: null,
                })
            )
        }
    }
    return problems
}

/**
 * a file as a check printed it, as a path to look for from /workspace: `./` taken off, a
 * path in /workspace made relative; null for a path outside it or one that can not be a
 * line of the lookup list
 */
export const toCheckFile = (file: string): string | null => {
    if (!file || /[\t\r\n\0]/.test(file)) return null
    if (file.startsWith('/')) {
        return file.startsWith('/workspace/') ? file.slice('/workspace/'.length) : null
    }
    return file.replace(/^(\.\/)+/, '') || null
}

/** the files of the problems, each (package, file) once, at most CHECK_FILE_LIMIT */
export const collectCheckFiles = (problems: RawCheckProblem[]): CheckFileRef[] => {
    const refs = new Map<string, CheckFileRef>()
    for (const problem of problems) {
        const file = toCheckFile(problem.file)
        if (!file) continue
        const pkg = problem.pkg && /^[\w.-]+$/.test(problem.pkg) ? problem.pkg : null
        const key = `${pkg ?? ''}\t${file}`
        if (!refs.has(key)) refs.set(key, { pkg, file })
        if (refs.size >= CHECK_FILE_LIMIT) break
    }
    return [...refs.values()]
}

/** the key a problem's file has in collectCheckFiles */
export const checkFileKey = (problem: RawCheckProblem): string | null => {
    const file = toCheckFile(problem.file)
    if (!file) return null
    const pkg = problem.pkg && /^[\w.-]+$/.test(problem.pkg) ? problem.pkg : null
    return `${pkg ?? ''}\t${file}`
}

/**
 * Finds the files of the problems in /workspace (LS2). LIST is a file of
 * `<package>\t<file>` lines (put there by the server, never in the command text). Each is
 * looked for under the package's folder (apps/<pkg>, packages/<pkg>, <pkg>) first when the
 * line has one, then as given, then under apps/* and packages/*; the first plain file
 * inside ROOT (realpath) wins. It prints `<line index>\t<path from ROOT>` for each one
 * found, and removes LIST.
 */
export const RESOLVE_CHECK_FILES_SCRIPT = [
    `trap 'rm -f -- "$LIST"' EXIT`,
    'root=$(realpath -- "$ROOT" 2>/dev/null) || exit 0',
    'cd -- "$root" || exit 0',
    'i=0',
    `while IFS= read -r line || [ -n "$line" ]; do`,
    `    p=\${line%%$'\\t'*}; f=\${line#*$'\\t'}`,
    '    set -- "$f"',
    '    [ -n "$p" ] && set -- "apps/$p/$f" "packages/$p/$f" "$p/$f" "$f"',
    '    for c in "$@" apps/*/"$f" packages/*/"$f"; do',
    '        r=$(realpath -- "$root/$c" 2>/dev/null) || continue',
    '        case "$r" in "$root"/*) ;; *) continue ;; esac',
    '        [ -f "$r" ] || continue',
    `        printf '%s\\t%s\\n' "$i" "\${r#"$root"/}"`,
    '        break',
    '    done',
    '    i=$((i + 1))',
    'done < "$LIST"',
    'exit 0',
].join('\n')

/** the lookup list for RESOLVE_CHECK_FILES_SCRIPT */
export const toCheckFileList = (refs: CheckFileRef[]): string =>
    refs.map((ref) => `${ref.pkg ?? ''}\t${ref.file}`).join('\n') + '\n'

/** what the lookup printed: the index of each found file to its path from /workspace */
export const parseResolvedCheckFiles = (stdout: string): Map<number, string> => {
    const found = new Map<number, string>()
    for (const line of stdout.split('\n')) {
        const match = line.match(/^(\d+)\t(.+)$/)
        if (match) found.set(Number(match[1]), match[2] ?? '')
    }
    return found
}

/**
 * the problems whose file was found, each once, in the order of the output, at most
 * CHECK_PROBLEM_LIMIT; truncated when there were more
 */
export const toCheckProblems = (data: {
    problems: RawCheckProblem[]
    refs: CheckFileRef[]
    found: Map<number, string>
}): { problems: CheckProblem[]; truncated: boolean } => {
    const { problems, refs, found } = data
    const pathByKey = new Map<string, string>()
    refs.forEach((ref, index) => {
        const path = found.get(index)
        if (path) pathByKey.set(`${ref.pkg ?? ''}\t${ref.file}`, path)
    })
    const seen = new Set<string>()
    const out: CheckProblem[] = []
    let truncated = false
    for (const problem of problems) {
        const key = checkFileKey(problem)
        const path = key ? pathByKey.get(key) : undefined
        if (!path) continue
        const id = [path, problem.line, problem.column, problem.source, problem.message].join(
            '\u0000'
        )
        if (seen.has(id)) continue
        seen.add(id)
        if (out.length >= CHECK_PROBLEM_LIMIT) {
            truncated = true
            break
        }
        out.push({
            path,
            line: problem.line,
            column: problem.column,
            severity: problem.severity,
            message: problem.message,
            source: problem.source,
            code: problem.code,
        })
    }
    return { problems: out, truncated }
}
