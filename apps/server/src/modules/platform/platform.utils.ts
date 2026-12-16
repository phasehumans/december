import { Sandbox } from 'e2b'

import { env } from '../../env'

export interface SandboxCommandOptions {
    sandboxId?: string | null
    sessionId?: string
    command: string
    cwd?: string
    timeoutMs?: number
    envs?: Record<string, string>
}

export interface SandboxCommandResult {
    exitCode: number
    stdout: string
    stderr: string
}

let mockSandboxRunner: ((options: SandboxCommandOptions) => Promise<SandboxCommandResult>) | null =
    null

export const setMockSandboxRunner = (
    runner: ((options: SandboxCommandOptions) => Promise<SandboxCommandResult>) | null
) => {
    mockSandboxRunner = runner
}

export const executeSandboxCommand = async (
    options: SandboxCommandOptions
): Promise<SandboxCommandResult> => {
    if (mockSandboxRunner) {
        return mockSandboxRunner(options)
    }

    const {
        sandboxId,
        command,
        cwd = '/workspace',
        timeoutMs = env.SANDBOX_COMMAND_TIMEOUT_MS,
        envs,
    } = options

    const apiKey = env.E2B_API_KEY
    if (!apiKey || !sandboxId || sandboxId.startsWith('mock-') || process.env.NODE_ENV === 'test') {
        return {
            exitCode: 0,
            stdout: `mock-stdout for: ${command}`,
            stderr: '',
        }
    }

    const sandbox = await Sandbox.connect(sandboxId, { apiKey })
    let stdout = ''
    let stderr = ''

    const result = await sandbox.commands.run(command, {
        cwd,
        timeoutMs,
        envs,
        onStdout: (chunk: any) => {
            stdout += typeof chunk === 'string' ? chunk : chunk?.line || String(chunk)
        },
        onStderr: (chunk: any) => {
            stderr += typeof chunk === 'string' ? chunk : chunk?.line || String(chunk)
        },
    })

    return {
        exitCode: result.exitCode ?? 0,
        stdout,
        stderr,
    }
}

export interface SandboxFileWriteOptions {
    sandboxId?: string | null
    path: string
    content: string
}

let mockSandboxWriter: ((options: SandboxFileWriteOptions) => Promise<void>) | null = null

export const setMockSandboxWriter = (
    writer: ((options: SandboxFileWriteOptions) => Promise<void>) | null
) => {
    mockSandboxWriter = writer
}

/**
 * Writes a whole file into the sandbox through the E2B file API. Text too big for an env
 * value or a command argument goes this way. With no E2B key, a mock- id or in tests it
 * writes nothing.
 */
export const writeSandboxFile = async (options: SandboxFileWriteOptions): Promise<void> => {
    if (mockSandboxWriter) {
        return mockSandboxWriter(options)
    }

    const { sandboxId, path, content } = options

    const apiKey = env.E2B_API_KEY
    if (!apiKey || !sandboxId || sandboxId.startsWith('mock-') || process.env.NODE_ENV === 'test') {
        return
    }

    const sandbox = await Sandbox.connect(sandboxId, { apiKey })
    await sandbox.files.write(path, content, { user: 'user' })
}

export interface SandboxBytesWriteOptions {
    sandboxId?: string | null
    path: string
    content: Uint8Array
}

export interface SandboxFileStreamOptions {
    sandboxId?: string | null
    path: string
}

let mockSandboxBytesWriter: ((options: SandboxBytesWriteOptions) => Promise<void>) | null = null
let mockSandboxFileStreamer:
    | ((options: SandboxFileStreamOptions) => Promise<ReadableStream<Uint8Array>>)
    | null = null

export const setMockSandboxBytesWriter = (
    writer: ((options: SandboxBytesWriteOptions) => Promise<void>) | null
) => {
    mockSandboxBytesWriter = writer
}

export const setMockSandboxFileStreamer = (
    streamer: ((options: SandboxFileStreamOptions) => Promise<ReadableStream<Uint8Array>>) | null
) => {
    mockSandboxFileStreamer = streamer
}

/**
 * Writes a binary file into the sandbox through the E2B file API (a file dropped on the
 * Computer tab). With no E2B key, a mock- id or in tests it writes nothing.
 */
export const writeSandboxBytes = async (options: SandboxBytesWriteOptions): Promise<void> => {
    if (mockSandboxBytesWriter) {
        return mockSandboxBytesWriter(options)
    }

    const { sandboxId, path, content } = options

    const apiKey = env.E2B_API_KEY
    if (!apiKey || !sandboxId || sandboxId.startsWith('mock-') || process.env.NODE_ENV === 'test') {
        return
    }

    const sandbox = await Sandbox.connect(sandboxId, { apiKey })
    const bytes = content.buffer.slice(
        content.byteOffset,
        content.byteOffset + content.byteLength
    ) as ArrayBuffer
    await sandbox.files.write(path, bytes, { user: 'user' })
}

/**
 * Reads a file of the sandbox as a stream through the E2B file API, so a big file never
 * sits in memory. With no E2B key, a mock- id or in tests it gives an empty stream.
 */
export const streamSandboxFile = async (
    options: SandboxFileStreamOptions
): Promise<ReadableStream<Uint8Array>> => {
    if (mockSandboxFileStreamer) {
        return mockSandboxFileStreamer(options)
    }

    const { sandboxId, path } = options

    const apiKey = env.E2B_API_KEY
    if (!apiKey || !sandboxId || sandboxId.startsWith('mock-') || process.env.NODE_ENV === 'test') {
        return new Blob([]).stream()
    }

    const sandbox = await Sandbox.connect(sandboxId, { apiKey })
    return sandbox.files.read(path, { format: 'stream', user: 'user' })
}
