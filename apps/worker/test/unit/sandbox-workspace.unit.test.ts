import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { prisma } from '@december/database'
import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { Sandbox } from 'e2b'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import {
    ensureNewWorkspace,
    ensureWorkspaceDir,
    workspaceDirCommand,
} from '../../src/sandbox-workspace'

describe('the script that makes /workspace', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'december-workspace-'))
    const bin = path.join(home, 'bin')
    const log = path.join(home, 'sudo.log')
    mkdirSync(bin)

    /** a stand-in for sudo: it writes down its words, then runs them (chown as nothing) */
    const useSudo = (body: string) => {
        writeFileSync(path.join(bin, 'sudo'), `#!/bin/bash\necho "$@" >> '${log}'\n${body}\n`)
        chmodSync(path.join(bin, 'sudo'), 0o755)
        rmSync(log, { force: true })
    }
    const WORKING_SUDO = '[ "$1" = chown ] && exit 0\nexec "$@"'
    const run = (dir: string) =>
        spawnSync('bash', ['-c', workspaceDirCommand(dir)], {
            env: { PATH: `${bin}:${process.env.PATH}` },
        }).status

    afterAll(() => rmSync(home, { recursive: true, force: true }))

    it('only looks when the folder is there and can be written to', () => {
        useSudo(WORKING_SUDO)
        const dir = path.join(home, 'ready')
        mkdirSync(dir)
        expect(run(dir)).toBe(0)
        expect(existsSync(log)).toBe(false)
    })

    it('makes a missing folder and gives it to user (a sandbox from an older template)', async () => {
        useSudo(WORKING_SUDO)
        const dir = path.join(home, 'it is missing')
        expect(run(dir)).toBe(0)
        expect(existsSync(dir)).toBe(true)
        expect(await Bun.file(log).text()).toBe(`mkdir -p ${dir}\nchown -R user:user ${dir}\n`)
    })

    it('makes the folder without sudo when sudo does not work', () => {
        useSudo('exit 1')
        const dir = path.join(home, 'no-sudo')
        expect(run(dir)).toBe(0)
        expect(existsSync(dir)).toBe(true)
    })

    it('fails when the folder can not be made', () => {
        useSudo('exit 1')
        // a file is in the way, so no mkdir can work (also for root)
        writeFileSync(path.join(home, 'a-file'), '')
        expect(run(path.join(home, 'a-file', 'workspace'))).not.toBe(0)
    })
})

describe('ensureWorkspaceDir', () => {
    it('runs from /home/user: the start folder of the sandbox may be the missing one', async () => {
        const calls: unknown[] = []
        await ensureWorkspaceDir({
            commands: {
                run: async (command, options) => {
                    calls.push([command, options])
                    return { exitCode: 0 }
                },
            },
        })
        expect(calls).toEqual([[workspaceDirCommand(), { cwd: '/home/user' }]])
    })

    it('throws for an exit code other than 0, and does nothing with no commands', async () => {
        const failing = { commands: { run: async () => ({ exitCode: 1 }) } }
        await expect(ensureWorkspaceDir(failing)).rejects.toThrow('/workspace is not writable')
        await ensureWorkspaceDir({})
    })

    it('stops a new sandbox that has no /workspace, and gives the first error', async () => {
        const kill = mock(async () => {
            throw new Error('kill failed')
        })
        await expect(
            ensureNewWorkspace({
                commands: {
                    run: async () => {
                        throw new Error('exit status 1')
                    },
                },
                kill,
            })
        ).rejects.toThrow('exit status 1')
        expect(kill).toHaveBeenCalledTimes(1)
    })

    it('keeps a new sandbox that is fine', async () => {
        const kill = mock(async () => {})
        await ensureNewWorkspace({ commands: { run: async () => ({ exitCode: 0 }) }, kill })
        expect(kill).not.toHaveBeenCalled()
    })
})

describe('a new sandbox whose /workspace can not be used', () => {
    const real = {
        findUnique: prisma.session.findUnique,
        update: prisma.session.update,
    }
    beforeEach(() => {
        E2BSandboxService.resetMockClient()
        prisma.session.findUnique = (async () => ({ id: 'sess-ws', userId: null })) as never
        prisma.session.update = (async () => ({})) as never
    })
    afterEach(() => {
        prisma.session.findUnique = real.findUnique
        prisma.session.update = real.update
        mock.restore()
    })

    it('fails the start after 3 tries and leaves no sandbox running', async () => {
        const killed: string[] = []
        const commands: string[] = []
        let made = 0
        // no sandbox is started: E2B's create is replaced
        const create = spyOn(Sandbox, 'create').mockImplementation((async () => {
            made += 1
            const sandboxId = `sb-ws-${made}`
            return {
                sandboxId,
                commands: {
                    run: async (command: string) => {
                        commands.push(command)
                        throw Object.assign(new Error('exit status 1'), { exitCode: 1 })
                    },
                },
                kill: async () => {
                    killed.push(sandboxId)
                },
            }
        }) as never)

        await expect(
            E2BSandboxService.provisionSandbox({
                sessionId: 'sess-ws',
                apiKey: 'test-key',
                withoutRun: true,
                backoffDelays: [1, 1, 1],
            })
        ).rejects.toThrow()
        expect(create).toHaveBeenCalledTimes(3)
        expect(killed).toEqual(['sb-ws-1', 'sb-ws-2', 'sb-ws-3'])
        // nothing after the folder ran: no clone, no secrets
        expect(new Set(commands)).toEqual(new Set([workspaceDirCommand()]))
    })
})
