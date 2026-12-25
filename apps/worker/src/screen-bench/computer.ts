/** The E2B computer of a screen benchmark run, as the runner uses it. */
import { randomBytes } from 'node:crypto'

import { SCREEN_TOKEN_PATH, SCREEN_VNC_PASS_PATH } from '@december/shared'

import { shellQuote } from '../shell-quote'

import type { BenchSandbox } from './types'

/** the part of an E2B sandbox the benchmark uses */
export type E2bHandle = {
    commands: {
        run: (command: string, options?: Record<string, unknown>) => Promise<any>
    }
    files: {
        read: (path: string, options: { format: 'bytes' }) => Promise<Uint8Array>
    }
}

const COMMAND_TIMEOUT_MS = 120_000
const SCREEN_START_TIMEOUT_MS = 90_000

/** E2B throws for an exit code that is not 0: here that is a result */
export const benchSandbox = (handle: E2bHandle): BenchSandbox => ({
    exec: async (command, options) => {
        try {
            const result = await handle.commands.run(command, {
                timeoutMs: options?.timeoutMs ?? COMMAND_TIMEOUT_MS,
            })
            return {
                exitCode: typeof result?.exitCode === 'number' ? result.exitCode : 0,
                output: `${result?.stdout ?? ''}${result?.stderr ?? ''}`,
            }
        } catch (error: any) {
            if (typeof error?.exitCode !== 'number') throw error
            return {
                exitCode: error.exitCode,
                output: `${error.stdout ?? ''}${error.stderr ?? error.message ?? ''}`,
            }
        }
    },
    readBytes: (path) => handle.files.read(path, { format: 'bytes' }),
})

const secretFile = (path: string, value: string) => {
    const dir = path.slice(0, path.lastIndexOf('/'))
    return `mkdir -p ${shellQuote(dir)} && chmod 700 ${shellQuote(dir)} && (umask 077 && printf %s ${shellQuote(value)} > ${shellQuote(path)})`
}

/**
 * Starts the screen once, as the worker does for a session: `december-screen start` wants
 * a VNC password and a token in their files. Nobody connects to this screen, so the two
 * values are made here and kept nowhere.
 */
export const screenStarter = (sandbox: BenchSandbox): (() => Promise<void>) => {
    let started: Promise<void> | null = null
    const start = async () => {
        const password = randomBytes(6).toString('base64url').slice(0, 8)
        const token = randomBytes(24).toString('base64url')
        const result = await sandbox.exec(
            `${secretFile(SCREEN_VNC_PASS_PATH, password)} && ${secretFile(SCREEN_TOKEN_PATH, token)} && /usr/local/bin/december-screen start`,
            { timeoutMs: SCREEN_START_TIMEOUT_MS }
        )
        if (result.exitCode !== 0) {
            throw new Error(result.output.trim().split('\n').slice(-2).join(' ').slice(-300))
        }
    }
    return () => {
        started ??= start().catch((error: unknown) => {
            started = null
            throw error
        })
        return started
    }
}
