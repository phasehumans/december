import { exec, spawn, spawnSync } from 'node:child_process'
import nodeFs from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { promisify } from 'node:util'

import { PlatformAdapter, BashExecOptions, LspClient } from '@december/agent'
import { getWorkspaceIgnores, isPathIgnored } from '@december/shared'
import {
    BASH_DEFAULT_WAIT_SECONDS,
    createLocalBashOperations,
    killProcessGroup,
    spawnShellCommand,
} from '@december/tools'
import fg from 'fast-glob'

import {
    getDisplayOutput,
    taskManager,
    type BackgroundTask,
    type TaskBackgroundReason,
} from './task-manager'

import type { BackgroundTaskInfo } from '@december/shared'

const execAsync = promisify(exec)
const localBashOps = createLocalBashOperations()

export function toTaskInfo(task: BackgroundTask): BackgroundTaskInfo {
    const end = task.completedAt ? task.completedAt.getTime() : Date.now()
    return {
        id: task.id,
        type: task.type === 'subagent' ? 'subagent' : 'shell',
        command: task.command,
        status: task.status,
        exitCode: task.exitCode,
        pid: task.pid,
        role: task.role,
        depth: task.depth,
        turns: task.turns,
        elapsedMs: Math.max(0, end - task.createdAt.getTime()),
    }
}

export let activeScopeDir: string | undefined

export function setActiveScopeDir(dir: string | undefined) {
    activeScopeDir = dir
}

export function getScopedCwd(): string {
    if (activeScopeDir) {
        return path.resolve(process.cwd(), activeScopeDir)
    }
    return process.cwd()
}

export const SERVER_READY_REGEX =
    /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+|listening on (?:port |http)|ready in \d+(?:\.\d+)?\s*(?:m?s)|ready on http|local:\s+http:\/\//i

/** the foreground wait of a call that names none: the bash tool's own default */
export const DEFAULT_BG_TIMEOUT_MS = BASH_DEFAULT_WAIT_SECONDS * 1000
export const DEFAULT_SERVER_READY_DELAY_MS = 2_500

/**
 * the exit code of a command that a signal ended: 128 + the signal number, as a shell
 * reports it. Never null: for the bash tool a null code means "now a background task"
 */
export function exitCodeOf(code: number | null | undefined, signal?: string | null): number {
    if (typeof code === 'number') return code
    const signalNumber = signal ? (os.constants.signals as Record<string, number>)[signal] : 0
    return signalNumber ? 128 + signalNumber : 1
}

let ripgrepAvailable: boolean | undefined

export function isRipgrepAvailable(): boolean {
    if (ripgrepAvailable !== undefined) {
        return ripgrepAvailable
    }
    try {
        const { status } = spawnSync('rg', ['--version'], { stdio: 'ignore' })
        ripgrepAvailable = status === 0
    } catch {
        // Intentionally swallowed: fallback when rg is not available in PATH
        ripgrepAvailable = false
    }
    return Boolean(ripgrepAvailable)
}

/** rg was installed after the first search looked for it */
export function resetRipgrepCheck(): void {
    ripgrepAvailable = undefined
}

const MAX_STREAMED_SEARCH_LINES = 1000

function streamRipgrepFind(
    targetDir: string,
    query: string,
    ignores: string[],
    root: string
): Promise<string> {
    return new Promise((resolve, reject) => {
        const args = ['--files', '--hidden']
        if (query) {
            args.push('-g', query)
            if (!query.endsWith('/') && !query.endsWith('*')) {
                args.push('-g', `${query}/**`)
            }
        }
        for (const ig of ignores) {
            if (ig.includes('!')) continue
            args.push('-g', `!${ig}`)
        }
        args.push(targetDir)

        let child: ReturnType<typeof spawn>
        try {
            child = spawn('rg', args, {
                cwd: root,
                stdio: ['ignore', 'pipe', 'pipe'],
            })
        } catch (err) {
            return reject(err)
        }

        const rl = readline.createInterface({
            input: child.stdout,
            crlfDelay: Infinity,
        })

        const results: string[] = []
        let closed = false

        ;(rl as any).on('line', (line: string) => {
            const trimmed = line.trim()
            if (!trimmed) return
            const relPath = path.isAbsolute(trimmed) ? path.relative(root, trimmed) : trimmed
            results.push(relPath)
            if (results.length >= MAX_STREAMED_SEARCH_LINES && !closed) {
                closed = true
                child.kill()
                resolve(results.join('\n'))
            }
        })

        let stderr = ''
        child.stderr?.on('data', (chunk) => {
            stderr += chunk.toString()
        })
        ;(child as any).on('error', (err: any) => {
            if (!closed) {
                closed = true
                reject(err)
            }
        })
        ;(child as any).on('close', (code: number | null) => {
            if (!closed) {
                closed = true
                if (code === 0 || code === 1) {
                    resolve(results.join('\n'))
                } else {
                    reject(new Error(stderr.trim() || `rg exited with code ${code}`))
                }
            }
        })
    })
}

function streamRipgrepGrep(
    targetDir: string,
    query: string,
    ignores: string[],
    root: string
): Promise<string> {
    return new Promise((resolve, reject) => {
        const args = ['-n', '-H', '--no-heading', '--color=never', '--hidden', '-i']
        for (const ig of ignores) {
            if (ig.includes('!')) continue
            args.push('-g', `!${ig}`)
        }
        args.push('-e', query, targetDir)

        let child: ReturnType<typeof spawn>
        try {
            child = spawn('rg', args, {
                cwd: root,
                stdio: ['ignore', 'pipe', 'pipe'],
            })
        } catch (err) {
            return reject(err)
        }

        const rl = readline.createInterface({
            input: child.stdout,
            crlfDelay: Infinity,
        })

        const results: string[] = []
        let closed = false

        ;(rl as any).on('line', (line: string) => {
            const trimmed = line.trim()
            if (!trimmed) return
            // not the colon of a Windows drive (C:\folder)
            const colonIdx = trimmed.indexOf(':', /^[A-Za-z]:[\\/]/.test(trimmed) ? 2 : 0)
            if (colonIdx !== -1) {
                const rawPath = trimmed.slice(0, colonIdx)
                const rest = trimmed.slice(colonIdx)
                const relPath = path.isAbsolute(rawPath) ? path.relative(root, rawPath) : rawPath
                results.push(relPath + rest)
            } else {
                results.push(trimmed)
            }
            if (results.length >= MAX_STREAMED_SEARCH_LINES && !closed) {
                closed = true
                child.kill()
                resolve(results.join('\n'))
            }
        })

        let stderr = ''
        child.stderr?.on('data', (chunk) => {
            stderr += chunk.toString()
        })
        ;(child as any).on('error', (err: any) => {
            if (!closed) {
                closed = true
                reject(err)
            }
        })
        ;(child as any).on('close', (code: number | null) => {
            if (!closed) {
                closed = true
                if (code === 0 || code === 1) {
                    resolve(results.join('\n'))
                } else {
                    reject(new Error(stderr.trim() || `grep exited with code ${code}`))
                }
            }
        })
    })
}

/**
 * The query of rg in the extended regex of grep. \d is a plain "d" there, and in [...] a
 * backslash is only a backslash, so the search missed lines and gave no error.
 */
export function toExtendedRegex(query: string): string {
    const inBrackets: Record<string, string> = {
        d: '0-9',
        w: '[:alnum:]_',
        s: '[:space:]',
    }
    let out = ''
    // where the text of the open [...] starts, or -1
    let openAt = -1
    for (let i = 0; i < query.length; i++) {
        const char = query[i]!
        const next = query[i + 1] ?? ''
        if (char === '\\' && openAt === -1) {
            out += next === 'd' ? '[0-9]' : next === 'D' ? '[^0-9]' : char + next
            i++
        } else if (char === '\\' && inBrackets[next]) {
            out += inBrackets[next]
            i++
        } else {
            if (openAt === -1 && char === '[') openAt = i + (next === '^' ? 2 : 1)
            // a ] right after the [ is a character, not the end
            else if (char === ']' && i > openAt) openAt = -1
            out += char
        }
    }
    return out
}

export function streamFallbackGrep(
    targetDir: string,
    query: string,
    ignores: string[],
    root: string
): Promise<string> {
    return new Promise((resolve, reject) => {
        // git takes only paths below its own folder, and a target can be one file
        const isFile = nodeFs.statSync(targetDir).isFile()
        const cwd = isFile ? path.dirname(targetDir) : targetDir
        const pattern = toExtendedRegex(query)
        // --no-index: also files git does not track yet, and folders that are no repository
        const child = spawn(
            'git',
            [
                ...['grep', '--no-index', '--exclude-standard', '-nIiE'],
                ...['-e', pattern, '--', isFile ? path.basename(targetDir) : '.'],
            ],
            { cwd, stdio: ['ignore', 'pipe', 'pipe'] }
        )

        const rl = readline.createInterface({
            input: child.stdout,
            crlfDelay: Infinity,
        })

        const results: string[] = []
        let closed = false

        ;(rl as any).on('line', (line: string) => {
            const trimmed = line.trim()
            if (!trimmed) return
            const end = trimmed.indexOf(':')
            if (end === -1) return
            const relPath = path.relative(root, path.join(cwd, trimmed.slice(0, end)))
            if (!isPathIgnored(relPath, ignores)) {
                results.push(relPath + trimmed.slice(end))
                if (results.length >= MAX_STREAMED_SEARCH_LINES && !closed) {
                    closed = true
                    child.kill()
                    resolve(results.join('\n'))
                }
            }
        })
        ;(child as any).on('error', (err: any) => {
            if (!closed) {
                closed = true
                reject(err)
            }
        })
        ;(child as any).on('close', (code: number | null) => {
            if (!closed) {
                closed = true
                if (code === 0 || code === 1) {
                    resolve(results.join('\n'))
                } else {
                    try {
                        const fallback = spawn(
                            'grep',
                            [
                                '-rnIiE',
                                '--exclude-dir=node_modules',
                                '--exclude-dir=.git',
                                '-e',
                                pattern,
                                targetDir,
                            ],
                            { stdio: ['ignore', 'pipe', 'pipe'] }
                        )
                        const fResults: string[] = []
                        const fRl = readline.createInterface({
                            input: fallback.stdout,
                            crlfDelay: Infinity,
                        })
                        let fClosed = false
                        ;(fRl as any).on('line', (fLine: string) => {
                            const trimmed = fLine.trim()
                            if (!trimmed) return
                            fResults.push(trimmed)
                            if (fResults.length >= MAX_STREAMED_SEARCH_LINES && !fClosed) {
                                fClosed = true
                                fallback.kill()
                                resolve(fResults.join('\n'))
                            }
                        })
                        ;(fallback as any).on('close', (fCode: number | null) => {
                            if (!fClosed) {
                                fClosed = true
                                if (fCode === 0 || fCode === 1) {
                                    resolve(fResults.join('\n'))
                                } else {
                                    reject(new Error(`grep exited with code ${fCode}`))
                                }
                            }
                        })
                        ;(fallback as any).on('error', (fErr: any) => {
                            if (!fClosed) {
                                fClosed = true
                                reject(fErr)
                            }
                        })
                    } catch (fallbackErr) {
                        reject(fallbackErr)
                    }
                }
            }
        })
    })
}

export const localOperations: PlatformAdapter = {
    bash: {
        exec: async (command, cwdOrOnData, options = {}) => {
            if (!command || typeof command !== 'string' || !command.trim()) {
                return {
                    exitCode: 1,
                    output: 'Error: The command argument must be a non-empty string.',
                    taskId: undefined,
                }
            }
            const targetCwd = typeof cwdOrOnData === 'string' ? cwdOrOnData : getScopedCwd()
            const actualOptions: BashExecOptions =
                typeof cwdOrOnData === 'function'
                    ? { onData: cwdOrOnData, ...options }
                    : (options ?? {})
            const fallbackTimeoutMs = actualOptions.waitMsBeforeAsync ?? DEFAULT_BG_TIMEOUT_MS
            const serverDelayMs = actualOptions.serverReadyDelayMs ?? DEFAULT_SERVER_READY_DELAY_MS

            return new Promise((resolve, reject) => {
                // bash when the machine has it (T1): the same env, cwd and process group as before
                const child = spawnShellCommand(command, {
                    cwd: targetCwd,
                    detached: process.platform !== 'win32',
                    env: actualOptions.env ?? process.env,
                    stdio: ['ignore', 'pipe', 'pipe'],
                })

                let output = ''
                let resolved = false
                let isBackground = false
                let bgTaskId: string | undefined
                // set when December stops a foreground command, so the result says why
                let stoppedBy: 'interrupt' | 'timeout' | undefined

                const promoteToBackground = (reason: TaskBackgroundReason) => {
                    if (resolved || isBackground) return
                    isBackground = true
                    unregisterForeground()
                    // a background task outlives the turn that started it: Esc no longer
                    // stops it, only /tasks, manage_task, or its own timeout do
                    if (actualOptions.signal) {
                        actualOptions.signal.removeEventListener('abort', onAbort)
                    }
                    const task = taskManager.addTask(command, child, { backgroundedBy: reason })
                    bgTaskId = task.id
                    if (output) {
                        taskManager.appendOutput(task.id, output)
                    }
                    resolved = true
                    resolve({ exitCode: null, output, taskId: task.id })
                }
                // Ctrl+B in the TUI moves this command to the background
                const unregisterForeground = taskManager.registerForeground(() =>
                    promoteToBackground('user')
                )

                let serverReadyTimer: NodeJS.Timeout | undefined
                const checkServerReady = (text: string) => {
                    if (!isBackground && !serverReadyTimer && SERVER_READY_REGEX.test(text)) {
                        serverReadyTimer = setTimeout(() => {
                            promoteToBackground('server')
                        }, serverDelayMs)
                    }
                }

                const handleData = (data: Buffer | string) => {
                    const chunk = typeof data === 'string' ? data : data.toString()
                    output += chunk
                    if (isBackground && bgTaskId) {
                        taskManager.appendOutput(bgTaskId, chunk)
                    } else if (!resolved && actualOptions.onData) {
                        actualOptions.onData(chunk)
                    }
                    checkServerReady(chunk)
                }

                child.stdout?.on('data', handleData)
                child.stderr?.on('data', handleData)

                let timeoutHandle: NodeJS.Timeout | undefined
                if (actualOptions.timeout) {
                    timeoutHandle = setTimeout(() => {
                        if (!isBackground) stoppedBy = 'timeout'
                        if (child.pid) killProcessGroup(child.pid)
                        if (isBackground && bgTaskId) {
                            taskManager.killTask(bgTaskId, 'timeout')
                        } else {
                            try {
                                child.kill('SIGKILL')
                            } catch {
                                // Intentionally swallowed: child kill fallback
                            }
                        }
                    }, actualOptions.timeout * 1000)
                }

                // only reached while the command is in the foreground: moving it to the
                // background removes this listener
                function onAbort() {
                    stoppedBy = 'interrupt'
                    if (child.pid) killProcessGroup(child.pid)
                    try {
                        child.kill('SIGKILL')
                    } catch {
                        // Intentionally swallowed: child kill fallback
                    }
                }

                if (actualOptions.signal) {
                    if (actualOptions.signal.aborted) onAbort()
                    else actualOptions.signal.addEventListener('abort', onAbort, { once: true })
                }

                const bgTimeout =
                    fallbackTimeoutMs > 0 && fallbackTimeoutMs < Infinity
                        ? setTimeout(() => {
                              promoteToBackground('wait')
                          }, fallbackTimeoutMs)
                        : undefined

                if (actualOptions.runInBackground) {
                    promoteToBackground('request')
                }

                const cleanup = () => {
                    unregisterForeground()
                    if (serverReadyTimer) clearTimeout(serverReadyTimer)
                    if (bgTimeout) clearTimeout(bgTimeout)
                    if (timeoutHandle) clearTimeout(timeoutHandle)
                    if (actualOptions.signal)
                        actualOptions.signal.removeEventListener('abort', onAbort)
                }

                const finish = (code: number | null, signal?: string | null) => {
                    cleanup()
                    // a signal leaves no exit code. A null code here would read as "moved to
                    // the background" to the bash tool, so it becomes 128 + the signal number
                    const exitCode = exitCodeOf(code, signal)
                    if (isBackground && bgTaskId) {
                        taskManager.markCompleted(bgTaskId, exitCode)
                    }
                    if (!resolved) {
                        resolved = true
                        if (stoppedBy === 'interrupt') {
                            output += '\n[Stopped: the turn was interrupted.]\n'
                        } else if (stoppedBy === 'timeout') {
                            output += `\n[Stopped: the command ran past its ${actualOptions.timeout} second limit.]\n`
                        }
                        resolve({ exitCode, output })
                    }
                }

                ;(child as any).on('close', finish)
                ;(child as any).on('exit', (code: number | null, signal: string | null) => {
                    // Fallback in case streams remain open after process exit
                    setTimeout(() => finish(code, signal), 50)
                })
                ;(child as any).on('error', (err: any) => {
                    cleanup()
                    if (isBackground && bgTaskId) {
                        taskManager.markCompleted(bgTaskId, 1)
                    }
                    if (!resolved) {
                        resolved = true
                        const errMsg = `\nFailed to start process: ${err?.message || err}\n`
                        output += errMsg
                        resolve({ exitCode: 1, output })
                    }
                })
            })
        },
        getTaskStatus: async (taskId) => {
            const task = taskManager.getTask(taskId)
            if (!task) throw new Error(`no task with id ${taskId}. Use action "list".`)
            return { ...toTaskInfo(task), output: getDisplayOutput(task) }
        },
        killTask: async (taskId) => {
            return taskManager.killTask(taskId, 'agent')
        },
        listTasks: async () => taskManager.getTasks().map(toTaskInfo),
        readTaskOutput: async (taskId, filter) => {
            const task = taskManager.getTask(taskId)
            if (!task) throw new Error(`no task with id ${taskId}. Use action "list".`)
            let regex: RegExp | undefined
            if (filter) {
                try {
                    regex = new RegExp(filter)
                } catch (err: any) {
                    throw new Error(`invalid filter regex: ${err?.message || err}`, { cause: err })
                }
            }
            const result = taskManager.readNewOutput(taskId, regex)
            return {
                status: task.status,
                exitCode: task.exitCode,
                output: result?.output ?? '',
                missedChars: result?.missedChars ?? 0,
            }
        },
    } as any,
    fs: {
        readFile: async (filepath) => {
            const root = getScopedCwd()
            const absolutePath = path.isAbsolute(filepath) ? filepath : path.resolve(root, filepath)
            return fs.readFile(absolutePath, 'utf8')
        },
        writeFile: async (filepath, content) => {
            const root = getScopedCwd()
            const absolutePath = path.isAbsolute(filepath) ? filepath : path.resolve(root, filepath)
            await fs.mkdir(path.dirname(absolutePath), { recursive: true })
            await fs.writeFile(absolutePath, content, 'utf8')
        },
        readdir: async (dirPath) => {
            const root = getScopedCwd()
            const absolutePath = path.isAbsolute(dirPath) ? dirPath : path.resolve(root, dirPath)
            const entries = await fs.readdir(absolutePath, { withFileTypes: true })
            const ignores = getWorkspaceIgnores(root)
            return entries
                .filter((entry) => !isPathIgnored(entry.name, ignores))
                .map((entry) => {
                    const type = entry.isDirectory() ? 'DIR ' : 'FILE'
                    return `[${type}] ${entry.name}`
                })
        },
        mkdir: async (dirPath, options) => {
            const root = getScopedCwd()
            const absolutePath = path.isAbsolute(dirPath) ? dirPath : path.resolve(root, dirPath)
            await fs.mkdir(absolutePath, options)
        },
        exists: async (filepath) => {
            const root = getScopedCwd()
            const absolutePath = path.isAbsolute(filepath) ? filepath : path.resolve(root, filepath)
            try {
                await fs.access(absolutePath)
                return true
            } catch {
                return false
            }
        },
    },
    search: {
        find: async (dirPath, query) => {
            const root = getScopedCwd()
            const targetDir = path.isAbsolute(dirPath) ? dirPath : path.resolve(root, dirPath)
            const ignores = getWorkspaceIgnores(root)
            if (isRipgrepAvailable()) {
                try {
                    return await streamRipgrepFind(targetDir, query, ignores, root)
                } catch (err: any) {
                    if (err.code === 'ENOENT') throw err
                    // Intentionally swallowed: fallback to fast-glob on unexpected ripgrep error
                }
            }
            const files = await fg([query], {
                cwd: targetDir,
                ignore: ignores,
                dot: true,
            })
            return files.join('\n')
        },
        grep: async (dirPath, query) => {
            const root = getScopedCwd()
            const targetDir = path.isAbsolute(dirPath) ? dirPath : path.resolve(root, dirPath)
            const ignores = getWorkspaceIgnores(root)
            if (isRipgrepAvailable()) {
                return await streamRipgrepGrep(targetDir, query, ignores, root)
            }
            return await streamFallbackGrep(targetDir, query, ignores, root)
        },
    },
    env: {
        cwd: () => getScopedCwd(),
        get: (key) => process.env[key],
        setCwd: (dir: string) => {
            if (dir === process.cwd()) {
                setActiveScopeDir(undefined)
            } else {
                setActiveScopeDir(dir)
            }
        },
    },
    ui: {
        askQuestion: async () => {
            throw new Error('Not implemented here')
        },
        reviewArtifact: async () => {
            return { action: 'proceed' }
        },
        // will be monkey-patched by use-agent-session.tsx
        requestPermission: async () => {
            return { block: false }
        },
    },
    browser: {
        navigate: async (url: string) => {
            const { browserRunner } = await import('./utils/browser')
            return browserRunner.navigate(url)
        },
        action: async (params: any) => {
            const { browserRunner } = await import('./utils/browser')
            return browserRunner.action(params)
        },
        close: async () => {
            const { browserRunner } = await import('./utils/browser')
            return browserRunner.close()
        },
    },
    diagnostics: {
        getDiagnostics: async (filePath?: string) => {
            const client = await getOrLaunchLspClient()
            if (!client) return []
            return client.getDiagnostics(filePath)
        },
    },
    lsp: {
        getDefinition: async (filePath: string, line: number, column: number) => {
            const client = await getOrLaunchLspClient()
            if (!client) return []
            return client.getDefinition(filePath, line, column)
        },
        getReferences: async (filePath: string, line: number, column: number) => {
            const client = await getOrLaunchLspClient()
            if (!client) return []
            return client.getReferences(filePath, line, column)
        },
        getOutline: async (filePath: string) => {
            const client = await getOrLaunchLspClient()
            if (!client) return []
            return client.getOutline(filePath)
        },
        getDiagnostics: async (filePath?: string) => {
            const client = await getOrLaunchLspClient()
            if (!client) return []
            return client.getDiagnostics(filePath)
        },
        shutdown: async () => {
            if (activeLspClient) {
                await activeLspClient.shutdown()
                activeLspClient = null
                activeLspWorkspace = null
            }
        },
    },
    subagentTracker: {
        registerSubagentTask: (opts) => taskManager.addSubagentTask(opts),
        appendOutput: (id, chunk) => taskManager.appendOutput(id, chunk),
        setTurns: (id, turns) => taskManager.setTurns(id, turns),
        markCompleted: (id, code) => taskManager.markCompleted(id, code),
        getTask: (id) => taskManager.getTask(id),
        killTask: (id) => taskManager.killTask(id),
    },
}

let activeLspClient: LspClient | null = null
let activeLspWorkspace: string | null = null

/**
 * The TypeScript server keeps the whole project in memory and rechecks it in the
 * background, so it is stopped after this long without use. The next call starts it again.
 */
const LSP_IDLE_TIMEOUT_MS = 5 * 60_000
let lspIdleTimer: ReturnType<typeof setTimeout> | null = null

function scheduleLspIdleStop(client: LspClient): void {
    if (lspIdleTimer) clearTimeout(lspIdleTimer)
    lspIdleTimer = setTimeout(() => {
        lspIdleTimer = null
        if (activeLspClient !== client) return
        activeLspClient = null
        activeLspWorkspace = null
        client.shutdown().catch(() => {
            // Intentionally swallowed: the server may already have exited
        })
    }, LSP_IDLE_TIMEOUT_MS)
    // An idle timer must not keep December running after the session ends
    lspIdleTimer.unref?.()
}

export function isTypeScriptProject(workspaceDir: string): boolean {
    return (
        nodeFs.existsSync(path.join(workspaceDir, 'tsconfig.json')) ||
        nodeFs.existsSync(path.join(workspaceDir, 'package.json'))
    )
}

export async function getOrLaunchLspClient(customWorkspaceDir?: string): Promise<LspClient | null> {
    const workspaceDir = customWorkspaceDir || getScopedCwd()

    if (activeLspClient && activeLspWorkspace === workspaceDir) {
        scheduleLspIdleStop(activeLspClient)
        return activeLspClient
    }

    if (!isTypeScriptProject(workspaceDir)) {
        return null
    }

    if (activeLspClient) {
        try {
            await activeLspClient.shutdown()
        } catch {
            // Intentionally swallowed: previous client shutdown fallback
        }
        activeLspClient = null
        activeLspWorkspace = null
    }

    const client = new LspClient({ workspaceRoot: workspaceDir })
    activeLspClient = client
    activeLspWorkspace = workspaceDir

    try {
        await client.start()
    } catch {
        // Intentionally swallowed: LSP client start failure fallback
        activeLspClient = null
        activeLspWorkspace = null
        return null
    }

    scheduleLspIdleStop(client)
    return activeLspClient
}

process.on('exit', () => {
    if (activeLspClient) {
        try {
            activeLspClient.shutdown()
        } catch {
            // Intentionally swallowed: process exit shutdown fallback
        }
    }
})
