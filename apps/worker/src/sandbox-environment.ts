/**
 * P3 (cloud): what the model is told about the machine and the repository. The terminal
 * reads its own machine; a cloud run works in the sandbox, so the facts come from there,
 * with one command at the start of the run. A probe that fails gives nothing: the run
 * goes on with no <environment> facts, it does not fail.
 */

import { ENVIRONMENT_TOOL_NAMES, ENVIRONMENT_TREE_MAX_ENTRIES } from '@december/agent'

import { shellQuote } from './shell-quote'

import type { EnvironmentInfo } from '@december/agent'

const MARK = '__DECEMBER_ENV__'

/** the whole probe may take this long; a sandbox that is this slow gets no facts */
export const ENVIRONMENT_PROBE_TIMEOUT_MS = 15_000

/** more changed files than this are not listed (the prompt shows 40 and counts the rest) */
const STATUS_LINES = 400
/** entries read of one folder; a folder with more shows its real count */
const TREE_TOP_ENTRIES = 1000
const TREE_CHILD_ENTRIES = 400

// the same folders as TREE_SKIP in packages/agent/src/prompts/environment.ts (readTopOfTree)
const TREE_SKIP = [
    'node_modules',
    'dist',
    'build',
    'out',
    'target',
    'vendor',
    'coverage',
    '__pycache__',
    'venv',
    'tmp',
]

const TOOL_NAME = /^[A-Za-z0-9._+-]+$/

/**
 * The one command of the probe. It prints marked sections, so lines that a login shell
 * prints before them do no harm, and a cut output is seen by the missing end mark.
 */
export const environmentProbeCommand = (
    workspaceDir: string,
    toolNames: readonly string[] = ENVIRONMENT_TOOL_NAMES
): string => {
    const tools = toolNames.filter((name) => TOOL_NAME.test(name)).join(' ')
    const skip = TREE_SKIP.map((name) => `-name ${name}`).join(' -o ')
    return [
        `cd ${shellQuote(workspaceDir)} 2>/dev/null || { echo '${MARK} nodir'; exit 0; }`,
        `echo '${MARK} facts'`,
        `echo "os=$( . /etc/os-release 2>/dev/null; printf '%s' "\${PRETTY_NAME:-}" )"`,
        'echo "kernel=$(uname -s 2>/dev/null)"',
        'if command -v git >/dev/null 2>&1 && [ "$(git rev-parse --is-inside-work-tree 2>/dev/null)" = "true" ]; then',
        '  echo "git=yes"',
        '  echo "branch=$(git branch --show-current 2>/dev/null)"',
        '  echo "default=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)"',
        // a status that takes too long (a very large repository) leaves its section out
        `  if s=$(timeout 5 git status --short 2>/dev/null); then echo '${MARK} status'; printf '%s\\n' "$s" | head -n ${STATUS_LINES}; fi`,
        'else',
        '  echo "git=no"',
        'fi',
        `echo '${MARK} tools'`,
        `for t in ${tools}; do command -v "$t" >/dev/null 2>&1 && printf '%s ' "$t"; done; echo`,
        `echo '${MARK} tree'`,
        // 2 levels; a skipped folder is not opened. T = top entry, C = child, N and K = counts
        `find . -mindepth 1 -maxdepth 2 \\( \\( ${skip} \\) -o \\( -name '.*' ! -name .github ! -name .december \\) \\) -prune -o -printf '%y\\t%P\\n' 2>/dev/null | awk -F '\\t' '`,
        '  { type = ($1 == "d") ? "d" : "f"; i = index($2, "/") }',
        `  i == 0 { top++; if (top <= ${TREE_TOP_ENTRIES}) print "T\\t" type "\\t" $2; next }`,
        `  { parent = substr($2, 1, i - 1); count[parent]++; if (count[parent] <= ${TREE_CHILD_ENTRIES}) print "C\\t" type "\\t" $2 }`,
        '  END { print "N\\t" top + 0; for (p in count) print "K\\t" count[p] "\\t" p }',
        "'",
        `echo '${MARK} end'`,
    ].join('\n')
}

interface TreeEntry {
    name: string
    isDir: boolean
}

const byFoldersThenName = (a: TreeEntry, b: TreeEntry): number => {
    const dirs = Number(b.isDir) - Number(a.isDir)
    return dirs !== 0 ? dirs : a.name.localeCompare(b.name)
}

/**
 * The tree lines of the prompt from the raw listing of the probe, with the rules of
 * readTopOfTree: folders first, the first level always fits, and the second level shares
 * what is left between the folders.
 */
export const buildTreeLines = (
    rows: string[],
    maxEntries: number = ENVIRONMENT_TREE_MAX_ENTRIES
): string[] => {
    const top: TreeEntry[] = []
    const children = new Map<string, TreeEntry[]>()
    const childTotals = new Map<string, number>()
    let topTotal = 0

    for (const row of rows) {
        const [kind, second, ...rest] = row.split('\t')
        const third = rest.join('\t')
        if (kind === 'T' && third) {
            top.push({ name: third, isDir: second === 'd' })
        } else if (kind === 'C' && third) {
            const slash = third.indexOf('/')
            if (slash <= 0) continue
            const parent = third.slice(0, slash)
            const list = children.get(parent) ?? []
            list.push({ name: third.slice(slash + 1), isDir: second === 'd' })
            children.set(parent, list)
        } else if (kind === 'N') {
            topTotal = Number.parseInt(second ?? '', 10) || 0
        } else if (kind === 'K' && third) {
            childTotals.set(third, Number.parseInt(second ?? '', 10) || 0)
        }
    }

    top.sort(byFoldersThenName)
    topTotal = Math.max(topTotal, top.length)
    const lines: string[] = []
    const topFolders = top.filter((entry) => entry.isDir)
    const leftForChildren = Math.max(0, maxEntries - top.length)
    const perFolder =
        topFolders.length > 0 ? Math.max(0, Math.floor(leftForChildren / topFolders.length)) : 0

    for (const entry of top.slice(0, maxEntries)) {
        if (!entry.isDir) {
            lines.push(entry.name)
            continue
        }
        lines.push(`${entry.name}/`)
        if (perFolder === 0) continue
        const list = (children.get(entry.name) ?? []).sort(byFoldersThenName)
        const total = Math.max(childTotals.get(entry.name) ?? 0, list.length)
        for (const child of list.slice(0, perFolder)) {
            lines.push(`  ${child.name}${child.isDir ? '/' : ''}`)
        }
        if (total > perFolder) lines.push(`  ... ${total - perFolder} more`)
    }
    if (topTotal > maxEntries) lines.push(`... ${topTotal - maxEntries} more`)
    return lines
}

/** the facts in the output of the probe command, or undefined when it is not whole */
export const parseEnvironmentProbe = (output: string): EnvironmentInfo | undefined => {
    if (typeof output !== 'string') return undefined
    const sections = new Map<string, string[]>()
    let current: string[] | null = null
    let ended = false
    for (const line of output.replace(/\r\n/g, '\n').split('\n')) {
        if (line.startsWith(`${MARK} `)) {
            const name = line.slice(MARK.length + 1).trim()
            if (name === 'end') {
                ended = true
                break
            }
            if (name === 'nodir') return undefined
            current = []
            sections.set(name, current)
            continue
        }
        current?.push(line)
    }
    // no end mark: the output was cut, or the command did not run to its end
    if (!ended || !sections.has('facts')) return undefined

    const facts = new Map<string, string>()
    for (const line of sections.get('facts') ?? []) {
        const at = line.indexOf('=')
        if (at > 0) facts.set(line.slice(0, at), line.slice(at + 1).trim())
    }

    const info: EnvironmentInfo = { shell: 'bash' }
    const os = facts.get('os')
    const kernel = (facts.get('kernel') || '').toLowerCase()
    if (os && kernel) info.platform = `${os} (${kernel})`
    else if (os || kernel) info.platform = os || kernel

    const git = facts.get('git')
    if (git === 'yes' || git === 'no') info.isGitRepo = git === 'yes'
    if (info.isGitRepo) {
        if (facts.get('branch')) info.branch = facts.get('branch')
        const head = facts.get('default')
        if (head) info.defaultBranch = head.replace(/^origin\//, '')
        const status = sections.get('status')
        // lines keep their first column: it is part of the status code
        if (status) info.gitStatus = status.filter((line) => line.trim()).join('\n')
    }

    const tools = sections.get('tools')
    if (tools) {
        const found = new Set(tools.join(' ').split(/\s+/).filter(Boolean))
        // the order of the list, and nothing the list does not name
        info.tools = ENVIRONMENT_TOOL_NAMES.filter((name) => found.has(name))
    }

    const tree = sections.get('tree')
    if (tree) info.tree = buildTreeLines(tree.filter(Boolean))
    return info
}

export interface ProbeSandboxEnvironmentInput {
    workspaceDir: string
    /** runs one command in the sandbox and gives all of its output */
    exec: (command: string) => Promise<{ exitCode: number | null; output: string }>
}

/**
 * Reads the environment of the sandbox with one command. Never throws: a sandbox that is
 * not connected, a time limit or an output nobody can read gives undefined.
 */
export const probeSandboxEnvironment = async (
    data: ProbeSandboxEnvironmentInput
): Promise<EnvironmentInfo | undefined> => {
    const { workspaceDir, exec } = data
    try {
        const { output } = await exec(environmentProbeCommand(workspaceDir))
        return parseEnvironmentProbe(output)
    } catch (error) {
        console.warn(
            '[AGENT EXECUTION] the environment probe failed, the run goes on without it:',
            (error as Error)?.message || error
        )
        return undefined
    }
}
