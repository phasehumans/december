import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { prisma } from '@december/database'
import { CORE_TOOLS } from '@december/tools'
import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { RemotePlatformAdapter } from '../../src/remote-operations'
import * as runtime from '../../src/runtime'
import { SANDBOX_NOT_CONNECTED } from '../../src/sandbox-connection'
import { canRunTaskScripts, localSandbox } from '../local-bash-sandbox'

const BashTool = CORE_TOOLS.find((tool) => tool.name === 'bash')!
const ManageTaskTool = CORE_TOOLS.find((tool) => tool.name === 'manage_task')!

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (check: () => Promise<boolean> | boolean, ms = 8000): Promise<void> => {
    const end = Date.now() + ms
    while (Date.now() < end) {
        if (await check()) return
        await sleep(40)
    }
    throw new Error('the wait for the test condition ran out')
}

/** the bash and manage_task tools of the agent, run against the cloud adapter */
describe.skipIf(!canRunTaskScripts)('K1: the bash tool and manage_task in the cloud', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'december-bash-tasks-'))
    const home = path.join(root, 'home')
    const work = path.join(root, 'workspace')
    fs.mkdirSync(home)
    fs.mkdirSync(work)
    let sandboxSpy: ReturnType<typeof spyOn>
    let commandSpy: ReturnType<typeof spyOn>
    let folders = 0
    const cleanups: Array<() => Promise<unknown>> = []

    const make = (options: { signal?: AbortSignal } = {}) => {
        const fake = localSandbox(home)
        sandboxSpy.mockImplementation(async () => fake.sandbox)
        const adapter = new RemotePlatformAdapter('vm-bash-tasks', {
            sessionId: 'sess-bash-tasks',
            tasksDir: path.join(root, `tasks-${folders++}`),
            secretEnvs: { RUN_SECRET: 'from-the-run' },
            signal: options.signal,
        })
        // the folder of the sandbox, /workspace, is not on this machine
        adapter.env.cwd = () => work
        const context = (signal?: AbortSignal): any => ({
            operations: adapter,
            env: new Map(),
            onStream: () => {},
            signal,
        })
        const bash = (input: Record<string, unknown>, signal?: AbortSignal) =>
            BashTool.execute(input as any, context(signal)) as Promise<string>
        const manage = (input: Record<string, unknown>) =>
            ManageTaskTool.execute(input as any, context()) as Promise<string>
        cleanups.push(async () => {
            for (const task of await adapter.bash.listTasks().catch(() => [])) {
                await adapter.bash.killTask(task.id).catch(() => false)
            }
        })
        return { adapter, bash, manage, ...fake }
    }

    beforeEach(() => {
        sandboxSpy = spyOn(runtime, 'connectedSandbox')
        // a bash tool call must not take the old path of one blocking command
        commandSpy = spyOn(runtime, 'executeCommand').mockImplementation(async () => {
            throw new Error('the bash tool used the blocking command path')
        })
        // another test file can leave a spy on the same function: start the count at zero
        commandSpy.mockClear()
    })

    afterEach(async () => {
        for (const cleanup of cleanups.splice(0)) await cleanup()
        sandboxSpy.mockRestore()
        commandSpy.mockRestore()
    })

    afterAll(() => {
        fs.rmSync(root, { recursive: true, force: true })
    })

    it('runs a command and gives its output; a failed command gives its exit code', async () => {
        const { bash } = make()
        expect(await bash({ command: 'echo "secret is $RUN_SECRET"; pwd' })).toBe(
            `secret is from-the-run\n${work}`
        )
        expect(await bash({ command: 'echo nope >&2; exit 2' })).toBe(
            'Command failed with exit code 2:\nnope'
        )
        expect(commandSpy).not.toHaveBeenCalled()
    })

    it('starts a dev server in the background, and manage_task lists, reads and stops it', async () => {
        const { bash, manage, adapter } = make()
        const started = await bash({
            command: 'echo "listening on 3000"; while :; do sleep 0.2; done',
            run_in_background: true,
        })
        const id = /Started in background as (task-[a-z0-9]+)\./.exec(started)?.[1] as string
        expect(id).toBeTruthy()
        expect(started).toContain('You will be told when it finishes.')

        // later tool calls of the run still work while it runs
        expect(await bash({ command: 'echo still here' })).toBe('still here')

        const list = await manage({ action: 'list' })
        expect(list).toContain('Background tasks (1):')
        expect(list).toContain(`- [${id}] shell | running`)
        expect(list).toContain('echo "listening on 3000"')

        await until(async () =>
            (await manage({ action: 'status', taskId: id })).includes('listening')
        )
        const status = await manage({ action: 'status', taskId: id })
        expect(status).toContain(`Task [${id}] is currently: running`)
        expect(status).toContain('Last output:\nlistening on 3000')

        expect(await manage({ action: 'output', taskId: id })).toContain(
            'New output:\nlistening on 3000'
        )
        expect(await manage({ action: 'output', taskId: id })).toContain('(no new output)')

        expect(await manage({ action: 'kill', taskId: id })).toBe(
            `Successfully killed task [${id}].`
        )
        expect(await manage({ action: 'status', taskId: id })).toContain('is currently: killed')
        // the agent stopped it: no note about its end
        expect(await adapter.takeTaskNotifications({ force: true })).toEqual([])
    })

    it('moves a long command to the background when its wait ends, and tells the model when it is over', async () => {
        const { bash, manage, adapter } = make()
        const result = await bash({
            command: 'echo compiling; sleep 1.6; echo "built in 1.6s"',
            timeout: 1,
        })
        const id = /\[Auto-Backgrounded\] Task ID: (task-[a-z0-9]+)\./.exec(result)?.[1] as string
        expect(id).toBeTruthy()
        expect(result).toContain('Command is still running in the background.')
        expect(result).toContain('compiling')
        expect(result).not.toContain('built in')

        // while it runs there is nothing to tell
        expect(await adapter.takeTaskNotifications({ force: true })).toEqual([])
        await until(async () =>
            (await manage({ action: 'status', taskId: id })).includes('completed')
        )

        const notes = await adapter.takeTaskNotifications()
        expect(notes.length).toBe(1)
        expect(notes[0]).toStartWith(`<task-notification>\nBackground shell ${id} (echo compiling;`)
        expect(notes[0]).toContain('exited with code 0 after')
        expect(notes[0]).toEndWith('Last output:\ncompiling\nbuilt in 1.6s\n</task-notification>')
        expect(await adapter.takeTaskNotifications({ force: true })).toEqual([])

        // the model reads only what the tool result did not have
        expect(await manage({ action: 'output', taskId: id })).toContain(
            'New output:\nbuilt in 1.6s'
        )
    }, 15_000)

    it('keeps a background task across runs: a new adapter of the next run sees it', async () => {
        const first = make()
        const started = await first.bash({ command: 'echo up; sleep 30', run_in_background: true })
        const id = /as (task-[a-z0-9]+)\./.exec(started)?.[1] as string

        // the next run: a new adapter and a new sandbox object, the same task folder
        const next = localSandbox(home)
        sandboxSpy.mockImplementation(async () => next.sandbox)
        const adapter = new RemotePlatformAdapter('vm-bash-tasks', {
            sessionId: 'sess-bash-tasks',
            tasksDir: (first.adapter as any).options.tasksDir,
        })
        const list = await adapter.bash.listTasks()
        expect(list.map((task) => [task.id, task.status])).toEqual([[id, 'running']])
        expect((await adapter.bash.getTaskStatus(id)).output).toBe('up\n')
        expect(await adapter.bash.killTask(id)).toBe(true)
    })

    it('stops the command in flight when the run is stopped', async () => {
        const stop = new AbortController()
        const { bash, adapter } = make({ signal: stop.signal })
        setTimeout(() => stop.abort(), 300)
        const result = await bash({ command: 'echo started; sleep 60' })
        expect(result).toBe('Command failed with exit code 130:\nstarted')
        expect(await adapter.bash.listTasks()).toEqual([])
    })

    it('stops the command in flight when the tool call is aborted', async () => {
        const { bash, adapter } = make()
        const call = new AbortController()
        setTimeout(() => call.abort(), 300)
        const result = await bash({ command: 'echo started; sleep 60' }, call.signal)
        expect(result).toBe('Command failed with exit code 130:\nstarted')
        expect(await adapter.bash.listTasks()).toEqual([])
    })

    it('answers manage_task with a clear error for a wrong id and a bad filter', async () => {
        const { manage, bash } = make()
        expect(await manage({ action: 'status', taskId: 'task-nope12' })).toBe(
            'Error: no task with id task-nope12. Use action "list".'
        )
        expect(await manage({ action: 'kill', taskId: 'task-1; id' })).toBe(
            'Error: no task with id task-1; id. Use action "list".'
        )
        expect(await manage({ action: 'list' })).toBe('No background tasks.')

        const started = await bash({ command: 'echo x; sleep 30', run_in_background: true })
        const id = /as (task-[a-z0-9]+)\./.exec(started)?.[1] as string
        expect(await manage({ action: 'output', taskId: id, filter: '(' })).toContain(
            'Error: invalid filter regex'
        )
    })
})

describe('K1: the other callers of bash.exec keep their shape', () => {
    it('waits for the end and gives a number, the output and the op id', async () => {
        const adapter = new RemotePlatformAdapter('vm-plain', {
            sessionId: 'sess-plain',
            secretEnvs: { A: '1' },
        })
        const seen: any[] = []
        const spy = spyOn(runtime, 'executeCommand').mockImplementation(
            async (vmId: string, command: string, onData: any, signal: any, extra: any) => {
                seen.push({ vmId, command, extra })
                onData('out\n')
                return 3
            }
        )
        try {
            // the computer and share tools, and the adapter's own steps, call it like this
            const plain = await adapter.bash.exec('ls -la')
            expect(plain.exitCode).toBe(3)
            expect(plain.output).toBe('out\n')
            const withOp = await adapter.bash.exec('ls', undefined, { opId: 'op-7' })
            expect(withOp).toEqual({ exitCode: 3, output: 'out\n', taskId: 'op-7', opId: 'op-7' })
            const chunks: string[] = []
            await adapter.bash.exec('ls', (chunk: string) => chunks.push(chunk))
            expect(chunks).toEqual(['out\n'])
            expect(seen[0]).toEqual({
                vmId: 'vm-plain',
                command: 'ls -la',
                extra: { sessionId: 'sess-plain', envs: { A: '1' } },
            })
        } finally {
            spy.mockRestore()
        }
    })
})

describe('K4: the bash tool with no sandbox', () => {
    const realSessionUpdate = prisma.session.update
    const realSessionFindUnique = prisma.session.findUnique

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

    const context = (adapter: RemotePlatformAdapter): any => ({
        operations: adapter,
        env: new Map(),
        onStream: () => {},
    })

    it('fails the tool call with "the sandbox is not connected", never with a made-up success', async () => {
        const adapter = new RemotePlatformAdapter('vm-gone', { sessionId: 'sess-gone' })
        // the agent loop turns the throw into the error of the tool call
        await expect(
            BashTool.execute({ command: 'git push' } as any, context(adapter))
        ).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        await expect(
            BashTool.execute(
                { command: 'bun dev', run_in_background: true } as any,
                context(adapter)
            )
        ).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        // the adapter's own steps too
        await expect(adapter.bash.exec('ls')).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        await expect(adapter.fs.exists('package.json')).rejects.toThrow(SANDBOX_NOT_CONNECTED)

        expect(await ManageTaskTool.execute({ action: 'list' } as any, context(adapter))).toBe(
            `Error: ${SANDBOX_NOT_CONNECTED}`
        )
        // the hook of a turn does not fail the turn
        expect(await adapter.takeTaskNotifications({ force: true })).toEqual([])
    })
})
