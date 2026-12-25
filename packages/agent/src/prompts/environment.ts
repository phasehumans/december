import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * What the model is told about the machine and the repository at the start of a session.
 * The terminal fills it from this machine (collectLocalEnvironment). A cloud run fills it
 * from the sandbox and passes it to the harness, because the worker's own machine is not
 * the one the agent works on.
 */
export interface EnvironmentInfo {
    /** "linux", "macOS 15.1", "Ubuntu 24.04 (linux)" */
    platform?: string
    /** the shell that runs the bash tool: "bash", "sh", "zsh", "powershell", "cmd" */
    shell?: string
    isGitRepo?: boolean
    /** `owner/name` of the repository the session was started on (cloud runs) */
    repository?: string
    branch?: string
    defaultBranch?: string
    /** `git status --short` from the start of the session, or "" when the tree is clean */
    gitStatus?: string
    /** the top of the file tree, one entry for each line, folders end with "/" */
    tree?: string[]
    /** command line tools found on the machine, by name */
    tools?: string[]
    /** the commands the user saved for the repository, by what they do: setup, test, lint */
    commands?: Record<string, string>
    /** the test sign-in names that are set on the machine of the user, never their values */
    testLogin?: string[]
}

/** the names of a test sign-in, the same ones as the secrets of a cloud session */
const TEST_LOGIN_NAMES = ['TEST_LOGIN_EMAIL', 'TEST_LOGIN_PASSWORD', 'TEST_LOGIN_TOTP']

export const ENVIRONMENT_TREE_MAX_ENTRIES = 200
export const ENVIRONMENT_STATUS_MAX_LINES = 40

/** the tools the model most often needs to know about before it picks a command */
export const ENVIRONMENT_TOOL_NAMES = [
    'git',
    'rg',
    'jq',
    'gh',
    'curl',
    'make',
    'node',
    'bun',
    'npm',
    'pnpm',
    'yarn',
    'deno',
    'python3',
    'python',
    'pip',
    'uv',
    'go',
    'cargo',
    'java',
    'mvn',
    'gradle',
    'ruby',
    'php',
    'docker',
] as const

/** folders that are never worth a line in the tree */
const TREE_SKIP = new Set([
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
])

/**
 * The search command the model must use. Rule: rg when it is there, else git grep in a
 * git repository (with the new files that are not tracked yet), else grep, or
 * Select-String when the shell is PowerShell. The prompt names one command, so the model
 * does not guess. -E: in basic regex, `a|b` and `x+` find nothing and give no error.
 */
export function searchCommandFor(info: EnvironmentInfo): string | undefined {
    if (!info.tools) return undefined
    if (info.tools.includes('rg')) return 'rg'
    if (info.isGitRepo && info.tools.includes('git')) return 'git grep -nE --untracked'
    if (info.shell === 'powershell') return 'Select-String'
    return 'grep -rnE'
}

/** The `<environment>` block at the end of the system prompt */
export function formatEnvironmentBlock(workspaceDir: string, info?: EnvironmentInfo): string {
    const lines: string[] = [`Working directory: ${workspaceDir}`]
    if (info?.platform) lines.push(`Platform: ${info.platform}`)
    if (info?.shell) lines.push(`Shell of the bash tool: ${info.shell}`)
    if (info?.shell === 'powershell') {
        lines.push(
            'The bash tool runs PowerShell here (Git Bash is not installed): write PowerShell, not bash. Windows PowerShell has no `&&` and no `||`.'
        )
    }
    if (info?.shell === 'bash' && info.platform?.startsWith('Windows')) {
        lines.push(
            'The bash tool runs Git Bash here. It prints paths as /c/folder: give the file tools C:/folder.'
        )
    }
    if (info?.isGitRepo !== undefined) {
        if (info.isGitRepo) {
            const facts = ['yes']
            if (info.repository) facts.push(info.repository)
            if (info.branch) facts.push(`branch ${info.branch}`)
            if (info.defaultBranch) facts.push(`default branch ${info.defaultBranch}`)
            lines.push(`Git repository: ${facts.join(', ')}`)
        } else {
            lines.push('Git repository: no')
        }
    }
    if (info?.tools && info.tools.length > 0) {
        lines.push(`Tools found: ${info.tools.join(', ')}`)
        const search = searchCommandFor(info)
        if (search === 'rg') {
            lines.push('Search: use rg (ripgrep).')
        } else if (search) {
            // extended regex has no \d, and says nothing: the search just finds no line
            const digits = search === 'Select-String' ? '' : ' Write [0-9], not \\d.'
            lines.push(`Search: rg is not installed. Use ${search}.${digits}`)
        }
    }
    const commands = Object.entries(info?.commands ?? {})
    if (commands.length > 0) {
        lines.push(
            `Commands of this project, saved by the user:\n${commands.map(([name, command]) => `${name}: ${command}`).join('\n')}`
        )
    }
    if (info?.testLogin && info.testLogin.length > 0) {
        lines.push(
            `Test sign-in: the environment of the user has ${info.testLogin.map((name) => `$${name}`).join(', ')}. To type one into the app, give browser_action the action "type" with only the name as the text, such as "$${info.testLogin[0]}". The browser fills in the value, and the user is asked first. Never print these values.`
        )
    }
    if (info?.isGitRepo && info.gitStatus !== undefined) {
        // not trim(): the first column of the first line is part of the status code
        const all = info.gitStatus
            .replace(/^\n+|\s+$/g, '')
            .split('\n')
            .filter(Boolean)
        // the cut is here, not in the probe, so the cloud probe gets it too
        const shown =
            all.length > ENVIRONMENT_STATUS_MAX_LINES
                ? [
                      ...all.slice(0, ENVIRONMENT_STATUS_MAX_LINES),
                      `... ${all.length - ENVIRONMENT_STATUS_MAX_LINES} more`,
                  ]
                : all
        lines.push(
            shown.length > 0
                ? `Git status at the start of the session (it does not update):\n${shown.join('\n')}`
                : 'Git status at the start of the session: clean'
        )
    }
    if (info?.tree && info.tree.length > 0) {
        const tree =
            info.tree.length > ENVIRONMENT_TREE_MAX_ENTRIES + 1
                ? [
                      ...info.tree.slice(0, ENVIRONMENT_TREE_MAX_ENTRIES),
                      `... ${info.tree.length - ENVIRONMENT_TREE_MAX_ENTRIES} more`,
                  ]
                : info.tree
        lines.push(`Top of the file tree (2 levels):\n${tree.join('\n')}`)
    }
    return `<environment>\n${lines.join('\n')}\n</environment>`
}

const run = (cwd: string, command: string, args: string[], timeoutMs = 1500): string | null => {
    try {
        const result = spawnSync(command, args, {
            cwd,
            encoding: 'utf8',
            timeout: timeoutMs,
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
        })
        if (result.error || result.status !== 0) return null
        return (result.stdout ?? '').replace(/\s+$/, '')
    } catch {
        // Intentionally swallowed: a tool that is missing or slow leaves its line out
        return null
    }
}

/**
 * The folders of PATH, each once. Under WSL the Windows folders (/mnt/c/...) are left out:
 * a file check there takes about 10 ms each, which made this probe take half a second, and
 * the tools in them are .exe files that the names in the list do not match.
 */
function pathFolders(): string[] {
    const wsl = process.platform === 'linux' && /microsoft/i.test(os.release())
    const seen = new Set<string>()
    for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)) {
        if (!dir || seen.has(dir)) continue
        if (wsl && /^\/mnt\/[a-z]\//i.test(dir)) continue
        seen.add(dir)
    }
    return [...seen]
}

/** the names from the list that are on PATH; reads folders only, starts no program */
export function findTools(names: readonly string[] = ENVIRONMENT_TOOL_NAMES): string[] {
    const dirs = pathFolders()
    const exts =
        process.platform === 'win32'
            ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)
            : ['']
    const found: string[] = []
    for (const name of names) {
        const hit = dirs.some((dir) =>
            exts.some((ext) => {
                try {
                    return fs.statSync(path.join(dir, name + ext)).isFile()
                } catch {
                    // Intentionally swallowed: not in this folder
                    return false
                }
            })
        )
        if (hit) found.push(name)
    }
    return found
}

const isSkippedEntry = (name: string) =>
    TREE_SKIP.has(name) || (name.startsWith('.') && name !== '.github' && name !== '.december')

/** the top 2 levels of a folder: folders first, capped at ENVIRONMENT_TREE_MAX_ENTRIES */
export function readTopOfTree(dir: string, maxEntries = ENVIRONMENT_TREE_MAX_ENTRIES): string[] {
    const list = (target: string): fs.Dirent[] => {
        try {
            return fs
                .readdirSync(target, { withFileTypes: true })
                .filter((entry) => !isSkippedEntry(entry.name))
                .sort((a, b) => {
                    const dirs = Number(b.isDirectory()) - Number(a.isDirectory())
                    return dirs !== 0 ? dirs : a.name.localeCompare(b.name)
                })
        } catch {
            // Intentionally swallowed: a folder that cannot be read has no lines
            return []
        }
    }

    const top = list(dir)
    const lines: string[] = []
    // the first level always fits: the second level shares what is left between the folders
    const topFolders = top.filter((entry) => entry.isDirectory())
    const leftForChildren = Math.max(0, maxEntries - top.length)
    const perFolder =
        topFolders.length > 0 ? Math.max(0, Math.floor(leftForChildren / topFolders.length)) : 0

    for (const entry of top.slice(0, maxEntries)) {
        if (!entry.isDirectory()) {
            lines.push(entry.name)
            continue
        }
        lines.push(`${entry.name}/`)
        if (perFolder === 0) continue
        const children = list(path.join(dir, entry.name))
        for (const child of children.slice(0, perFolder)) {
            lines.push(`  ${child.name}${child.isDirectory() ? '/' : ''}`)
        }
        if (children.length > perFolder) {
            lines.push(`  ... ${children.length - perFolder} more`)
        }
    }
    if (top.length > maxEntries) lines.push(`... ${top.length - maxEntries} more`)
    return lines
}

const platformLabel = (): string => {
    if (process.platform === 'darwin') return `macOS (darwin ${os.release()})`
    if (process.platform === 'win32') return `Windows (${os.release()})`
    return `${process.platform} ${os.release()}`
}

/**
 * The shell the bash tool uses when the caller does not name it: bash when it is on the
 * machine, else the user's shell. The same order as the terminal's own shell choice.
 */
const defaultShellName = (): string => {
    if (process.platform === 'win32') return findTools(['bash']).length > 0 ? 'bash' : 'cmd'
    if (findTools(['bash']).length > 0) return 'bash'
    const userShell = process.env.SHELL ? path.basename(process.env.SHELL) : ''
    return userShell || 'sh'
}

const isHomeOrRoot = (dir: string): boolean => {
    const resolved = path.resolve(dir)
    return resolved === path.parse(resolved).root || resolved === path.resolve(os.homedir())
}

/**
 * Reads the environment of this machine for a terminal session. Each git call has a short
 * timeout, and the home folder and the root get no tree and no git status: both can be
 * very large, and a slow start is worse than a missing line.
 */
export function collectLocalEnvironment(
    workspaceDir: string,
    options: { shell?: string } = {}
): EnvironmentInfo {
    const tools = findTools()
    const info: EnvironmentInfo = {
        platform: platformLabel(),
        shell: options.shell ?? defaultShellName(),
        tools,
    }

    const large = isHomeOrRoot(workspaceDir)
    if (tools.includes('git')) {
        info.isGitRepo = run(workspaceDir, 'git', ['rev-parse', '--is-inside-work-tree']) === 'true'
    } else {
        info.isGitRepo = false
    }

    if (info.isGitRepo) {
        info.branch = run(workspaceDir, 'git', ['branch', '--show-current']) || undefined
        const head = run(workspaceDir, 'git', [
            'symbolic-ref',
            '--short',
            'refs/remotes/origin/HEAD',
        ])
        info.defaultBranch = head ? head.replace(/^origin\//, '') : undefined
        if (!large) {
            const status = run(workspaceDir, 'git', ['status', '--short'], 2500)
            // formatEnvironmentBlock cuts a long status and counts what it left out
            if (status !== null) info.gitStatus = status.split('\n').filter(Boolean).join('\n')
        }
    }

    if (!large) info.tree = readTopOfTree(workspaceDir)
    const testLogin = TEST_LOGIN_NAMES.filter((name) => Boolean(process.env[name]))
    if (testLogin.length > 0) info.testLogin = testLogin
    return info
}
