import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'bun:test'

import {
    anySignal,
    formatTaskNotification,
    launcherScript,
    parseTaskLine,
    SandboxTasks,
} from '../../src/sandbox-tasks'
import { canRunTaskScripts, localSandbox } from '../local-bash-sandbox'

import type { SandboxTasksOptions } from '../../src/sandbox-tasks'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (check: () => Promise<boolean> | boolean, ms = 6000): Promise<void> => {
    const end = Date.now() + ms
    while (Date.now() < end) {
        if (await check()) return
        await sleep(40)
    }
    throw new Error('the wait for the test condition ran out')
}

const isAlive = (pid: number | undefined): boolean => {
    if (!pid) return false
    try {
        process.kill(pid, 0)
        return true
    } catch {
        // Intentionally swallowed: no such process
        return false
    }
}

describe.skipIf(!canRunTaskScripts)('K1: background tasks of the sandbox', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'december-tasks-test-'))
    const home = path.join(root, 'home')
    const work = path.join(root, 'work dir')
    fs.mkdirSync(home)
    fs.mkdirSync(work)
    const started: Array<{ tasks: SandboxTasks; id: string }> = []
    let folders = 0

    /** a registry on a fake sandbox, with a task folder of its own unless one is given */
    const make = (options: Partial<SandboxTasksOptions> = {}) => {
        const fake = localSandbox(home)
        const dir = options.dir ?? path.join(root, `tasks-${folders++}`)
        const tasks = new SandboxTasks({
            getSandbox: async () => fake.sandbox,
            dir,
            defaultCwd: work,
            ...options,
        })
        const track = (id: string | undefined) => {
            if (id) started.push({ tasks, id })
            return id as string
        }
        return { tasks, dir, track, ...fake }
    }

    afterAll(async () => {
        for (const { tasks, id } of started) {
            await tasks.kill(id).catch(() => {
                // Intentionally swallowed: the task is over or its folder is gone
            })
        }
        fs.rmSync(root, { recursive: true, force: true })
    })

    describe('a command in the foreground', () => {
        it('gives the exit code and the output of both streams, and leaves no task behind', async () => {
            const { tasks, dir } = make()
            const chunks: string[] = []
            const result = await tasks.exec('echo hello; echo problem >&2; exit 3', {
                waitMsBeforeAsync: 5000,
                onData: (chunk) => chunks.push(chunk),
            })
            expect(result).toEqual({ exitCode: 3, output: 'hello\nproblem\n' })
            expect(result.taskId).toBeUndefined()
            expect(chunks.join('')).toBe('hello\nproblem\n')
            expect(await tasks.list()).toEqual([])
            expect(fs.readdirSync(dir)).toEqual([])
        })

        it('runs the command in bash, in the folder it was given', async () => {
            const { tasks } = make()
            // [[ ]], arrays and BASH_VERSION are not in sh
            const result = await tasks.exec(
                'a=(one two); [[ -n $BASH_VERSION && ${a[1]} == two ]] && echo is-bash; pwd',
                { waitMsBeforeAsync: 5000 }
            )
            expect(result).toEqual({ exitCode: 0, output: `is-bash\n${work}\n` })

            const other = await tasks.exec('pwd', { waitMsBeforeAsync: 5000, cwd: root })
            expect(other.output).toBe(`${root}\n`)
        })

        it('starts the command with bash -l -c, never with sh', () => {
            const script = launcherScript({
                options: { dir: '/tmp/december-tasks' },
                id: 'task-abc123',
                command: 'echo hi',
                cwd: '/workspace',
                background: false,
            })
            expect(script).toContain('bash -l -c "$(cat "$T/cmd")"')
            expect(script).not.toMatch(/(^|[\s;|&])sh -c/)
        })

        it('keeps every character of the command: quotes, dollars, new lines', async () => {
            const { tasks } = make()
            const command = `printf '%s\\n' "it's" 'a "quoted" $HOME' "$(echo sub)"\necho 'second line'`
            const result = await tasks.exec(command, { waitMsBeforeAsync: 5000 })
            expect(result).toEqual({
                exitCode: 0,
                output: 'it\'s\na "quoted" $HOME\nsub\nsecond line\n',
            })
        })

        it('gives the secrets of the run to the command as environment values', async () => {
            const { tasks, runs } = make({ getEnvs: () => ({ DEPLOY_TOKEN: 'value-of-the-run' }) })
            const result = await tasks.exec('echo "token=$DEPLOY_TOKEN"', {
                waitMsBeforeAsync: 5000,
            })
            expect(result.output).toBe('token=value-of-the-run\n')
            // the value is an environment value of the command, never a part of the script
            expect(runs[0]!.script).not.toContain('value-of-the-run')
        })

        it('fails with a clear message for a folder that does not exist', async () => {
            const { tasks } = make()
            const result = await tasks.exec('echo never', {
                waitMsBeforeAsync: 5000,
                cwd: path.join(root, 'no-such-folder'),
            })
            expect(result.exitCode).toBe(1)
            expect(result.output).toContain('No such file or directory')
            expect(result.output).not.toContain('never')
        })

        it('gives exit code 127 for a command that does not exist', async () => {
            const { tasks } = make()
            const result = await tasks.exec('no-such-command-of-december', {
                waitMsBeforeAsync: 5000,
            })
            expect(result.exitCode).toBe(127)
            expect(result.output).toContain('not found')
        })

        it('does not wait for a program the command left running, and lists no task for it', async () => {
            const { tasks } = make()
            const startedAt = Date.now()
            const result = await tasks.exec('(sleep 2; echo late) & echo started', {
                waitMsBeforeAsync: 20_000,
            })
            expect(result).toEqual({ exitCode: 0, output: 'started\n' })
            // about one second for the last output, not the two seconds of the program
            expect(Date.now() - startedAt).toBeLessThan(1900)
            expect(await tasks.list()).toEqual([])
            expect(await tasks.takeFinished({ force: true })).toEqual([])
        })
    })

    describe('a command that moves to the background', () => {
        it('run_in_background answers at once with a task id, and the command keeps running', async () => {
            const { tasks, track } = make()
            const marker = path.join(root, 'bg-marker.txt')
            const startedAt = Date.now()
            const result = await tasks.exec(
                `echo up; sleep 0.8; echo done > ${JSON.stringify(marker)}`,
                {
                    runInBackground: true,
                }
            )
            const id = track(result.taskId)
            expect(Date.now() - startedAt).toBeLessThan(700)
            expect(result.exitCode).toBeNull()
            expect(result.output).toBe('')
            expect(id).toMatch(/^task-[a-z0-9]{6}$/)

            const status = await tasks.status(id)
            expect(status.status).toBe('running')
            expect(status.type).toBe('shell')
            expect(status.command).toContain('echo up; sleep 0.8')
            expect(isAlive(status.pid)).toBe(true)
            expect(fs.existsSync(marker)).toBe(false)

            // nobody waits on it, and it still does its work
            await until(() => fs.existsSync(marker))
            await until(async () => (await tasks.status(id)).status === 'completed')
            const end = await tasks.status(id)
            expect(end.exitCode).toBe(0)
            expect(end.output).toBe('up\n')
        })

        it('moves to the background when the wait ends, with the output so far', async () => {
            const { tasks, track } = make()
            const startedAt = Date.now()
            const result = await tasks.exec('echo first; sleep 1.2; echo second; exit 4', {
                waitMsBeforeAsync: 300,
            })
            const id = track(result.taskId)
            const took = Date.now() - startedAt
            expect(took).toBeGreaterThanOrEqual(290)
            expect(took).toBeLessThan(1100)
            expect(result.exitCode).toBeNull()
            expect(result.output).toBe('first\n')
            expect((await tasks.status(id)).status).toBe('running')

            // the command was not stopped by the end of the wait
            await until(async () => (await tasks.status(id)).status !== 'running')
            const end = await tasks.status(id)
            expect(end.status).toBe('failed')
            expect(end.exitCode).toBe(4)
            // the first read after the move gives only what the tool result did not have
            expect(await tasks.readOutput(id)).toEqual({
                status: 'failed',
                exitCode: 4,
                output: 'second\n',
            })
        })

        it('gives the result, and no task, for a command that ends before the wait does', async () => {
            const { tasks } = make()
            const result = await tasks.exec('sleep 0.3; echo in time', { waitMsBeforeAsync: 3000 })
            expect(result).toEqual({ exitCode: 0, output: 'in time\n' })
            expect(await tasks.list()).toEqual([])
        })

        it('lists the background tasks, the oldest first', async () => {
            const { tasks, track } = make()
            const ids = ['task-zzzzz1', 'task-aaaaa2']
            const withIds = new SandboxTasks({
                getSandbox: async () => localSandbox(home).sandbox,
                dir: path.join(root, 'tasks-list'),
                defaultCwd: work,
                makeId: () => ids.shift() as string,
            })
            const first = await withIds.exec('sleep 20', { runInBackground: true })
            started.push({ tasks: withIds, id: first.taskId as string })
            await sleep(1100)
            const second = await withIds.exec('echo quick', { runInBackground: true })
            started.push({ tasks: withIds, id: second.taskId as string })
            await until(async () => (await withIds.status('task-aaaaa2')).status === 'completed')

            const list = await withIds.list()
            expect(list.map((task) => [task.id, task.status, task.command])).toEqual([
                ['task-zzzzz1', 'running', 'sleep 20'],
                ['task-aaaaa2', 'completed', 'echo quick'],
            ])
            expect(list[0]!.elapsedMs).toBeGreaterThanOrEqual(1000)
            expect(list[1]!.exitCode).toBe(0)
            // another folder of tasks is another sandbox: nothing of it shows here
            expect(await tasks.list()).toEqual([])
            track(undefined)
        })
    })

    describe('the processes of a task', () => {
        const processes = (): Array<{ pid: number; ppid: number; pgid: number; args: string }> =>
            Bun.spawnSync(['ps', '-eo', 'pid=,ppid=,pgid=,args='])
                .stdout.toString()
                .split('\n')
                .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
                .filter((match): match is RegExpExecArray => Boolean(match))
                .map((match) => ({
                    pid: Number(match[1]),
                    ppid: Number(match[2]),
                    pgid: Number(match[3]),
                    args: match[4]!,
                }))

        it('names its helpers, so a process list can tell them from the work of the user', async () => {
            const { tasks, launchers, dir } = make({ dir: path.join(root, 'december-tasks') })
            const controller = new AbortController()
            const running = tasks.exec('sleep 20', {
                waitMsBeforeAsync: 60_000,
                signal: controller.signal,
            })
            const id = () =>
                fs.existsSync(dir)
                    ? fs.readdirSync(dir).find((name) => name.startsWith('task-'))
                    : undefined
            await until(() => Boolean(id()) && fs.existsSync(path.join(dir, id()!, 'lpid')))
            await sleep(700)
            const runnerPid = Number(fs.readFileSync(path.join(dir, id()!, 'pid'), 'utf8'))
            const launcherPid = launchers[0]!.pid

            const launcherChildren = new Set<string>()
            let group: string[] = []
            for (let i = 0; i < 6; i++) {
                const all = processes()
                for (const item of all) {
                    if (item.ppid === launcherPid) launcherChildren.add(item.args.split(' ')[0]!)
                }
                group = all.filter((item) => item.pgid === runnerPid).map((item) => item.args)
                await sleep(60)
            }
            // the wait of the launcher is no child process: no sleep row for every command
            expect([...launcherChildren].filter((name) => name === 'sleep')).toEqual([])
            // the group of the task: the runner, the log writer and its dd, and the command
            const own = group.filter((args) => !args.includes('december-task'))
            // (bash runs a single command in its own place, so there is no shell row)
            expect(own).toEqual(['sleep 20'])
            expect(group.filter((args) => args.startsWith('dd ')).length).toBe(1)

            controller.abort()
            expect((await running).exitCode).toBe(130)
            await until(() => processes().every((item) => item.pgid !== runnerPid))
        }, 15_000)
    })

    describe('the output of a task', () => {
        it('gives only the output since the last read', async () => {
            const { tasks, track } = make()
            const step = path.join(root, 'read-step')
            const result = await tasks.exec(
                `echo one; until [ -f ${JSON.stringify(step)} ]; do sleep 0.05; done; echo two; echo three`,
                { runInBackground: true }
            )
            const id = track(result.taskId)
            await until(async () => (await tasks.status(id)).output.includes('one'))

            expect(await tasks.readOutput(id)).toEqual({ status: 'running', output: 'one\n' })
            expect(await tasks.readOutput(id)).toEqual({ status: 'running', output: '' })

            fs.writeFileSync(step, '')
            await until(async () => (await tasks.status(id)).status === 'completed')
            expect(await tasks.readOutput(id)).toEqual({
                status: 'completed',
                exitCode: 0,
                output: 'two\nthree\n',
            })
            expect((await tasks.readOutput(id)).output).toBe('')
            // the status still shows the end of all of it
            expect((await tasks.status(id)).output).toBe('one\ntwo\nthree\n')
        })

        it('filters the new lines with a regex, and moves past the lines it left out', async () => {
            const { tasks, track } = make()
            const result = await tasks.exec(
                'echo "ok 1"; echo "ERROR boom"; echo "ok 2"; echo "error small"',
                { runInBackground: true }
            )
            const id = track(result.taskId)
            await until(async () => (await tasks.status(id)).status === 'completed')

            const filtered = await tasks.readOutput(id, '^ERROR|small$')
            expect(filtered.output).toBe('ERROR boom\nerror small')
            // the lines that did not match are read too: they do not come back
            expect((await tasks.readOutput(id)).output).toBe('')
        })

        it('refuses a bad filter and keeps the read position', async () => {
            const { tasks, track, runs } = make()
            const result = await tasks.exec('echo kept', { runInBackground: true })
            const id = track(result.taskId)
            await until(async () => (await tasks.status(id)).status === 'completed')

            const before = runs.length
            await expect(tasks.readOutput(id, '([unclosed')).rejects.toThrow('invalid filter regex')
            // nothing ran in the sandbox for it
            expect(runs.length).toBe(before)
            expect((await tasks.readOutput(id)).output).toBe('kept\n')
        })

        it('keeps the newest output of a task that prints more than the log holds', async () => {
            const { tasks, track, dir } = make({ logCapBytes: 4096, logKeepBytes: 1024 })
            const result = await tasks.exec(
                "head -c 20000 /dev/zero | tr '\\0' x; echo; echo THE-END",
                { runInBackground: true }
            )
            const id = track(result.taskId)
            await until(async () => (await tasks.status(id)).status === 'completed')

            const read = await tasks.readOutput(id)
            expect(read.output.endsWith('\nTHE-END\n')).toBe(true)
            expect(read.output.length).toBeLessThanOrEqual(1024)
            // what was dropped before the read is counted, not hidden
            expect(read.missedChars).toBe(20000 + '\nTHE-END\n'.length - read.output.length)
            const logs = fs
                .readdirSync(path.join(dir, id))
                .filter((name) => name.startsWith('log.'))
            expect(logs.length).toBe(1)
            expect(fs.statSync(path.join(dir, id, logs[0]!)).size).toBeLessThanOrEqual(4096)
        })
    })

    describe('stopping a task', () => {
        it('kills a background task and everything it started', async () => {
            const { tasks, track, dir } = make()
            const childPidFile = path.join(root, 'kill-child.pid')
            const result = await tasks.exec(
                `sleep 60 & echo $! > ${JSON.stringify(childPidFile)}; echo serving; wait`,
                { runInBackground: true }
            )
            const id = track(result.taskId)
            await until(
                () =>
                    fs.existsSync(childPidFile) &&
                    fs.readFileSync(childPidFile, 'utf8').trim() !== ''
            )
            const childPid = Number.parseInt(fs.readFileSync(childPidFile, 'utf8'), 10)
            const runnerPid = (await tasks.status(id)).pid
            expect(isAlive(childPid)).toBe(true)
            expect(isAlive(runnerPid)).toBe(true)

            expect(await tasks.kill(id)).toBe(true)

            const status = await tasks.status(id)
            expect(status.status).toBe('killed')
            expect(status.exitCode).not.toBe(0)
            expect(status.output).toBe('serving\n')
            await until(() => !isAlive(childPid) && !isAlive(runnerPid))
            expect(fs.existsSync(path.join(dir, id, 'killed'))).toBe(true)
            // whoever stopped it knows: no note about its end
            expect(await tasks.takeFinished({ force: true })).toEqual([])
            // a second kill of a task that is over is fine, and it stays killed
            expect(await tasks.kill(id)).toBe(true)
            expect((await tasks.status(id)).status).toBe('killed')
        })

        it('kills a task that ignores the first signal', async () => {
            const { tasks, track } = make()
            const result = await tasks.exec(
                "trap '' TERM; echo stubborn; while :; do sleep 0.2; done",
                {
                    runInBackground: true,
                }
            )
            const id = track(result.taskId)
            await until(async () => (await tasks.status(id)).output.includes('stubborn'))
            const runnerPid = (await tasks.status(id)).pid

            expect(await tasks.kill(id)).toBe(true)
            expect((await tasks.status(id)).status).toBe('killed')
            await until(() => !isAlive(runnerPid))
        }, 15_000)

        it('refuses an id that is not a task, with no command in the sandbox', async () => {
            const { tasks, runs } = make()
            for (const bad of ['../../etc', 'task-1; touch /tmp/x', '', 'task-UPPER1', '$(id)']) {
                await expect(tasks.status(bad)).rejects.toThrow('no task with id')
                await expect(tasks.kill(bad)).rejects.toThrow('no task with id')
                await expect(tasks.readOutput(bad)).rejects.toThrow('Use action "list".')
            }
            expect(runs.length).toBe(0)
        })

        it('says so for an id that no task has', async () => {
            const { tasks } = make()
            const message = 'no task with id task-nope12. Use action "list".'
            await expect(tasks.status('task-nope12')).rejects.toThrow(message)
            await expect(tasks.readOutput('task-nope12')).rejects.toThrow(message)
            await expect(tasks.kill('task-nope12')).rejects.toThrow(message)
        })

        it('stops a foreground command when the signal aborts, and gives exit code 130', async () => {
            const { tasks, dir } = make()
            const childPidFile = path.join(root, 'abort-child.pid')
            const controller = new AbortController()
            setTimeout(() => controller.abort(), 300)
            const startedAt = Date.now()
            const result = await tasks.exec(
                `echo working; sleep 60 & echo $! > ${JSON.stringify(childPidFile)}; wait`,
                { waitMsBeforeAsync: 60_000, signal: controller.signal }
            )
            expect(result).toEqual({ exitCode: 130, output: 'working\n' })
            expect(Date.now() - startedAt).toBeLessThan(4000)
            const childPid = Number.parseInt(fs.readFileSync(childPidFile, 'utf8'), 10)
            await until(() => !isAlive(childPid))
            // a stopped command is no background task
            expect(await tasks.list()).toEqual([])
            await until(() => fs.readdirSync(dir).length === 0)
        })

        it('starts nothing when the signal is aborted already', async () => {
            const { tasks, runs } = make()
            const controller = new AbortController()
            controller.abort()
            const result = await tasks.exec('echo never', {
                waitMsBeforeAsync: 5000,
                signal: controller.signal,
            })
            expect(result).toEqual({ exitCode: 130, output: '' })
            expect(runs.length).toBe(0)
        })

        it('does not stop a task that moved to the background when the signal aborts later', async () => {
            const { tasks, track } = make()
            const controller = new AbortController()
            const result = await tasks.exec('echo server up; sleep 30', {
                waitMsBeforeAsync: 250,
                signal: controller.signal,
            })
            const id = track(result.taskId)
            expect(result.exitCode).toBeNull()
            // the turn ends, or the user stops the run: the dev server stays up
            controller.abort()
            await sleep(300)
            expect((await tasks.status(id)).status).toBe('running')
        })
    })

    describe('the note about a task that ended', () => {
        it('tells about a finished background task one time, in the form of the terminal', async () => {
            const { tasks, track } = make({ makeId: () => 'task-note01' })
            const result = await tasks.exec(
                'echo building; sleep 0.3; echo "2 tests failed"; exit 2',
                {
                    runInBackground: true,
                }
            )
            const id = track(result.taskId)
            // it still runs: nothing to tell
            expect(await tasks.takeNotifications()).toEqual([])
            await until(async () => (await tasks.status(id)).status === 'failed')

            const notes = await tasks.takeNotifications()
            expect(notes.length).toBe(1)
            // the time is in whole seconds of the sandbox clock: 0s or 1s for this task
            expect(notes[0]!.replace(/after [01]s\./, 'after 0s.')).toBe(
                [
                    '<task-notification>',
                    'Background shell task-note01 (echo building; sleep 0.3; echo "2 tests failed"; exit 2) exited with code 2 after 0s.',
                    'Last output:',
                    'building',
                    '2 tests failed',
                    '</task-notification>',
                ].join('\n')
            )
            // each task is told one time
            expect(await tasks.takeNotifications({ force: true })).toEqual([])
        })

        it('does not ask the sandbox again while it knows that no task runs', async () => {
            const { tasks, runs } = make()
            expect(await tasks.takeFinished({ force: true })).toEqual([])
            const asked = runs.length
            expect(await tasks.takeFinished()).toEqual([])
            expect(await tasks.takeFinished()).toEqual([])
            expect(runs.length).toBe(asked)
            // the start of a run always asks: a task may have ended between two runs
            await tasks.takeFinished({ force: true })
            expect(runs.length).toBe(asked + 1)
        })

        it('tells about a task that moved to the background when its wait ended', async () => {
            const { tasks, track } = make()
            const result = await tasks.exec('echo start; sleep 0.6; echo all good', {
                waitMsBeforeAsync: 200,
            })
            const id = track(result.taskId)
            expect(result.exitCode).toBeNull()
            await until(async () => (await tasks.status(id)).status === 'completed')
            const notes = await tasks.takeNotifications()
            expect(notes.length).toBe(1)
            expect(notes[0]).toContain(
                `Background shell ${id} (echo start; sleep 0.6; echo all good) exited with code 0 after`
            )
            expect(notes[0]).toContain('Last output:\nstart\nall good\n</task-notification>')
        })
    })

    describe('after a worker restart', () => {
        it('reads the tasks of the sandbox with a new registry: list, status, output, note, kill', async () => {
            const before = make()
            const gate = path.join(root, 'restart-gate')
            const waiting = await before.tasks.exec(
                `echo one; until [ -f ${JSON.stringify(gate)} ]; do sleep 0.05; done; echo two; exit 5`,
                { runInBackground: true }
            )
            const server = await before.tasks.exec('echo listening; sleep 60', {
                runInBackground: true,
            })
            const waitingId = before.track(waiting.taskId)
            const serverId = before.track(server.taskId)
            await until(async () => (await before.tasks.status(waitingId)).output.includes('one'))
            expect((await before.tasks.readOutput(waitingId)).output).toBe('one\n')

            // the worker is gone: a new one has no memory, a new sandbox object, the same sandbox
            const after = make({ dir: before.dir })
            const list = await after.tasks.list()
            expect(list.map((task) => task.id).sort()).toEqual([waitingId, serverId].sort())
            expect(list.every((task) => task.status === 'running')).toBe(true)
            expect((await after.tasks.status(serverId)).output).toBe('listening\n')

            fs.writeFileSync(gate, '')
            await until(async () => (await after.tasks.status(waitingId)).status === 'failed')
            // the read position is in the sandbox: "one" does not come a second time
            expect(await after.tasks.readOutput(waitingId)).toEqual({
                status: 'failed',
                exitCode: 5,
                output: 'two\n',
            })
            // the new worker did not start the task, and still tells the model about its end
            const notes = await after.tasks.takeNotifications({ force: true })
            expect(notes.length).toBe(1)
            expect(notes[0]).toContain(`Background shell ${waitingId} (`)
            expect(notes[0]).toContain('exited with code 5 after')

            const serverPid = (await after.tasks.status(serverId)).pid
            expect(await after.tasks.kill(serverId)).toBe(true)
            await until(() => !isAlive(serverPid))
            expect((await after.tasks.status(serverId)).status).toBe('killed')
        })

        it('keeps a command that lost its worker in the middle of the wait, as a background task', async () => {
            const { tasks, track, launchers, dir } = make({ letGoTimeoutMs: 1500 })
            // the connection of the worker breaks: the launcher dies, the command does not
            setTimeout(() => launchers[0]?.kill(), 400)
            const result = await tasks.exec('echo alive; sleep 1.5; echo finished', {
                waitMsBeforeAsync: 60_000,
            })
            const id = track(result.taskId)
            expect(result.exitCode).toBeNull()
            expect(result.output).toBe('alive\n')
            expect(fs.existsSync(path.join(dir, id, 'bg'))).toBe(true)
            expect((await tasks.status(id)).status).toBe('running')

            await until(async () => (await tasks.status(id)).status === 'completed')
            expect((await tasks.readOutput(id)).output).toBe('finished\n')
        })

        it('lets go by itself when its worker never tells it to (the worker is gone)', async () => {
            const { tasks, track, sandbox, dir } = make({ letGoGraceMs: 500, letGoTimeoutMs: 6000 })
            // the worker cannot reach the sandbox to say "let go": only the launcher's own
            // deadline (the wait and some room) can move the command to the background
            const run = sandbox.commands.run
            sandbox.commands.run = async (script: string, opts: any = {}) => {
                if (script.includes('kill -USR1')) throw new Error('the sandbox did not answer')
                return run(script, opts)
            }
            const result = await tasks.exec('echo long job; sleep 20', { waitMsBeforeAsync: 500 })
            const id = track(result.taskId)
            expect(result.exitCode).toBeNull()
            expect(result.output).toBe('long job\n')
            expect(fs.existsSync(path.join(dir, id, 'bg'))).toBe(true)
            // the launcher is gone, the command is not
            expect(fs.existsSync(path.join(dir, id, 'fg'))).toBe(false)
            expect((await tasks.status(id)).status).toBe('running')
        }, 15_000)

        it('says that a task is over when its runner was killed with no exit code', async () => {
            const { tasks, track } = make()
            const result = await tasks.exec('echo before; sleep 60', { runInBackground: true })
            const id = track(result.taskId)
            const pid = (await tasks.status(id)).pid as number
            // kill -9 of the whole group, as the kernel does when memory runs out
            process.kill(-pid, 'SIGKILL')
            await until(() => !isAlive(pid))

            const status = await tasks.status(id)
            expect(status.status).toBe('failed')
            expect(status.exitCode).toBe(137)
            const notes = await tasks.takeNotifications({ force: true })
            expect(notes[0]).toContain('exited with code 137')
        })
    })

    describe('with no sandbox', () => {
        it('fails every step with the true reason, and the notes give nothing', async () => {
            const tasks = new SandboxTasks({
                getSandbox: async () => {
                    throw new Error('the sandbox is not connected')
                },
                dir: path.join(root, 'tasks-none'),
            })
            const reason = 'the sandbox is not connected'
            await expect(tasks.exec('echo hi', { waitMsBeforeAsync: 1000 })).rejects.toThrow(reason)
            await expect(tasks.exec('echo hi', { runInBackground: true })).rejects.toThrow(reason)
            await expect(tasks.list()).rejects.toThrow(reason)
            await expect(tasks.status('task-abc123')).rejects.toThrow(reason)
            await expect(tasks.readOutput('task-abc123')).rejects.toThrow(reason)
            await expect(tasks.kill('task-abc123')).rejects.toThrow(reason)
            await expect(tasks.takeFinished({ force: true })).rejects.toThrow(reason)
            // the hook of a turn must not fail the turn
            expect(await tasks.takeNotifications({ force: true })).toEqual([])
        })

        it('fails when the sandbox cannot start the command', async () => {
            const tasks = new SandboxTasks({
                getSandbox: async () => ({
                    commands: {
                        run: async () => {
                            throw new Error('sandbox was not found')
                        },
                    },
                }),
            })
            await expect(tasks.exec('echo hi', { waitMsBeforeAsync: 1000 })).rejects.toThrow(
                'sandbox was not found'
            )
        })

        it('fails when the task folder cannot be made', async () => {
            const file = path.join(root, 'a-file')
            fs.writeFileSync(file, 'x')
            const { tasks } = make({ dir: path.join(file, 'tasks') })
            await expect(tasks.exec('echo hi', { waitMsBeforeAsync: 2000 })).rejects.toThrow(
                'could not make the task folder'
            )
        })
    })
})

describe('parseTaskLine', () => {
    const command = Buffer.from('bun dev --port 3000').toString('base64')

    it('reads a running task', () => {
        expect(
            parseTaskLine(
                `__DECEMBER_TASK__ task task-abc123 running - 0 1 4242 1000 - 1075 ${command}`
            )
        ).toEqual({
            id: 'task-abc123',
            running: true,
            exitCode: null,
            killed: false,
            background: true,
            pid: 4242,
            startSec: 1000,
            elapsedMs: 75_000,
            command: 'bun dev --port 3000',
        })
    })

    it('reads a finished task: the time is from its start to its end, not to now', () => {
        const task = parseTaskLine(
            `__DECEMBER_TASK__ task task-abc123 done 2 1 1 4242 1000 1030 9999 ${command}`
        )
        expect(task?.running).toBe(false)
        expect(task?.exitCode).toBe(2)
        expect(task?.killed).toBe(true)
        expect(task?.elapsedMs).toBe(30_000)
    })

    it('gives nothing for other lines', () => {
        expect(parseTaskLine('')).toBeNull()
        expect(parseTaskLine('__DECEMBER_TASK__ none')).toBeNull()
        expect(parseTaskLine('__DECEMBER_TASK__ running 2')).toBeNull()
        expect(
            parseTaskLine(`__DECEMBER_TASK__ task ../x running - 0 1 1 1 - 1 ${command}`)
        ).toBeNull()
        expect(parseTaskLine('a line of the login shell')).toBeNull()
    })
})

describe('formatTaskNotification', () => {
    const task = {
        id: 'task-abc123',
        type: 'shell' as const,
        command: 'bun test',
        status: 'failed' as const,
        exitCode: 1,
        elapsedMs: 125_000,
        output: '',
    }

    it('has the form of the terminal note', () => {
        expect(formatTaskNotification({ ...task, output: 'a\nb\n' })).toBe(
            '<task-notification>\nBackground shell task-abc123 (bun test) exited with code 1 after 2m 5s.\nLast output:\na\nb\n</task-notification>'
        )
    })

    it('leaves the output part out when the task printed nothing', () => {
        expect(formatTaskNotification(task)).toBe(
            '<task-notification>\nBackground shell task-abc123 (bun test) exited with code 1 after 2m 5s.\n</task-notification>'
        )
    })

    it('shows the last 10 lines, cuts long lines and a long command', () => {
        const output =
            Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') + '\n' + 'x'.repeat(500)
        const note = formatTaskNotification({
            ...task,
            command: `echo ${'y'.repeat(300)}\n  && echo second`,
            output,
        })
        const lines = note.split('\n')
        // open tag, first line, "Last output:", 10 lines, close tag
        expect(lines.length).toBe(14)
        expect(lines[3]).toBe('line 21')
        expect(lines[12]!.length).toBe(201)
        expect(lines[1]!.length).toBeLessThan(160)
        expect(note).not.toContain('line 20\n')
    })
})

describe('anySignal', () => {
    it('aborts when one of the signals does', () => {
        const a = new AbortController()
        const b = new AbortController()
        const both = anySignal(a.signal, undefined, b.signal) as AbortSignal
        expect(both.aborted).toBe(false)
        b.abort()
        expect(both.aborted).toBe(true)
    })

    it('gives the one signal, or nothing', () => {
        const a = new AbortController()
        expect(anySignal(undefined, a.signal)).toBe(a.signal)
        expect(anySignal(undefined, undefined)).toBeUndefined()
        const done = new AbortController()
        done.abort()
        expect(anySignal(done.signal, a.signal)?.aborted).toBe(true)
    })
})
