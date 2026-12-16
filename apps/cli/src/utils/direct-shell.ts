import { spawn, type ChildProcess } from 'node:child_process'

import { spawnShellCommand } from '@december/tools'

import { SERVER_READY_REGEX } from '../local-operations'
import { taskManager } from '../task-manager'

export interface DirectShellOptions {
    timeoutMs?: number // Default: 20,000ms
    serverReadyDelayMs?: number // Default: 2,500ms
    onData?: (chunk: string) => void
    onBackground?: (taskId: string) => void
}

export interface DirectShellResult {
    output: string
    exitCode: number
    isBackground: boolean
    taskId?: string
}

export function startDirectCommand(command: string, options: DirectShellOptions = {}) {
    const { timeoutMs = 20_000, serverReadyDelayMs = 2_500, onData, onBackground } = options

    let output = ''
    let isBackground = false
    let bgTaskId: string | undefined
    let isAborted = false

    const isWindows = process.platform === 'win32'
    const spawnOptions = {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
        detached: !isWindows,
    }
    // the same shell as the bash tool: /bin/bash is not on every machine (NixOS, Alpine)
    const child: ChildProcess = isWindows
        ? spawn('cmd.exe', ['/d', '/s', '/c', command], spawnOptions)
        : spawnShellCommand(command, spawnOptions)

    // Immediately close stdin so direct commands don't stall waiting on stdin EOF
    try {
        child.stdin?.end?.()
    } catch {
        // Intentionally swallowed: stdin might already be closed or unavailable
    }

    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    let serverReadyTimer: ReturnType<typeof setTimeout> | null = null

    const promise = new Promise<DirectShellResult>((resolve) => {
        let closed = false

        const promoteToBackground = () => {
            if (closed || isBackground) return
            isBackground = true
            unregisterForeground()
            if (timeoutTimer) clearTimeout(timeoutTimer)
            if (serverReadyTimer) clearTimeout(serverReadyTimer)
            // startedBy user: its end is told to the model, but starts no turn
            const task = taskManager.addTask(command, child, { startedBy: 'user' })
            bgTaskId = task.id
            if (output) {
                taskManager.appendOutput(task.id, output)
            }
            if (onBackground) {
                onBackground(task.id)
            }
            resolve({
                output,
                exitCode: 0,
                isBackground: true,
                taskId: task.id,
            })
        }

        // Ctrl+B in the TUI moves this command to the background
        const unregisterForeground = taskManager.registerForeground(promoteToBackground)

        const checkServerReady = (str: string) => {
            if (!isBackground && !serverReadyTimer && SERVER_READY_REGEX.test(str)) {
                serverReadyTimer = setTimeout(() => {
                    promoteToBackground()
                }, serverReadyDelayMs)
            }
        }

        child.stdout?.on('data', (data: Buffer | string) => {
            const str = typeof data === 'string' ? data : data.toString('utf8')
            output += str
            if (isBackground && bgTaskId) {
                taskManager.appendOutput(bgTaskId, str)
            } else if (onData) {
                onData(str)
            }
            checkServerReady(str)
        })

        child.stderr?.on('data', (data: Buffer | string) => {
            const str = typeof data === 'string' ? data : data.toString('utf8')
            output += str
            if (isBackground && bgTaskId) {
                taskManager.appendOutput(bgTaskId, str)
            } else if (onData) {
                onData(str)
            }
            checkServerReady(str)
        })
        ;(child as any).on('error', (err: any) => {
            if (closed) return
            closed = true
            unregisterForeground()
            const errStr = `\nFailed to start process: ${err?.message || err}\n`
            output += errStr
            if (onData) onData(errStr)
            if (timeoutTimer) clearTimeout(timeoutTimer)
            if (serverReadyTimer) clearTimeout(serverReadyTimer)
            resolve({
                output,
                exitCode: 1,
                isBackground,
                taskId: bgTaskId,
            })
        })

        const finish = (code: any) => {
            if (closed) return
            closed = true
            unregisterForeground()
            if (timeoutTimer) clearTimeout(timeoutTimer)
            if (serverReadyTimer) clearTimeout(serverReadyTimer)
            const finalCode = isAborted ? 130 : (code ?? 0)
            if (isBackground && bgTaskId) {
                taskManager.markCompleted(bgTaskId, finalCode)
            } else {
                resolve({
                    output,
                    exitCode: finalCode,
                    isBackground: false,
                })
            }
        }

        ;(child as any).on('close', finish)
        ;(child as any).on('exit', (code: any) => {
            // Fallback in case streams remain open after process exit
            setTimeout(() => finish(code), 50)
        })

        if (timeoutMs > 0 && timeoutMs < Infinity) {
            timeoutTimer = setTimeout(() => {
                promoteToBackground()
            }, timeoutMs)
        }
    })

    const abort = () => {
        isAborted = true
        if (timeoutTimer) clearTimeout(timeoutTimer)
        if (serverReadyTimer) clearTimeout(serverReadyTimer)
        if (isBackground && bgTaskId) {
            taskManager.killTask(bgTaskId, 'user')
        } else {
            try {
                if (child.pid) {
                    if (process.platform !== 'win32') {
                        process.kill(-child.pid, 'SIGINT')
                    } else {
                        child.kill('SIGINT')
                    }
                } else {
                    child.kill()
                }
            } catch {
                try {
                    child.kill()
                } catch {
                    // Intentionally swallowed: ignore process kill error if already exited
                }
            }
        }
    }

    return { promise, abort, child }
}

export async function runDirectCommand(
    command: string,
    options: DirectShellOptions = {}
): Promise<DirectShellResult> {
    const { promise } = startDirectCommand(command, options)
    return promise
}

runDirectCommand.start = startDirectCommand
