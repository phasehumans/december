import { prisma } from '@december/database'
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import {
    exitCodeOfCommandError,
    isSandboxNotConnected,
    SANDBOX_NOT_CONNECTED,
    SandboxNotConnectedError,
} from '../../src/sandbox-connection'

const realSessionUpdate = prisma.session.update
const realSessionFindUnique = prisma.session.findUnique

/** the e2b sdk reports an exit code other than 0 as a thrown error with the code on it */
const commandExitError = (exitCode: number) =>
    Object.assign(new Error(`exit status ${exitCode}`), { name: 'CommandExitError', exitCode })

const provision = async (sessionId: string, sandbox: any) => {
    E2BSandboxService.setMockClient({ create: async () => sandbox })
    await E2BSandboxService.provisionSandbox({ sessionId, backoffDelays: [1, 1, 1] })
}

describe('K4: a command needs a connected sandbox', () => {
    afterAll(() => {
        prisma.session.update = realSessionUpdate
        prisma.session.findUnique = realSessionFindUnique
        E2BSandboxService.resetMockClient()
    })

    beforeEach(() => {
        E2BSandboxService.resetMockClient()
        prisma.session.update = mock(async () => ({}) as any) as any
        prisma.session.findUnique = mock(async () => null) as any
    })

    it('throws for a sandbox this worker does not have, with no made-up output', async () => {
        const chunks: string[] = []
        const run = E2BSandboxService.executeCommand({
            sandboxId: 'sb-k4-missing',
            command: 'rm -f important.txt',
            onData: (chunk) => chunks.push(chunk),
        })
        await expect(run).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        await run.catch((error) => {
            expect(isSandboxNotConnected(error)).toBe(true)
            expect((error as SandboxNotConnectedError).sandboxId).toBe('sb-k4-missing')
        })
        expect(chunks).toEqual([])
    })

    it('throws for a sandbox object that cannot run commands', async () => {
        await provision('sess-k4-nocmd', { sandboxId: 'sb-k4-nocmd' })
        await expect(
            E2BSandboxService.executeCommand({ sandboxId: 'sb-k4-nocmd', command: 'ls' })
        ).rejects.toThrow(SANDBOX_NOT_CONNECTED)
    })

    it('gives the exit code and the output of a command that failed', async () => {
        await provision('sess-k4-exit', {
            sandboxId: 'sb-k4-exit',
            commands: {
                run: async (_command: string, opts: any) => {
                    opts.onStderr('ls: cannot access nope\n')
                    throw commandExitError(2)
                },
            },
        })
        const result = await E2BSandboxService.executeCommand({
            sandboxId: 'sb-k4-exit',
            command: 'ls nope',
        })
        expect(result.exitCode).toBe(2)
        expect(result.output).toBe('ls: cannot access nope\n')
    })

    it('gives the exit code of a failed command that runs as a handle (a run with a stop signal)', async () => {
        await provision('sess-k4-handle', {
            sandboxId: 'sb-k4-handle',
            commands: {
                run: async (_command: string, opts: any) => {
                    expect(opts.background).toBe(true)
                    return {
                        wait: async () => {
                            opts.onStdout('partial\n')
                            throw commandExitError(7)
                        },
                        kill: async () => true,
                    }
                },
            },
        })
        const result = await E2BSandboxService.executeCommand({
            sandboxId: 'sb-k4-handle',
            command: 'false',
            signal: new AbortController().signal,
        })
        expect(result).toEqual({ exitCode: 7, output: 'partial\n' })
    })

    it('still throws an error that is not an exit code (a lost connection)', async () => {
        await provision('sess-k4-net', {
            sandboxId: 'sb-k4-net',
            commands: {
                run: async () => {
                    throw new Error('socket hang up')
                },
            },
        })
        await expect(
            E2BSandboxService.executeCommand({ sandboxId: 'sb-k4-net', command: 'ls' })
        ).rejects.toThrow('socket hang up')
    })

    it('connects again to the running sandbox of the session', async () => {
        const seen: string[] = []
        const sandbox = {
            sandboxId: 'sb-k4-again',
            commands: {
                run: async (command: string, opts: any) => {
                    seen.push(`${command} ${JSON.stringify(opts.envs ?? null)}`)
                    opts.onStdout('ok\n')
                    return { exitCode: 0 }
                },
            },
        }
        const connectById = mock(async () => sandbox)
        E2BSandboxService.setMockClient({ connectById })
        prisma.session.findUnique = mock(async () => ({
            vmId: 'sb-k4-again',
            sandboxStatus: 'RUNNING',
        })) as any

        const result = await E2BSandboxService.executeCommand({
            sandboxId: 'sb-k4-again',
            sessionId: 'sess-k4-again',
            command: 'echo ok',
            envs: { API_TOKEN: 'value-of-the-run' },
        })
        expect(result).toEqual({ exitCode: 0, output: 'ok\n' })
        expect(connectById).toHaveBeenCalledWith('sb-k4-again')
        // a handle that was connected again has no saved secrets: the ones of the run are used
        expect(seen).toEqual(['echo ok {"API_TOKEN":"value-of-the-run"}'])
        E2BSandboxService.forgetSessionSandbox?.('sess-k4-again')
    })

    it('does not wake a paused sandbox for a command', async () => {
        const connectById = mock(async () => ({ sandboxId: 'sb-k4-paused', commands: {} }))
        E2BSandboxService.setMockClient({ connectById })
        prisma.session.findUnique = mock(async () => ({
            vmId: 'sb-k4-paused',
            sandboxStatus: 'PAUSED',
        })) as any

        await expect(
            E2BSandboxService.executeCommand({
                sandboxId: 'sb-k4-paused',
                sessionId: 'sess-k4-paused',
                command: 'ls',
            })
        ).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        expect(connectById).not.toHaveBeenCalled()
    })

    it('does not run in a newer sandbox of the session', async () => {
        const run = mock(async () => ({ exitCode: 0 }))
        E2BSandboxService.setMockClient({
            connectById: async () => ({ sandboxId: 'sb-k4-newer', commands: { run } }),
        })
        prisma.session.findUnique = mock(async () => ({
            vmId: 'sb-k4-newer',
            sandboxStatus: 'RUNNING',
        })) as any

        await expect(
            E2BSandboxService.executeCommand({
                sandboxId: 'sb-k4-older',
                sessionId: 'sess-k4-newer',
                command: 'ls',
            })
        ).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        expect(run).not.toHaveBeenCalled()
        E2BSandboxService.forgetSessionSandbox?.('sess-k4-newer')
    })
})

describe('exitCodeOfCommandError', () => {
    it('reads the code of a command error and nothing from other errors', () => {
        expect(exitCodeOfCommandError(commandExitError(3))).toBe(3)
        expect(exitCodeOfCommandError(new Error('timeout'))).toBeUndefined()
        expect(exitCodeOfCommandError({ exitCode: '1' })).toBeUndefined()
        expect(exitCodeOfCommandError(null)).toBeUndefined()
    })
})
