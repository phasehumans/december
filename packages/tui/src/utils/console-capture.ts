import fs from 'node:fs'
import path from 'node:path'
import { format } from 'node:util'

/** The log is started again from empty when it is larger than this at capture time */
const MAX_LOG_BYTES = 1024 * 1024

const METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
type Method = (typeof METHODS)[number]

/**
 * While the TUI owns the screen, anything printed with console.* (or a Node warning) lands
 * in the middle of the drawn frame and stays there, because the renderer does not know about
 * it. This sends that output to a log file instead. Returns the function that puts the
 * console back, for when the TUI stops or hands the terminal to another program.
 */
export function captureConsole(logPath: string): () => void {
    try {
        fs.mkdirSync(path.dirname(logPath), { recursive: true })
        if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_LOG_BYTES) {
            fs.writeFileSync(logPath, '')
        }
    } catch {
        // Intentionally swallowed: with no log file the output is dropped, which still keeps the screen clean
    }

    const write = (level: string, args: unknown[]): void => {
        try {
            fs.appendFileSync(
                logPath,
                `${new Date().toISOString()} ${level} ${format(...args)}\n`,
                'utf-8'
            )
        } catch {
            // Intentionally swallowed: logging must never break the app
        }
    }

    const target = console as unknown as Record<Method, (...args: unknown[]) => void>
    const original = {} as Record<Method, (...args: unknown[]) => void>
    for (const method of METHODS) {
        original[method] = target[method]
        target[method] = (...args: unknown[]) => write(method, args)
    }

    // Node prints warnings (deprecations, listener leaks) to stderr with a default listener
    const warningListeners = process.listeners('warning')
    process.removeAllListeners('warning')
    const onWarning = (warning: Error): void => write('warning', [warning.stack || warning.message])
    process.on('warning', onWarning)

    let restored = false
    return () => {
        if (restored) return
        restored = true
        for (const method of METHODS) target[method] = original[method]
        process.removeListener('warning', onWarning)
        for (const listener of warningListeners) {
            process.on('warning', listener as (warning: Error) => void)
        }
    }
}
