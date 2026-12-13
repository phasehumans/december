import { WALLET_HELPER_MODEL } from '@december/shared'

import type {
    FileSearchMatch,
    CodeSearchMatch,
    SandboxTask,
    SandboxTaskLog,
} from './sessioncommand.types'

/**
 * The model behind the commands that need one on the server (/btw, /compact, titles):
 * a small call on December credits, Claude Haiku 5.5
 */
export const COMMAND_MODEL = WALLET_HELPER_MODEL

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

/** the files of /workspace: git's list (tracked and new, not ignored), else find */
export const FILES_COMMAND = [
    `(git -c core.quotepath=off ls-files --cached --others --exclude-standard 2>/dev/null`,
    `|| find . -type f -not -path './.git/*' -not -path '*/node_modules/*' 2>/dev/null)`,
    `| head -n ${FILE_LIST_LIMIT + 1}`,
].join(' ')

/** sorted paths relative to /workspace, at most FILE_LIST_LIMIT */
export const parseFilesOutput = (stdout: string): { files: string[]; truncated: boolean } => {
    const paths = Array.from(
        new Set(
            stdout
                .split('\n')
                .map((line) => line.trim().replace(/^\.\//, ''))
                .filter((line) => line.length > 0 && !line.startsWith('../'))
        )
    )
    const truncated = paths.length > FILE_LIST_LIMIT
    return { files: paths.slice(0, FILE_LIST_LIMIT).sort(), truncated }
}

export const FILE_SEARCH_LIMIT = 300
export const FILE_SEARCH_LINE_CHARS = 200
// a minified file has lines of megabytes: the machine cuts each line before it is sent
const FILE_SEARCH_LINE_BYTES = 2000

/**
 * the Editor's Search view: fixed text in /workspace. git's files (tracked and new, not
 * ignored) when it is a git folder, else grep with node_modules and .git left out. The
 * text is one quoted argument after -e, so it is never read as an option.
 */
export const buildFileSearchCommand = (data: { query: string; caseSensitive: boolean }) => {
    const { query, caseSensitive } = data
    const q = shellQuote(query)
    const ignoreCase = caseSensitive ? '' : ' -i'
    return [
        `(if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then`,
        `git -c core.quotepath=off grep --untracked -n -I --no-color -F${ignoreCase} -e ${q} --;`,
        `else grep -rnIF${ignoreCase} --exclude-dir=node_modules --exclude-dir=.git -e ${q} -- .;`,
        `fi) 2>/dev/null | head -n ${FILE_SEARCH_LIMIT + 1} | cut -c1-${FILE_SEARCH_LINE_BYTES}`,
    ].join(' ')
}

/** one `path:line:text` line as a match, the text cut to show where it matched */
const toFileSearchMatch = (data: {
    path: string
    line: number
    text: string
    query: string
    caseSensitive: boolean
}): FileSearchMatch => {
    const { path, line, text, query, caseSensitive } = data
    const trimmed = text.trimStart()
    const at = caseSensitive
        ? trimmed.indexOf(query)
        : trimmed.toLowerCase().indexOf(query.toLowerCase())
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
        matchLength: fits ? Math.min(query.length, preview.length - matchStart) : 0,
    }
}

/** the matches of git grep or grep, at most FILE_SEARCH_LIMIT, and whether there were more */
export const parseFileSearchOutput = (data: {
    stdout: string
    query: string
    caseSensitive: boolean
}): { matches: FileSearchMatch[]; truncated: boolean } => {
    const { stdout, query, caseSensitive } = data
    const rows = stdout
        .split('\n')
        .map((line) => line.match(/^(?:\.\/)?(.+?):(\d+):(.*)$/))
        .filter((match): match is RegExpMatchArray => Boolean(match))
    return {
        matches: rows.slice(0, FILE_SEARCH_LIMIT).map((match) =>
            toFileSearchMatch({
                path: match[1] ?? '',
                line: Number(match[2]),
                text: match[3] ?? '',
                query,
                caseSensitive,
            })
        ),
        truncated: rows.length > FILE_SEARCH_LIMIT,
    }
}
