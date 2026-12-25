import nodeFs from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { BASH_DEFAULT_WAIT_SECONDS, getCommandShell } from '@december/tools'
import {
    expect,
    test,
    describe,
    spyOn,
    afterEach,
    beforeEach,
    beforeAll,
    afterAll,
    mock,
} from 'bun:test'

import {
    DEFAULT_BG_TIMEOUT_MS,
    exitCodeOf,
    localOperations,
    streamFallbackGrep,
    toExtendedRegex,
} from '../src/local-operations'
import { taskManager } from '../src/task-manager'
import { browserRunner } from '../src/utils/browser/browser-runner'

// Windows: no process groups or signals. packages/tools checks the stop there
const isWindows = process.platform === 'win32'

describe('local-operations', () => {
    describe('bash task management', () => {
        test('exec delegates to localBashOps', async () => {
            expect(typeof localOperations.bash.exec).toBe('function')
        })

        test('exec handles invalid or empty command without throwing', async () => {
            const resUndefined = await localOperations.bash.exec(undefined as any, process.cwd())
            expect(resUndefined.exitCode).toBe(1)
            expect(resUndefined.output).toContain('must be a non-empty string')

            const resEmpty = await localOperations.bash.exec('   ', process.cwd())
            expect(resEmpty.exitCode).toBe(1)
            expect(resEmpty.output).toContain('must be a non-empty string')
        })

        test('exec executes short command without adding to taskManager', async () => {
            const initialTaskCount = taskManager.getTasks().length
            const res = await localOperations.bash.exec('echo "short command run"', process.cwd())
            expect(res.exitCode).toBe(0)
            expect(res.output).toContain('short command run')
            expect(res.taskId).toBeUndefined()
            expect(taskManager.getTasks().length).toBe(initialTaskCount)
        })

        test('exec does not leave stdin open for commands that read it', async () => {
            // A bare `cat` reads stdin; with an open pipe it hangs and gets backgrounded
            const res = await localOperations.bash.exec('cat', process.cwd(), {
                waitMsBeforeAsync: 2_000,
            } as any)

            expect(res.exitCode).toBe(0)
            expect(res.taskId).toBeUndefined()
        })

        test('exec promotes command to background task when exceeding fallback timeout', async () => {
            const res = await localOperations.bash.exec('sleep 2', process.cwd(), {
                waitMsBeforeAsync: 80,
            } as any)

            expect(res.exitCode).toBeNull()
            expect(res.taskId).toBeDefined()

            const task = taskManager.getTask(res.taskId!)
            expect(task).toBeDefined()
            expect(task?.status).toBe('running')
            // a command whose wait ran out: a headless run waits for its result
            expect(task?.backgroundedBy).toBe('wait')

            // Cleanup
            taskManager.killTask(res.taskId!)
        })

        test('exec promotes command to background task quickly when detecting server ready output', async () => {
            const cmd = 'echo "VITE ready in 120 ms\\nLocal: http://localhost:5173" && sleep 5'
            const start = Date.now()
            const res = await localOperations.bash.exec(cmd, process.cwd(), {
                waitMsBeforeAsync: 10_000,
                serverReadyDelayMs: 100,
            } as any)

            const duration = Date.now() - start
            expect(duration).toBeLessThan(3_000)
            expect(res.exitCode).toBeNull()
            expect(res.taskId).toBeDefined()
            expect(res.output).toContain('http://localhost:5173')

            const task = taskManager.getTask(res.taskId!)
            expect(task).toBeDefined()
            expect(task?.status).toBe('running')
            expect(task?.backgroundedBy).toBe('server')

            // Cleanup
            taskManager.killTask(res.taskId!)
        })

        test('getTaskStatus retrieves status and output', async () => {
            const task = taskManager.addTask('echo hello', {} as any)
            task.output = 'hello'
            task.status = 'running'

            const res = await (localOperations.bash as any).getTaskStatus(task.id)
            expect(res).toMatchObject({
                id: task.id,
                type: 'shell',
                status: 'running',
                output: 'hello',
            })
        })

        test('getTaskStatus rejects an unknown task id', async () => {
            await expect((localOperations.bash as any).getTaskStatus('task-999')).rejects.toThrow(
                'no task with id task-999'
            )
        })

        test('exec with runInBackground returns a task id at once', async () => {
            const start = Date.now()
            const res = await localOperations.bash.exec('sleep 5', process.cwd(), {
                runInBackground: true,
            } as any)
            expect(Date.now() - start).toBeLessThan(1_000)
            expect(res.exitCode).toBeNull()
            expect(taskManager.getTask(res.taskId!)?.status).toBe('running')
            expect(taskManager.getTask(res.taskId!)?.backgroundedBy).toBe('request')
            taskManager.killTask(res.taskId!)
        })

        test('backgroundForeground moves a running foreground command to the background', async () => {
            const pending = localOperations.bash.exec('sleep 5', process.cwd(), {
                waitMsBeforeAsync: 60_000,
            } as any)
            // let the command start and register
            await new Promise((r) => setTimeout(r, 50))
            expect(taskManager.backgroundForeground()).toBe(1)
            const res = await pending
            expect(res.exitCode).toBeNull()
            expect(res.taskId).toBeDefined()
            expect(taskManager.hasForeground()).toBe(false)
            expect(taskManager.getTask(res.taskId!)?.backgroundedBy).toBe('user')
            taskManager.killTask(res.taskId!)
        })

        test('listTasks and readTaskOutput report tasks and only new output', async () => {
            const task = taskManager.addTask('npm run dev', {} as any)
            taskManager.appendOutput(task.id, 'ready\nGET /\n')

            const list = await (localOperations.bash as any).listTasks()
            expect(list.find((t: any) => t.id === task.id)).toMatchObject({
                type: 'shell',
                status: 'running',
                command: 'npm run dev',
            })

            const first = await (localOperations.bash as any).readTaskOutput(task.id)
            expect(first.output).toBe('ready\nGET /\n')
            const second = await (localOperations.bash as any).readTaskOutput(task.id)
            expect(second.output).toBe('')

            taskManager.appendOutput(task.id, 'GET /a\nerror: boom\n')
            const filtered = await (localOperations.bash as any).readTaskOutput(task.id, 'error')
            expect(filtered.output).toBe('error: boom')

            await expect(
                (localOperations.bash as any).readTaskOutput(task.id, '(')
            ).rejects.toThrow('invalid filter regex')
        })

        test('killTask kills task', async () => {
            let killed = false
            const mockCp = {
                kill: () => {
                    killed = true
                    return true
                },
            } as any
            const task = taskManager.addTask('echo hello', mockCp)

            const res = await (localOperations.bash as any).killTask(task.id)
            expect(res).toBe(true)
            expect(killed).toBe(true)
        })

        test.skipIf(isWindows)(
            'killTask terminates process group when pid is present',
            async () => {
                const killSpy = spyOn(process, 'kill').mockImplementation((() => true) as any)
                const mockCp = {
                    pid: 54321,
                    kill: () => true,
                } as any
                const task = taskManager.addTask('echo hello', mockCp)

                const res = await (localOperations.bash as any).killTask(task.id)
                expect(res).toBe(true)
                expect(killSpy).toHaveBeenCalledWith(-54321, 'SIGKILL')
                killSpy.mockRestore()
            }
        )
    })

    // T1 and T2: the shell of the bash tool, its wait, and what Esc stops
    describe('bash shell, wait and interrupt', () => {
        const hasBash = getCommandShell()?.name === 'bash'
        let dir: string

        const isAlive = (pid: number): boolean => {
            try {
                process.kill(pid, 0)
                return true
            } catch {
                // Intentionally swallowed: ESRCH means the process (or group) is gone
                return false
            }
        }
        const waitUntil = async (check: () => boolean, timeoutMs = 3_000): Promise<boolean> => {
            const end = performance.now() + timeoutMs
            while (performance.now() < end) {
                if (check()) return true
                await new Promise((r) => setTimeout(r, 20))
            }
            return check()
        }
        const readPid = async (file: string): Promise<number> => {
            await waitUntil(() => nodeFs.existsSync(file) && nodeFs.statSync(file).size > 0)
            return Number(nodeFs.readFileSync(file, 'utf8').trim())
        }

        beforeAll(() => {
            dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'december-bash-'))
            nodeFs.writeFileSync(path.join(dir, 'x'), 'here\n')
            nodeFs.writeFileSync(path.join(dir, 'vars.sh'), 'GREETING=hello\n')
        })

        afterAll(() => {
            nodeFs.rmSync(dir, { recursive: true, force: true })
        })

        test.skipIf(!hasBash)('[[ ]], set -o pipefail and source work', async () => {
            const test1 = await localOperations.bash.exec('[[ -f x ]] && echo yes', dir)
            expect(test1).toEqual({ exitCode: 0, output: 'yes\n' })

            const test2 = await localOperations.bash.exec(
                'set -o pipefail; false | true; echo "status $?"',
                dir
            )
            expect(test2).toEqual({ exitCode: 0, output: 'status 1\n' })

            const test3 = await localOperations.bash.exec(
                'source ./vars.sh && echo "$GREETING"',
                dir
            )
            expect(test3).toEqual({ exitCode: 0, output: 'hello\n' })
        })

        test('the default wait is the bash tool default, not 20 seconds', () => {
            expect(DEFAULT_BG_TIMEOUT_MS).toBe(BASH_DEFAULT_WAIT_SECONDS * 1000)
            expect(DEFAULT_BG_TIMEOUT_MS).toBe(120_000)
        })

        test('a command that outlives its wait keeps running and reports its exit', async () => {
            const res = await localOperations.bash.exec(
                'echo first; sleep 0.4; echo second; exit 3',
                dir,
                { waitMsBeforeAsync: 100 } as any
            )
            expect(res.exitCode).toBeNull()
            expect(res.output).toBe('first\n')
            const task = taskManager.getTask(res.taskId!)!
            expect(task.status).toBe('running')

            expect(await waitUntil(() => task.status !== 'running')).toBe(true)
            expect(task.status).toBe('failed')
            expect(task.exitCode).toBe(3)
            expect(task.output).toBe('first\nsecond\n')
        })

        test('a command that ends inside its wait is not a background task', async () => {
            const before = taskManager.getTasks().length
            const res = await localOperations.bash.exec('sleep 0.1; echo done', dir, {
                waitMsBeforeAsync: 5_000,
            } as any)
            expect(res).toEqual({ exitCode: 0, output: 'done\n' })
            expect(taskManager.getTasks().length).toBe(before)
        })

        test.skipIf(isWindows)(
            'an interrupted turn stops a foreground command and its children',
            async () => {
                const pidFile = path.join(dir, 'fg.pid')
                const controller = new AbortController()
                const before = taskManager.getTasks().length
                const pending = localOperations.bash.exec(
                    `echo $$ > ${pidFile}; echo started; sleep 30 & sleep 30 & wait`,
                    dir,
                    { waitMsBeforeAsync: 60_000, signal: controller.signal } as any
                )
                const pid = await readPid(pidFile)
                expect(isAlive(-pid)).toBe(true)

                const start = performance.now()
                controller.abort()
                const res = await pending
                expect(performance.now() - start).toBeLessThan(2_000)
                // not null: a null code would tell the model the command still runs
                expect(res.exitCode).toBe(137)
                expect(res.taskId).toBeUndefined()
                expect(res.output).toContain('started')
                expect(res.output).toContain('[Stopped: the turn was interrupted.]')
                expect(taskManager.getTasks().length).toBe(before)
                expect(taskManager.hasForeground()).toBe(false)
                expect(await waitUntil(() => !isAlive(-pid))).toBe(true)
            }
        )

        test('a signal that is already aborted stops the command at once', async () => {
            const controller = new AbortController()
            controller.abort()
            const start = performance.now()
            const res = await localOperations.bash.exec('sleep 30', dir, {
                waitMsBeforeAsync: 60_000,
                signal: controller.signal,
            } as any)
            expect(performance.now() - start).toBeLessThan(2_000)
            expect(res.exitCode).toBe(137)
            expect(res.taskId).toBeUndefined()
        })

        test.skipIf(isWindows)(
            'an interrupted turn does not stop a command that moved to the background',
            async () => {
                const controller = new AbortController()
                const res = await localOperations.bash.exec('sleep 30 & sleep 30 & wait', dir, {
                    waitMsBeforeAsync: 100,
                    signal: controller.signal,
                } as any)
                expect(res.exitCode).toBeNull()
                const task = taskManager.getTask(res.taskId!)!
                const pid = task.pid!

                controller.abort()
                await new Promise((r) => setTimeout(r, 200))
                expect(task.status).toBe('running')
                expect(isAlive(-pid)).toBe(true)

                // /tasks and manage_task still stop it, with everything it started
                expect(taskManager.killTask(task.id, 'agent')).toBe(true)
                expect(task.status).toBe('killed')
                expect(await waitUntil(() => !isAlive(-pid))).toBe(true)
            }
        )

        test('run_in_background is not stopped by an interrupt either', async () => {
            const controller = new AbortController()
            const res = await localOperations.bash.exec('sleep 30', dir, {
                runInBackground: true,
                signal: controller.signal,
            } as any)
            const task = taskManager.getTask(res.taskId!)!
            controller.abort()
            await new Promise((r) => setTimeout(r, 150))
            expect(task.status).toBe('running')
            expect(isAlive(task.pid!)).toBe(true)
            taskManager.killTask(task.id, 'agent')
        })

        test.skipIf(isWindows)(
            'a foreground command that a signal ends has an exit code, not null',
            async () => {
                const res = await localOperations.bash.exec('echo before; kill -KILL $$', dir, {
                    waitMsBeforeAsync: 5_000,
                } as any)
                expect(res.exitCode).toBe(137)
                expect(res.taskId).toBeUndefined()
                expect(res.output).toContain('before')
                expect(res.output).not.toContain('[Stopped')
            }
        )

        test('a kill timeout stops a foreground command and says so', async () => {
            const res = await localOperations.bash.exec('sleep 30', dir, {
                waitMsBeforeAsync: 60_000,
                timeout: 0.2,
            } as any)
            expect(res.exitCode).toBe(137)
            expect(res.output).toContain('[Stopped: the command ran past its 0.2 second limit.]')
        })

        test('exitCodeOf follows the shell convention for signals', () => {
            expect(exitCodeOf(0)).toBe(0)
            expect(exitCodeOf(2, null)).toBe(2)
            expect(exitCodeOf(null, 'SIGKILL')).toBe(137)
            expect(exitCodeOf(null, 'SIGTERM')).toBe(143)
            expect(exitCodeOf(null, 'SIGINT')).toBe(130)
            expect(exitCodeOf(null, null)).toBe(1)
            expect(exitCodeOf(null, 'SIGNOTREAL')).toBe(1)
        })
    })

    describe('fs operations', () => {
        let fsReadFileSpy: any
        let fsWriteFileSpy: any
        let fsAccessSpy: any
        let fsReaddirSpy: any
        let fsMkdirSpy: any

        beforeEach(() => {
            fsReadFileSpy = spyOn(fs, 'readFile').mockResolvedValue('file content' as any)
            fsWriteFileSpy = spyOn(fs, 'writeFile').mockResolvedValue(undefined as any)
            fsMkdirSpy = spyOn(fs, 'mkdir').mockResolvedValue(undefined as any)
            fsAccessSpy = spyOn(fs, 'access').mockResolvedValue(undefined as any)
            fsReaddirSpy = spyOn(fs, 'readdir').mockResolvedValue([
                { name: 'dir1', isDirectory: () => true },
                { name: 'file1.txt', isDirectory: () => false },
            ] as any)
        })

        afterEach(() => {
            mock.restore()
        })

        test('readFile calls fs.readFile', async () => {
            const content = await localOperations.fs.readFile('test.txt')
            expect(content).toBe('file content')
            expect(fsReadFileSpy).toHaveBeenCalled()
        })

        test('writeFile calls fs.mkdir and fs.writeFile', async () => {
            await localOperations.fs.writeFile('dir/test.txt', 'content')
            expect(fsWriteFileSpy).toHaveBeenCalled()
            expect(fsMkdirSpy).toHaveBeenCalled()
        })

        test('readdir calls fs.readdir and formats output', async () => {
            const entries = await localOperations.fs.readdir('dir')
            expect(fsReaddirSpy).toHaveBeenCalled()
            expect(entries).toEqual(['[DIR ] dir1', '[FILE] file1.txt'])
        })

        test('mkdir calls fs.mkdir', async () => {
            await localOperations.fs.mkdir('newdir', { recursive: true })
            expect(fsMkdirSpy).toHaveBeenCalled()
            const call = fsMkdirSpy.mock.calls[0]
            expect(call[1]).toEqual({ recursive: true })
        })

        test('exists returns true if fs.access passes', async () => {
            const exists = await localOperations.fs.exists('test.txt')
            expect(exists).toBe(true)
        })

        test('exists returns false if fs.access fails', async () => {
            fsAccessSpy.mockRejectedValue(new Error('ENOENT'))
            const exists = await localOperations.fs.exists('missing.txt')
            expect(exists).toBe(false)
        })
    })

    describe('env operations', () => {
        test('gets cwd', () => {
            expect(localOperations.env.cwd()).toBe(process.cwd())
        })

        test('gets env var', () => {
            process.env.TEST_CLI_VAR = '42'
            expect(localOperations.env.get('TEST_CLI_VAR')).toBe('42')
        })
    })

    describe('search operations (real fs)', () => {
        const testDir = path.join(process.cwd(), '.test-search-dir')

        beforeAll(async () => {
            await fs.mkdir(testDir, { recursive: true })
            await fs.writeFile(path.join(testDir, 'file1.ts'), 'console.log("hello world")\n')
            await fs.writeFile(path.join(testDir, 'file2.ts'), 'console.log("something else")\n')
        })

        afterAll(async () => {
            await fs.rm(testDir, { recursive: true, force: true })
        })

        test('find returns joined file paths', async () => {
            const res = await localOperations.search.find(testDir, '*.ts')
            expect(res).toContain('file1.ts')
            expect(res).toContain('file2.ts')
        })

        test('grep returns stdout from exec', async () => {
            const res = await localOperations.search.grep(testDir, 'hello')
            expect(res).toContain('file1.ts')
            expect(res).toContain('hello')
        })

        test('grep handles empty matches gracefully (exit code 1)', async () => {
            const res = await localOperations.search.grep(testDir, 'missing_string_XYZ')
            expect(res).toBe('')
        })

        test('grep without ripgrep finds files git does not track, in any folder', async () => {
            const dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'december-grep-'))
            nodeFs.writeFileSync(path.join(dir, 'a.ts'), 'const freshName = 1\n')
            try {
                expect(await streamFallbackGrep(dir, 'fresh(Name|Other)', [], dir)).toContain(
                    'a.ts:1:'
                )
                const one = path.join(dir, 'a.ts')
                expect(await streamFallbackGrep(one, 'freshName', [], os.tmpdir())).toContain(
                    `${path.join(path.basename(dir), 'a.ts')}:1:`
                )
                expect(await streamFallbackGrep(dir, '-missing', [], dir)).toBe('')
            } finally {
                nodeFs.rmSync(dir, { recursive: true, force: true })
            }
        })

        test('grep without ripgrep finds what rg finds for \\d and a|b (#706)', async () => {
            const dir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'december-grep-'))
            nodeFs.writeFileSync(path.join(dir, 'a.ts'), 'const MAX = 10_000\nconst ddd = "d_d"\n')
            try {
                expect(await streamFallbackGrep(dir, '\\d+_\\d+', [], dir)).toBe(
                    'a.ts:1:const MAX = 10_000'
                )
                expect(await streamFallbackGrep(dir, '[\\d_]{6}|nothing', [], dir)).toBe(
                    'a.ts:1:const MAX = 10_000'
                )
            } finally {
                nodeFs.rmSync(dir, { recursive: true, force: true })
            }
        })

        test.each([
            ['\\d+', '[0-9]+'],
            ['\\D', '[^0-9]'],
            ['[\\w.-]+@[^\\s]+', '[[:alnum:]_.-]+@[^[:space:]]+'],
            // an escaped backslash before a d is no digit
            ['C:\\\\dir', 'C:\\\\dir'],
            ['foo\\(a\\[0\\]\\)\\d', 'foo\\(a\\[0\\]\\)[0-9]'],
            ['[]\\d]', '[]0-9]'],
        ])('toExtendedRegex(%s)', (query, expected) => {
            expect(toExtendedRegex(query)).toBe(expected)
        })

        test('grep throws on other errors', async () => {
            // searching in a non-existent dir should throw error (exit code 2)
            await expect(
                localOperations.search.grep(testDir + '-nonexistent', 'fatal')
            ).rejects.toThrow()
        })

        test('find streams results and filters ignored workspace directories like node_modules', async () => {
            const ignoredDir = path.join(testDir, 'node_modules')
            await fs.mkdir(ignoredDir, { recursive: true })
            await fs.writeFile(path.join(ignoredDir, 'dep.ts'), 'export const dep = 1;\n')
            const res = await localOperations.search.find(testDir, '*.ts')
            expect(res).toContain('file1.ts')
            expect(res).toContain('file2.ts')
            expect(res).not.toContain('dep.ts')
        })

        test('grep handles regex queries with quotes and special characters without shell escaping failure', async () => {
            const res = await localOperations.search.grep(
                testDir,
                'console\\.log\\("hello world"\\)'
            )
            expect(res).toContain('file1.ts')
            expect(res).toContain('hello world')
        })
    })

    describe('ui operations', () => {
        test('askQuestion throws not implemented', async () => {
            await expect(localOperations.ui.askQuestion({} as any)).rejects.toThrow(
                'Not implemented here'
            )
        })

        test('requestPermission returns { block: false }', async () => {
            const res = await localOperations.ui.requestPermission({} as any)
            expect(res).toEqual({ block: false })
        })
    })

    describe('browser operations', () => {
        let navigateSpy: any

        beforeEach(() => {
            navigateSpy = spyOn(browserRunner, 'navigate')
        })

        afterEach(() => {
            mock.restore()
        })

        test('navigate returns cleaned text on success', async () => {
            navigateSpy.mockResolvedValue({ text: 'Hello World' })

            const res = await localOperations.browser.navigate('http://example.com')
            expect(res).toEqual({ text: 'Hello World' })
            expect(navigateSpy).toHaveBeenCalledWith('http://example.com')
        })

        test('navigate returns error on non-ok status', async () => {
            navigateSpy.mockResolvedValue({ text: '', error: 'HTTP Error (404): Not Found' })

            const res = await localOperations.browser.navigate('http://example.com')
            expect(res).toEqual({ text: '', error: 'HTTP Error (404): Not Found' })
            expect(navigateSpy).toHaveBeenCalledWith('http://example.com')
        })

        test('navigate returns error if fetch throws', async () => {
            navigateSpy.mockResolvedValue({ text: '', error: 'Network error' })

            const res = await localOperations.browser.navigate('http://example.com')
            expect(res).toEqual({ text: '', error: 'Network error' })
            expect(navigateSpy).toHaveBeenCalledWith('http://example.com')
        })

        test('action delegates to browserRunner.action', async () => {
            const actionSpy = spyOn(browserRunner, 'action').mockResolvedValue({
                success: true,
                action: 'click',
            })

            const res = await localOperations.browser.action({ action: 'click' })
            expect(res).toEqual({ success: true, action: 'click' })
            expect(actionSpy).toHaveBeenCalledWith({ action: 'click' })
        })

        test('close delegates to browserRunner.close', async () => {
            const closeSpy = spyOn(browserRunner, 'close').mockResolvedValue(undefined)

            await localOperations.browser.close()
            expect(closeSpy).toHaveBeenCalled()
        })
    })

    describe('lsp and diagnostics operations', () => {
        test('has lsp and diagnostics functions defined on localOperations', () => {
            expect(typeof localOperations.diagnostics?.getDiagnostics).toBe('function')
            expect(typeof localOperations.lsp?.getDefinition).toBe('function')
            expect(typeof localOperations.lsp?.getReferences).toBe('function')
            expect(typeof localOperations.lsp?.getOutline).toBe('function')
            expect(typeof localOperations.lsp?.shutdown).toBe('function')
        })

        test('returns empty results when cwd is not a typescript project', async () => {
            const emptyDir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'non-ts-dir-'))
            try {
                const defs = await localOperations.lsp!.getDefinition(
                    path.join(emptyDir, 'file.txt'),
                    1,
                    1
                )
                expect(defs).toEqual([])

                const refs = await localOperations.lsp!.getReferences(
                    path.join(emptyDir, 'file.txt'),
                    1,
                    1
                )
                expect(refs).toEqual([])

                const outline = await localOperations.lsp!.getOutline(
                    path.join(emptyDir, 'file.txt')
                )
                expect(outline).toEqual([])

                const diags = await localOperations.diagnostics!.getDiagnostics(
                    path.join(emptyDir, 'file.txt')
                )
                expect(diags).toEqual([])
            } finally {
                nodeFs.rmSync(emptyDir, { recursive: true, force: true })
            }
        })
    })
})
