import { spawn, type SpawnOptions } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** the program that runs a command of the user or the model (see shellArgs) */
export interface CommandShell {
    /** absolute path of the shell */
    path: string
    /** short name for the prompt: "bash", "zsh", "sh", "powershell" */
    name: string
}

export interface ResolveCommandShellInput {
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    /** true when the path is a file that can be run; tests replace it */
    isExecutable?: (file: string) => boolean
}

/** where bash lives when PATH does not name it (a stripped env, a service) */
const BASH_PATHS = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/opt/homebrew/bin/bash']

/** shells that take `-c <command>` and read POSIX syntax. fish, csh, tcsh and nu do not */
const POSIX_SHELLS = new Set(['bash', 'zsh', 'sh', 'dash', 'ash', 'ksh', 'mksh'])

const isExecutableFile = (file: string): boolean => {
    try {
        fs.accessSync(file, fs.constants.X_OK)
        return fs.statSync(file).isFile()
    } catch {
        // Intentionally swallowed: the file is missing or cannot be run
        return false
    }
}

/**
 * The shell on Windows. cmd.exe runs only the first line of a command and reports success,
 * so it is never picked: the bash of Git for Windows, found from git.exe on PATH, else
 * PowerShell. `bin\bash.exe` is the one to use: `usr\bin\bash.exe` starts without ls, head
 * and grep on its PATH. A bash.exe on PATH is not used, as it can be the one of WSL, which
 * sees other paths.
 */
const resolveWindowsShell = (
    env: NodeJS.ProcessEnv,
    isExecutable: (file: string) => boolean
): CommandShell | null => {
    const { win32 } = path
    const pathDirs = (env.PATH ?? env.Path ?? '')
        .split(win32.delimiter)
        .map((dir) => dir.replace(/^"|"$/g, ''))
        .filter((dir) => dir && win32.isAbsolute(dir))

    // git.exe is in `cmd`, `bin` or `mingw64\bin` of the install
    const roots = pathDirs
        .filter((dir) => isExecutable(win32.join(dir, 'git.exe')))
        .flatMap((dir) => [win32.join(dir, '..'), win32.join(dir, '..', '..')])
    if (env.ProgramFiles) roots.push(win32.join(env.ProgramFiles, 'Git'))
    if (env.LOCALAPPDATA) roots.push(win32.join(env.LOCALAPPDATA, 'Programs', 'Git'))
    // scoop puts a git.exe shim on PATH, away from the install
    if (env.USERPROFILE) {
        roots.push(win32.join(env.USERPROFILE, 'scoop', 'apps', 'git', 'current'))
    }
    for (const root of roots) {
        const file = win32.join(root, 'bin', 'bash.exe')
        if (isExecutable(file)) return { path: file, name: 'bash' }
    }

    const powershells = pathDirs.map((dir) => win32.join(dir, 'pwsh.exe'))
    powershells.push(
        win32.join(
            env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe'
        )
    )
    for (const file of powershells) {
        if (isExecutable(file)) return { path: file, name: 'powershell' }
    }
    return null
}

/**
 * Picks the shell for the bash tool. The tool is named bash and the model writes bash
 * (`[[ ]]`, `set -o pipefail`, `source`), but /bin/sh is dash on Ubuntu and Debian. So:
 * bash when the machine has it, else the user's shell when it reads POSIX syntax, else
 * null, which means spawn's own shell option (/bin/sh). Windows: see resolveWindowsShell.
 */
export function resolveCommandShell(input: ResolveCommandShellInput = {}): CommandShell | null {
    const platform = input.platform ?? process.platform
    const env = input.env ?? process.env
    const isExecutable = input.isExecutable ?? isExecutableFile
    if (platform === 'win32') return resolveWindowsShell(env, isExecutable)

    const userShell = env.SHELL && path.isAbsolute(env.SHELL) ? env.SHELL : undefined
    const userShellName = userShell ? path.basename(userShell) : undefined

    // the user's own bash first, then the bash on PATH, then the usual places.
    // A relative PATH entry is skipped: a file named bash in the project must not run
    const candidates: string[] = []
    if (userShell && userShellName === 'bash') candidates.push(userShell)
    for (const dir of (env.PATH ?? '').split(path.delimiter)) {
        if (dir && path.isAbsolute(dir)) candidates.push(path.join(dir, 'bash'))
    }
    candidates.push(...BASH_PATHS)
    for (const file of candidates) {
        if (isExecutable(file)) return { path: file, name: 'bash' }
    }

    if (userShell && userShellName && POSIX_SHELLS.has(userShellName) && isExecutable(userShell)) {
        return { path: userShell, name: userShellName }
    }
    return null
}

// undefined: not resolved yet. The lookup reads the disk, so it runs once for each process
let commandShell: CommandShell | null | undefined

export function getCommandShell(): CommandShell | null {
    if (commandShell === undefined) commandShell = resolveCommandShell()
    return commandShell
}

/** replaces the resolved shell; undefined resolves it again on the next call. For tests */
export function setCommandShell(shell: CommandShell | null | undefined): void {
    commandShell = shell
}

/** the shell that runs the bash tool's commands: "bash", "zsh", "sh", "powershell" or "cmd" */
export function getCommandShellName(): string {
    const shell = getCommandShell()
    if (shell) return shell.name
    return process.platform === 'win32' ? 'cmd' : 'sh'
}

/**
 * `powershell -Command` ends with 0 or 1 only, so the last line hands on the exit code of
 * the last program. The first statement must read $? before anything changes it.
 */
const POWERSHELL_EXIT =
    '\nif ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }'

/** the arguments that make a shell run one command, and read no profile */
export const shellArgs = (shell: CommandShell, command: string): string[] =>
    shell.name === 'powershell'
        ? ['-NoProfile', '-NonInteractive', '-Command', command + POWERSHELL_EXIT]
        : ['-c', command]

/** the environment variable that marks each process of one Git Bash command */
const COMMAND_ID = 'DECEMBER_COMMAND_ID'

/** the running Git Bash commands, by the pid of their shell */
const gitBashCommands = new Map<number, { id: string; shell: CommandShell }>()

const spawnGitBash = (command: string, options: SpawnOptions, shell: CommandShell) => {
    const id = randomUUID()
    const child = spawn(shell.path, shellArgs(shell, command), {
        ...options,
        env: { ...(options.env ?? process.env), [COMMAND_ID]: id },
        shell: false,
    })
    const { pid } = child
    if (pid) {
        gitBashCommands.set(pid, { id, shell })
        ;(child as any).on('exit', () => gitBashCommands.delete(pid))
    }
    return child
}

/**
 * Stops the processes with the mark $1, the ones in a process group they lead, and the
 * Windows programs those started.
 */
const STOP_MARKED = `
declare -A marked
for dir in /proc/[0-9]*; do
    while IFS= read -r -d '' entry; do
        if [[ $entry == "${COMMAND_ID}=$1" ]]; then marked[\${dir#/proc/}]=1; break; fi
    done < "$dir/environ"
done 2>/dev/null
args=()
for dir in /proc/[0-9]*; do
    read -r group < "$dir/pgid" && read -r winpid < "$dir/winpid" || continue
    if [[ \${marked[\${dir#/proc/}]} || \${marked[$group]} ]]; then args+=(/PID "$winpid"); fi
done 2>/dev/null
[[ \${#args[@]} -gt 0 ]] && taskkill /F /T "\${args[@]}"
`

/**
 * Git Bash breaks the parent links of Windows, so `taskkill /T` stops the shell and leaves
 * what it started. This runs on its own, so it also ends when December exits right after.
 */
const stopGitBashCommand = (pid: number): void => {
    const running = gitBashCommands.get(pid)
    if (!running) return
    gitBashCommands.delete(pid)
    const child = spawn(running.shell.path, ['-c', STOP_MARKED, 'bash', running.id], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
        // Git Bash must not turn /F and /PID into paths
        env: { ...process.env, MSYS_NO_PATHCONV: '1' },
    })
    ;(child as any).on('error', () => {
        // Intentionally swallowed: taskkill already stopped the shell itself
    })
    child.unref()
}

/**
 * Starts a command in the resolved shell: `<shell> -c <command>`. Not a login shell and
 * not an interactive one, so no profile or rc file is read. cwd, env, stdio and the
 * process group come from the options, as with spawn.
 */
export function spawnShellCommand(
    command: string,
    options: SpawnOptions,
    shell: CommandShell | null = getCommandShell()
): ReturnType<typeof spawn> {
    if (shell && process.platform === 'win32' && shell.name === 'bash') {
        return spawnGitBash(command, options, shell)
    }
    if (shell) return spawn(shell.path, shellArgs(shell, command), { ...options, shell: false })
    return spawn(command, { ...options, shell: true })
}

const trackedDetachedChildPids = new Set<number>()

export function trackDetachedChildPid(pid: number): void {
    trackedDetachedChildPids.add(pid)
}

export function untrackDetachedChildPid(pid: number): void {
    trackedDetachedChildPids.delete(pid)
}

export function killTrackedDetachedChildren(): void {
    for (const pid of trackedDetachedChildPids) {
        killProcessGroup(pid)
    }
    trackedDetachedChildPids.clear()
}

export function killProcessGroup(pid: number): void {
    if (process.platform === 'win32') {
        try {
            stopGitBashCommand(pid)
            const child = spawn(
                path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
                ['/F', '/T', '/PID', String(pid)],
                {
                    stdio: 'ignore',
                    detached: true,
                    windowsHide: true,
                }
            )
            ;(child as any).once?.('error', () => {
                // Intentionally swallowed: Windows taskkill error fallback
            })
        } catch {
            // Intentionally swallowed: Windows taskkill execution failed
        }
    } else {
        try {
            process.kill(-pid, 'SIGKILL')
        } catch {
            // Intentionally swallowed: process group kill failed, falling back to direct PID kill
            try {
                process.kill(pid, 'SIGKILL')
            } catch {
                // Intentionally swallowed: direct process kill fallback if already exited
            }
        }
    }
}

export const killProcessTree = killProcessGroup

export function createLocalBashOperations(config: { shell?: CommandShell | null } = {}) {
    return {
        exec: async (
            command: string,
            cwd: string,
            options: {
                onData: (chunk: string | Buffer) => void
                signal?: AbortSignal
                timeout?: number
                env?: NodeJS.ProcessEnv
            }
        ) => {
            return new Promise<{ exitCode: number | null; output: string; taskId?: string }>(
                (resolve, reject) => {
                    const child = spawnShellCommand(
                        command,
                        {
                            cwd,
                            detached: process.platform !== 'win32',
                            env: options.env ?? process.env,
                            stdio: ['ignore', 'pipe', 'pipe'],
                        },
                        config.shell === undefined ? getCommandShell() : config.shell
                    )

                    if (child.pid) trackDetachedChildPid(child.pid)

                    let output = ''
                    let resolved = false
                    const handleData = (data: Buffer | string) => {
                        const chunk = typeof data === 'string' ? data : data.toString()
                        output += chunk
                        options.onData(chunk)
                    }

                    child.stdout?.on('data', handleData)
                    child.stderr?.on('data', handleData)

                    let timedOut = false
                    let timeoutHandle: NodeJS.Timeout | undefined

                    if (options.timeout) {
                        timeoutHandle = setTimeout(() => {
                            timedOut = true
                            if (child.pid) killProcessGroup(child.pid)
                        }, options.timeout * 1000)
                    }

                    const onAbort = () => {
                        if (child.pid) killProcessGroup(child.pid)
                    }

                    if (options.signal) {
                        if (options.signal.aborted) onAbort()
                        else options.signal.addEventListener('abort', onAbort, { once: true })
                    }

                    const cleanup = () => {
                        if (child.pid) untrackDetachedChildPid(child.pid)
                        if (timeoutHandle) clearTimeout(timeoutHandle)
                        if (options.signal) options.signal.removeEventListener('abort', onAbort)
                    }

                    const finish = (code: number | null) => {
                        if (resolved) return
                        resolved = true
                        cleanup()

                        if (timedOut) {
                            return reject(new Error('timeout'))
                        }
                        if (options.signal?.aborted) {
                            return reject(new Error('aborted'))
                        }

                        resolve({ exitCode: code, output })
                    }

                    ;(child as any).on('close', finish)
                    ;(child as any).on('exit', (code: number | null) => {
                        // Fallback in case streams remain open after process exit
                        setTimeout(() => finish(code), 50)
                    })
                    ;(child as any).on('error', (err: any) => {
                        if (resolved) return
                        resolved = true
                        cleanup()
                        reject(err)
                    })
                }
            )
        },
    }
}
