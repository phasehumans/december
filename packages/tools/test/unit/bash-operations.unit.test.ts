import * as cp from 'node:child_process'

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

import {
    trackDetachedChildPid,
    untrackDetachedChildPid,
    killTrackedDetachedChildren,
    killProcessTree,
    killProcessGroup,
    createLocalBashOperations,
    getCommandShell,
    getCommandShellName,
    resolveCommandShell,
    setCommandShell,
    shellArgs,
    spawnShellCommand,
} from '../../src/bash-operations'

const BASH = { path: '/bin/bash', name: 'bash' }

// Windows: no process groups and other paths. multi-line-command.integration.test.ts has its checks
const isWindows = process.platform === 'win32'

const realChildProcess = { ...process.getBuiltinModule('node:child_process') }

vi.mock('node:child_process', () => ({
    spawn: vi.fn(),
}))

// the mocks are for the whole process: without this, the next test files get no real spawn
// and cannot stop a program
afterAll(() => {
    vi.restoreAllMocks()
    vi.mock('node:child_process', () => realChildProcess)
})

describe('bash-operations', () => {
    let mockChild: any

    beforeEach(() => {
        vi.clearAllMocks()
        killTrackedDetachedChildren() // clear set
        mockChild = {
            pid: 12345,
            stdout: { on: vi.fn() },
            stderr: { on: vi.fn() },
            on: vi.fn(),
            kill: vi.fn(),
        }
        ;(cp.spawn as any).mockReturnValue(mockChild)

        // Mock process.kill to not actually kill things during tests
        vi.spyOn(process, 'kill').mockImplementation(() => true)
    })

    it.skipIf(isWindows)('should track and untrack detached children', () => {
        trackDetachedChildPid(111)
        trackDetachedChildPid(222)
        untrackDetachedChildPid(111)
        killTrackedDetachedChildren()

        // it should have killed 222 but not 111
        expect(process.kill).toHaveBeenCalledWith(-222, 'SIGKILL')
        expect(process.kill).not.toHaveBeenCalledWith(-111, 'SIGKILL')
    })

    it.skipIf(isWindows)('should fall back to regular kill if tree kill fails', () => {
        vi.spyOn(process, 'kill').mockImplementationOnce(() => {
            throw new Error('tree kill failed')
        })
        killProcessTree(999)
        expect(process.kill).toHaveBeenNthCalledWith(1, -999, 'SIGKILL')
        expect(process.kill).toHaveBeenNthCalledWith(2, 999, 'SIGKILL')
    })

    it.skipIf(isWindows)(
        'killProcessGroup terminates negative pid and falls back to positive pid',
        () => {
            killProcessGroup(888)
            expect(process.kill).toHaveBeenCalledWith(-888, 'SIGKILL')

            vi.spyOn(process, 'kill').mockImplementationOnce(() => {
                throw new Error('group kill failed')
            })
            killProcessGroup(777)
            expect(process.kill).toHaveBeenNthCalledWith(2, -777, 'SIGKILL')
            expect(process.kill).toHaveBeenNthCalledWith(3, 777, 'SIGKILL')
        }
    )

    it.skipIf(isWindows)(
        'createLocalBashOperations > exec runs the command as `<shell> -c <command>`',
        async () => {
            const ops = createLocalBashOperations({ shell: BASH })

            const execPromise = ops.exec('echo hello', '/mock/cwd', {
                onData: vi.fn(),
            })

            // simulate child close
            const onHandler = mockChild.on.mock.calls.find((c: any) => c[0] === 'close')[1]
            onHandler(0)

            const result = await execPromise
            expect(result.exitCode).toBe(0)
            expect(cp.spawn).toHaveBeenCalledWith(
                '/bin/bash',
                // no -l and no -i: not a login shell, no rc files
                ['-c', 'echo hello'],
                expect.objectContaining({
                    cwd: '/mock/cwd',
                    shell: false,
                    // own process group, so killProcessGroup stops what the command started
                    detached: process.platform !== 'win32',
                    env: process.env,
                    // stdin must not be an open pipe: rg and cat would wait on it forever
                    stdio: ['ignore', 'pipe', 'pipe'],
                })
            )
        }
    )

    it('createLocalBashOperations > exec keeps the old shell option when no shell is found', async () => {
        const ops = createLocalBashOperations({ shell: null })

        const execPromise = ops.exec('echo hello', '/mock/cwd', {
            onData: vi.fn(),
        })
        const onHandler = mockChild.on.mock.calls.find((c: any) => c[0] === 'close')[1]
        onHandler(0)
        await execPromise

        expect(cp.spawn).toHaveBeenCalledWith(
            'echo hello',
            expect.objectContaining({
                cwd: '/mock/cwd',
                shell: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            })
        )
    })

    it.skipIf(isWindows)('createLocalBashOperations > exec handles timeout', async () => {
        vi.useFakeTimers()
        const ops = createLocalBashOperations({ shell: BASH })

        const execPromise = ops.exec('sleep 10', '/mock/cwd', {
            onData: vi.fn(),
            timeout: 5,
        })

        vi.advanceTimersByTime(5000)

        // simulate child close after kill
        const onHandler = mockChild.on.mock.calls.find((c: any) => c[0] === 'close')[1]
        onHandler(null)

        await expect(execPromise).rejects.toThrow('timeout')
        expect(process.kill).toHaveBeenCalledWith(-12345, 'SIGKILL')

        vi.useRealTimers()
    })

    it.skipIf(isWindows)('createLocalBashOperations > exec handles abort signal', async () => {
        const ops = createLocalBashOperations({ shell: BASH })
        const abortController = new AbortController()

        const execPromise = ops.exec('sleep 10', '/mock/cwd', {
            onData: vi.fn(),
            signal: abortController.signal,
        })

        abortController.abort()

        // simulate child close after abort
        const onHandler = mockChild.on.mock.calls.find((c: any) => c[0] === 'close')[1]
        onHandler(null)

        await expect(execPromise).rejects.toThrow('aborted')
        expect(process.kill).toHaveBeenCalledWith(-12345, 'SIGKILL')
    })

    describe('resolveCommandShell', () => {
        const only =
            (...files: string[]) =>
            (file: string) =>
                files.includes(file)

        it('uses the bash of the user when $SHELL is bash', () => {
            const shell = resolveCommandShell({
                platform: 'darwin',
                env: { SHELL: '/opt/homebrew/bin/bash', PATH: '/usr/bin:/bin' },
                isExecutable: only('/opt/homebrew/bin/bash', '/bin/bash'),
            })
            expect(shell).toEqual({ path: '/opt/homebrew/bin/bash', name: 'bash' })
        })

        it.skipIf(isWindows)('finds bash on PATH when $SHELL is another shell', () => {
            const shell = resolveCommandShell({
                platform: 'linux',
                env: { SHELL: '/usr/bin/zsh', PATH: '/nix/profile/bin:/usr/bin' },
                isExecutable: only('/nix/profile/bin/bash', '/usr/bin/zsh'),
            })
            expect(shell).toEqual({ path: '/nix/profile/bin/bash', name: 'bash' })
        })

        it('finds bash in the usual places when PATH does not name it', () => {
            const shell = resolveCommandShell({
                platform: 'linux',
                env: { PATH: '' },
                isExecutable: only('/usr/bin/bash'),
            })
            expect(shell).toEqual({ path: '/usr/bin/bash', name: 'bash' })
        })

        it('does not take a bash from a relative PATH entry', () => {
            const seen: string[] = []
            const shell = resolveCommandShell({
                platform: 'linux',
                env: { PATH: '.:node_modules/.bin:/usr/bin' },
                isExecutable: (file) => {
                    seen.push(file)
                    return false
                },
            })
            expect(shell).toBeNull()
            expect(seen).toContain('/usr/bin/bash')
            expect(seen.every((file) => file.startsWith('/'))).toBe(true)
        })

        it('uses the shell of the user when there is no bash and it reads POSIX syntax', () => {
            for (const name of ['zsh', 'sh', 'dash', 'ash', 'ksh']) {
                const shell = resolveCommandShell({
                    platform: 'linux',
                    env: { SHELL: `/bin/${name}`, PATH: '/usr/bin:/bin' },
                    isExecutable: only(`/bin/${name}`),
                })
                expect(shell).toEqual({ path: `/bin/${name}`, name })
            }
        })

        it('gives null when there is no bash and the shell of the user is not POSIX', () => {
            for (const name of ['fish', 'nu', 'tcsh', 'csh', 'pwsh']) {
                const shell = resolveCommandShell({
                    platform: 'linux',
                    env: { SHELL: `/usr/bin/${name}`, PATH: '/usr/bin' },
                    isExecutable: only(`/usr/bin/${name}`),
                })
                expect(shell).toBeNull()
            }
        })

        it('gives null with no bash and no usable $SHELL', () => {
            const none = () => false
            expect(
                resolveCommandShell({ platform: 'linux', env: {}, isExecutable: none })
            ).toBeNull()
            // a $SHELL that is not there, or is not an absolute path
            expect(
                resolveCommandShell({
                    platform: 'linux',
                    env: { SHELL: '/bin/zsh' },
                    isExecutable: none,
                })
            ).toBeNull()
            expect(
                resolveCommandShell({
                    platform: 'linux',
                    env: { SHELL: 'zsh' },
                    isExecutable: (file) => file === 'zsh',
                })
            ).toBeNull()
        })

        describe('on Windows', () => {
            const POWERSHELL = String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`
            const windows = (env: NodeJS.ProcessEnv, ...files: string[]) =>
                resolveCommandShell({
                    platform: 'win32',
                    env: { SystemRoot: String.raw`C:\Windows`, ...env },
                    isExecutable: only(POWERSHELL, ...files),
                })

            it('uses bin\\bash.exe of the git on PATH, from each folder git.exe can be in', () => {
                const bash = String.raw`D:\Git\bin\bash.exe`
                for (const dir of ['cmd', 'bin', String.raw`mingw64\bin`]) {
                    const shell = windows(
                        { PATH: String.raw`C:\Windows\System32;D:\Git` + `\\${dir}` },
                        `D:\\Git\\${dir}\\git.exe`,
                        String.raw`D:\Git\usr\bin\bash.exe`,
                        bash
                    )
                    expect(shell).toEqual({ path: bash, name: 'bash' })
                }
            })

            it('finds Git for Windows in its usual folder when PATH does not name it', () => {
                const bash = String.raw`C:\Program Files\Git\bin\bash.exe`
                expect(windows({ ProgramFiles: String.raw`C:\Program Files` }, bash)).toEqual({
                    path: bash,
                    name: 'bash',
                })
            })

            it('does not take the bash.exe of WSL', () => {
                const shell = windows(
                    { PATH: String.raw`C:\Windows\System32` },
                    String.raw`C:\Windows\System32\bash.exe`
                )
                expect(shell).toEqual({ path: POWERSHELL, name: 'powershell' })
            })

            it('prefers PowerShell 7 to Windows PowerShell when there is no git', () => {
                const pwsh = String.raw`C:\Program Files\PowerShell\7\pwsh.exe`
                const shell = windows({ Path: String.raw`C:\Program Files\PowerShell\7` }, pwsh)
                expect(shell).toEqual({ path: pwsh, name: 'powershell' })
            })

            it('gives PowerShell the command with no profile', () => {
                const args = shellArgs({ path: POWERSHELL, name: 'powershell' }, 'Get-Date')
                expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
                expect(args[3]!.startsWith('Get-Date\n')).toBe(true)
            })
        })
    })

    describe('the shell of this process', () => {
        afterEach(() => {
            setCommandShell(undefined)
        })

        it('names the shell for the prompt', () => {
            setCommandShell({ path: '/usr/bin/zsh', name: 'zsh' })
            expect(getCommandShellName()).toBe('zsh')
            setCommandShell(null)
            expect(getCommandShellName()).toBe(process.platform === 'win32' ? 'cmd' : 'sh')
        })

        it('resolves once and keeps the answer', () => {
            setCommandShell(undefined)
            const first = getCommandShell()
            expect(getCommandShell()).toBe(first)
        })

        it('spawnShellCommand uses the shell of the process by default', () => {
            setCommandShell({ path: '/usr/bin/zsh', name: 'zsh' })
            spawnShellCommand('ls', { cwd: '/mock/cwd' })
            expect(cp.spawn).toHaveBeenCalledWith(
                '/usr/bin/zsh',
                ['-c', 'ls'],
                expect.objectContaining({ cwd: '/mock/cwd', shell: false })
            )
        })
    })
})
