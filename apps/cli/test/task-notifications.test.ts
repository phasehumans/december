import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { TaskManager } from '../src/task-manager'
import {
    attachTaskNotifications,
    createTaskNotifier,
    formatTaskNotification,
    hookTaskNotifier,
    isAwaitedTask,
    shouldNotify,
    taskNotificationSummaries,
    type TaskNotifier,
} from '../src/task-notifications'

import type { ChildProcess } from 'node:child_process'

describe('task notifications', () => {
    let manager: TaskManager
    let steered: string[]
    let notices: Array<{ text: string; tone: string }>
    let detach: () => void
    let killSpy: any

    beforeEach(() => {
        manager = new TaskManager()
        steered = []
        notices = []
        detach = attachTaskNotifications(manager, {
            steer: (text) => steered.push(text),
            notice: (text, tone) => notices.push({ text, tone }),
        })
        killSpy = spyOn(process, 'kill').mockImplementation(() => true as any)
    })

    afterEach(() => {
        detach()
        killSpy.mockRestore()
    })

    test('tells the agent and the user when a background shell exits', () => {
        const task = manager.addTask('bun test', { pid: 1 } as ChildProcess)
        manager.appendOutput(task.id, '3 pass\n1 fail\n')
        manager.markCompleted(task.id, 1)

        expect(steered).toHaveLength(1)
        expect(steered[0]).toContain('<task-notification>')
        expect(steered[0]).toContain(`Background shell ${task.id} (bun test) exited with code 1`)
        expect(steered[0]).toContain('1 fail')
        expect(notices).toEqual([
            { text: `Task ${task.id} failed: bun test · exit 1 · /tasks`, tone: 'error' },
        ])
        expect(task.notified).toBe(true)
    })

    test('reports a timeout kill but not a user or agent kill', () => {
        const a = manager.addTask('sleep 100', { kill: () => true } as unknown as ChildProcess)
        const b = manager.addTask('sleep 200', { kill: () => true } as unknown as ChildProcess)
        const c = manager.addTask('sleep 300', { kill: () => true } as unknown as ChildProcess)
        manager.killTask(a.id, 'user')
        manager.killTask(b.id, 'agent')
        manager.killTask(c.id, 'timeout')

        expect(steered).toHaveLength(1)
        expect(steered[0]).toContain('was stopped by its timeout')
    })

    test('skips subagents the parent agent is waiting on', () => {
        const waited = manager.addSubagentTask({ role: 'review', task: 'diff', background: false })
        const bg = manager.addSubagentTask({ role: 'explore', task: 'find auth', depth: 1 })
        manager.markCompleted(waited.id, 0)
        manager.markCompleted(bg.id, 0)

        expect(steered).toHaveLength(1)
        expect(steered[0]).toContain(`Background subagent ${bg.id} (explore: find auth) completed`)
        expect(steered[0]).toContain('manage_subagent')
        expect(notices[0]?.tone).toBe('success')
    })

    test('notifies only once and stops after detach', () => {
        const task = manager.addTask('ls', {} as ChildProcess)
        manager.markCompleted(task.id, 0)
        expect(shouldNotify(task)).toBe(false)

        detach()
        const other = manager.addTask('pwd', {} as ChildProcess)
        manager.markCompleted(other.id, 0)
        expect(steered).toHaveLength(1)
    })

    test('keeps the note short for long output', () => {
        const task = manager.addTask('build', {} as ChildProcess)
        manager.appendOutput(
            task.id,
            Array.from({ length: 50 }, (_, i) => `line ${i} ${'z'.repeat(500)}`).join('\n')
        )
        manager.markCompleted(task.id, 0)
        const { modelText } = formatTaskNotification(task)
        expect(modelText).not.toContain('line 39 ')
        expect(modelText).toContain('line 49 ')
        expect(modelText.length).toBeLessThan(2_600)
    })
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const child = (pid?: number) => ({ pid, kill: () => true }) as unknown as ChildProcess

// T2: a background task that ends starts a turn when the agent is idle
describe('task notifier: a finished task starts a turn', () => {
    const BATCH = 20
    const RETRY = 15

    let manager: TaskManager
    let notifier: TaskNotifier
    let started: string[]
    let notices: Array<{ text: string; tone: string }>
    let idle: boolean
    let session: string
    let accept: boolean
    let killSpy: any

    const create = (options: { maxTurnsInARow?: number } = {}) =>
        createTaskNotifier(
            manager,
            {
                notice: (text, tone) => notices.push({ text, tone }),
                canStartTurn: () => idle,
                startTurn: (input) => {
                    if (!accept) return false
                    started.push(input)
                    return true
                },
                sessionKey: () => session,
            },
            { batchMs: BATCH, retryMs: RETRY, ...options }
        )

    beforeEach(() => {
        manager = new TaskManager()
        started = []
        notices = []
        idle = true
        accept = true
        session = 'session-a'
        notifier = create()
        killSpy = spyOn(process, 'kill').mockImplementation(() => true as any)
    })

    afterEach(() => {
        notifier.detach()
        killSpy.mockRestore()
    })

    test('an idle agent gets a turn with the note as its input', async () => {
        const task = manager.addTask('bun test', child())
        manager.appendOutput(task.id, '12 pass\n0 fail\n')
        manager.markCompleted(task.id, 0)

        // the notice shows at once; the turn waits for the batch moment
        expect(notices).toEqual([
            { text: `Task ${task.id} finished: bun test · exit 0`, tone: 'success' },
        ])
        expect(started).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(1)

        await sleep(BATCH * 3)
        expect(started).toHaveLength(1)
        expect(started[0]).toStartWith('<task-notification>')
        expect(started[0]).toContain(`Background shell ${task.id} (bun test) exited with code 0`)
        expect(started[0]).toContain('12 pass')
        expect(notifier.pendingCount()).toBe(0)
    })

    test('tasks that end close together make one turn', async () => {
        const a = manager.addTask('bun test', child())
        const b = manager.addTask('bun run lint', child())
        const c = manager.addSubagentTask({ role: 'explore', task: 'find auth' })
        manager.markCompleted(a.id, 0)
        await sleep(BATCH / 4)
        manager.markCompleted(b.id, 1)
        manager.markCompleted(c.id, 0)

        await sleep(BATCH * 3)
        expect(started).toHaveLength(1)
        expect(started[0]).toContain(`Background shell ${a.id} (bun test)`)
        expect(started[0]).toContain(`Background shell ${b.id} (bun run lint)`)
        expect(started[0]).toContain(`Background subagent ${c.id} (explore: find auth)`)
        expect(taskNotificationSummaries(started[0])).toHaveLength(3)
        expect(notices).toHaveLength(3)
    })

    test('a turn started this way is not started again by the same note', async () => {
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)
        await sleep(BATCH * 3)
        expect(started).toHaveLength(1)

        // the turn runs and ends, the agent is idle again, the task "ends" once more
        manager.markCompleted(task.id, 0)
        manager.killTask(task.id, 'timeout')
        await sleep(BATCH * 3 + RETRY * 3)
        expect(started).toHaveLength(1)
        expect(notices).toHaveLength(1)
        expect(notifier.pendingCount()).toBe(0)
    })

    test('a task that the user or the agent stopped stays silent', async () => {
        const a = manager.addTask('sleep 100', child())
        const b = manager.addTask('sleep 200', child())
        manager.killTask(a.id, 'user')
        manager.killTask(b.id, 'agent')

        await sleep(BATCH * 3)
        expect(started).toHaveLength(0)
        expect(notices).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(0)
    })

    test('a task stopped by its timeout starts a turn', async () => {
        const task = manager.addTask('sleep 300', child())
        manager.killTask(task.id, 'timeout')
        await sleep(BATCH * 3)
        expect(started).toHaveLength(1)
        expect(started[0]).toContain('was stopped by its timeout')
    })

    test('nothing starts while a prompt or a menu is open, and it starts when that closes', async () => {
        idle = false
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)

        await sleep(BATCH * 3 + RETRY * 3)
        expect(started).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(1)
        // the user still sees that it ended
        expect(notices).toHaveLength(1)

        idle = true
        await sleep(RETRY * 4)
        expect(started).toHaveLength(1)
        expect(notifier.pendingCount()).toBe(0)
    })

    test('nothing starts after Esc until the user sends something', async () => {
        notifier.hold()
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)

        await sleep(BATCH * 3 + RETRY * 4)
        expect(started).toHaveLength(0)
        expect(notifier.isHeld()).toBe(true)
        expect(notifier.pendingCount()).toBe(1)

        // the user sends a prompt: its turn takes the note with it, no second turn starts
        const agent: any = {}
        hookTaskNotifier(agent, notifier)
        notifier.release()
        idle = false
        const steering = await agent.hooks.getSteeringMessages()
        expect(steering).toHaveLength(1)
        expect(steering[0].role).toBe('user')
        expect(steering[0].content).toContain(`Background shell ${task.id}`)
        idle = true
        await sleep(RETRY * 4)
        expect(started).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(0)
    })

    test('a release with no turn after it lets the waiting note start one', async () => {
        notifier.hold()
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)
        await sleep(BATCH * 3)
        expect(started).toHaveLength(0)

        notifier.release()
        await sleep(RETRY * 4)
        expect(started).toHaveLength(1)
    })

    test('a start that is refused keeps the note and tries again', async () => {
        accept = false
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)
        await sleep(BATCH * 3)
        expect(started).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(1)

        accept = true
        await sleep(RETRY * 4)
        expect(started).toHaveLength(1)
        expect(started[0]).toContain(`Background shell ${task.id}`)
    })

    test('a command the user ran with ! is told to the model but starts no turn', async () => {
        const task = manager.addTask('npm run build', child(), { startedBy: 'user' })
        manager.markCompleted(task.id, 0)

        await sleep(BATCH * 3 + RETRY * 3)
        expect(started).toHaveLength(0)
        expect(notices).toHaveLength(1)
        expect(notifier.pendingCount()).toBe(1)
        expect(notifier.wantsTurn()).toBe(false)

        // it goes with the next task of the agent that ends
        const own = manager.addTask('bun test', child())
        manager.markCompleted(own.id, 0)
        await sleep(BATCH * 3)
        expect(started).toHaveLength(1)
        expect(started[0]).toContain('npm run build')
        expect(started[0]).toContain('bun test')
    })

    test('a task of another session starts no turn in this one', async () => {
        const task = manager.addTask('bun test', child())
        session = 'session-b'
        manager.markCompleted(task.id, 0)

        await sleep(BATCH * 3 + RETRY * 3)
        expect(started).toHaveLength(0)
        expect(notifier.pendingCount()).toBe(1)
    })

    test('tasks cannot start turns without end', async () => {
        notifier.detach()
        notifier = create({ maxTurnsInARow: 2 })
        for (let i = 0; i < 3; i++) {
            const task = manager.addTask(`run ${i}`, child())
            manager.markCompleted(task.id, 0)
            await sleep(BATCH * 3)
        }
        expect(started).toHaveLength(2)
        expect(notifier.isHeld()).toBe(true)
        expect(notices.filter((n) => n.text.includes('2 turns in a row'))).toHaveLength(1)

        // still one notice after more tries, and a message of the user opens it again
        await sleep(RETRY * 4)
        expect(notices.filter((n) => n.text.includes('2 turns in a row'))).toHaveLength(1)
        notifier.release()
        await sleep(RETRY * 4)
        expect(started).toHaveLength(3)
    })

    test('nothing starts after detach', async () => {
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)
        notifier.detach()
        await sleep(BATCH * 3)
        expect(started).toHaveLength(0)

        const other = manager.addTask('pwd', child())
        manager.markCompleted(other.id, 0)
        expect(notices).toHaveLength(1)
    })
})

describe('task notifier: a running turn takes the notes', () => {
    let manager: TaskManager
    let notifier: TaskNotifier
    let started: string[]
    let killSpy: any

    beforeEach(() => {
        manager = new TaskManager()
        started = []
        notifier = createTaskNotifier(
            manager,
            {
                // a turn runs
                canStartTurn: () => false,
                startTurn: (input) => {
                    started.push(input)
                    return true
                },
            },
            { batchMs: 10, retryMs: 10 }
        )
        killSpy = spyOn(process, 'kill').mockImplementation(() => true as any)
    })

    afterEach(() => {
        notifier.detach()
        killSpy.mockRestore()
    })

    test('the next model call gets the notes, after the steering messages of other hooks', async () => {
        const agent: any = {
            hooks: { getSteeringMessages: async () => [{ role: 'user', content: 'earlier' }] },
        }
        hookTaskNotifier(agent, notifier)
        const a = manager.addTask('bun test', child())
        const b = manager.addTask('bun run lint', child())
        manager.markCompleted(a.id, 0)
        manager.markCompleted(b.id, 2)

        const messages = await agent.hooks.getSteeringMessages()
        expect(messages).toHaveLength(2)
        expect(messages[0]).toEqual({ role: 'user', content: 'earlier' })
        expect(messages[1].role).toBe('user')
        expect(taskNotificationSummaries(messages[1].content)).toHaveLength(2)

        // taken once: the next call has only what the other hook gives, and no turn starts
        expect(await agent.hooks.getSteeringMessages()).toEqual([
            { role: 'user', content: 'earlier' },
        ])
        await sleep(50)
        expect(started).toHaveLength(0)
    })

    test('a note that came during the last answer keeps the turn going', async () => {
        const agent: any = {}
        hookTaskNotifier(agent, notifier)
        expect(await agent.hooks.beforeStop()).toBeUndefined()

        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 1)
        const res = await agent.hooks.beforeStop()
        expect(res.continue).toBe(true)
        expect(res.message).toContain(`Background shell ${task.id} (bun test) exited with code 1`)
        // once
        expect(await agent.hooks.beforeStop()).toBeUndefined()
    })

    test('another stop check goes first and the notes wait for the next model call', async () => {
        const other = { continue: true, message: 'run the tests first' }
        const agent: any = { hooks: { beforeStop: async () => other } }
        hookTaskNotifier(agent, notifier)
        const task = manager.addTask('bun test', child())
        manager.markCompleted(task.id, 0)

        expect(await agent.hooks.beforeStop()).toBe(other)
        expect(notifier.pendingCount()).toBe(1)
        expect(await agent.hooks.getSteeringMessages()).toHaveLength(1)
    })

    test("a note of the user's own command does not keep the turn going", async () => {
        const agent: any = {}
        hookTaskNotifier(agent, notifier)
        const task = manager.addTask('npm run build', child(), { startedBy: 'user' })
        manager.markCompleted(task.id, 0)

        expect(await agent.hooks.beforeStop()).toBeUndefined()
        expect(notifier.pendingCount()).toBe(1)
        // the next turn still tells the model
        expect(await agent.hooks.getSteeringMessages()).toHaveLength(1)
    })

    test('unhook puts the old hooks back', () => {
        const hooks = { beforeStop: async () => undefined }
        const agent: any = { hooks }
        const unhook = hookTaskNotifier(agent, notifier)
        expect(agent.hooks).not.toBe(hooks)
        unhook()
        expect(agent.hooks).toBe(hooks)
    })
})

// `december --print`: the process ends with the turn and stops every task then
describe('task notifier: a headless run waits for the tasks the model waits on', () => {
    let manager: TaskManager
    let notifier: TaskNotifier
    let agent: any
    let killSpy: any

    const hook = (waitForTasksMs: number) => hookTaskNotifier(agent, notifier, { waitForTasksMs })

    beforeEach(() => {
        manager = new TaskManager()
        notifier = createTaskNotifier(manager, {})
        agent = {}
        killSpy = spyOn(process, 'kill').mockImplementation(() => true as any)
    })

    afterEach(() => {
        notifier.detach()
        killSpy.mockRestore()
    })

    test('isAwaitedTask: a command whose wait ran out, or a background subagent', () => {
        const waited = manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        const server = manager.addTask('bun dev', child(), { backgroundedBy: 'request' })
        const ready = manager.addTask('vite', child(), { backgroundedBy: 'server' })
        const moved = manager.addTask('make', child(), { backgroundedBy: 'user' })
        const sub = manager.addSubagentTask({ role: 'explore', task: 'find auth' })
        const inline = manager.addSubagentTask({ role: 'review', task: 'diff', background: false })

        expect(isAwaitedTask(waited)).toBe(true)
        expect(isAwaitedTask(sub)).toBe(true)
        expect(isAwaitedTask(server)).toBe(false)
        expect(isAwaitedTask(ready)).toBe(false)
        expect(isAwaitedTask(moved)).toBe(false)
        expect(isAwaitedTask(inline)).toBe(false)

        manager.markCompleted(waited.id, 0)
        expect(isAwaitedTask(waited)).toBe(false)
    })

    test('the turn does not end while a command whose wait ran out still runs', async () => {
        hook(5_000)
        const task = manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        let result: any = 'pending'
        const stop = agent.hooks.beforeStop().then((res: any) => {
            result = res
        })
        await sleep(40)
        expect(result).toBe('pending')

        manager.appendOutput(task.id, '3 pass\n')
        manager.markCompleted(task.id, 0)
        await stop
        expect(result.continue).toBe(true)
        expect(result.message).toContain(
            `Background shell ${task.id} (bun test) exited with code 0`
        )
        expect(result.message).toContain('3 pass')

        // the model answered: nothing is left, the run ends
        expect(await agent.hooks.beforeStop()).toBeUndefined()
    })

    test('a server the model started does not hold the run', async () => {
        hook(5_000)
        manager.addTask('bun dev', child(), { backgroundedBy: 'request' })
        manager.addTask('vite', child(), { backgroundedBy: 'server' })
        const start = performance.now()
        expect(await agent.hooks.beforeStop()).toBeUndefined()
        expect(performance.now() - start).toBeLessThan(200)
    })

    test('it waits for a background subagent', async () => {
        hook(5_000)
        const sub = manager.addSubagentTask({ role: 'explore', task: 'find auth' })
        const stop = agent.hooks.beforeStop()
        await sleep(20)
        manager.markCompleted(sub.id, 0)
        const res = await stop
        expect(res.message).toContain(
            `Background subagent ${sub.id} (explore: find auth) completed`
        )
    })

    test('the wait has a bound, and the model is told what still runs, once', async () => {
        hook(60)
        const task = manager.addTask('cargo build', child(), { backgroundedBy: 'wait' })
        const start = performance.now()
        const res = await agent.hooks.beforeStop()
        expect(performance.now() - start).toBeGreaterThanOrEqual(50)
        expect(res.continue).toBe(true)
        expect(res.message).toStartWith('<task-notification>')
        expect(res.message).toContain(`Background shell ${task.id} (cargo build) is still running`)
        expect(res.message).toContain('This run ends with your answer')
        expect(task.status).toBe('running')

        // the second stop does not wait for the same task again
        const again = performance.now()
        expect(await agent.hooks.beforeStop()).toBeUndefined()
        expect(performance.now() - again).toBeLessThan(40)
    })

    test('a stopped run does not wait', async () => {
        hook(5_000)
        agent.activeAbortController = new AbortController()
        manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        const stop = agent.hooks.beforeStop()
        await sleep(20)
        agent.activeAbortController.abort()
        const start = performance.now()
        expect(await stop).toBeUndefined()
        expect(performance.now() - start).toBeLessThan(200)

        // already stopped before the turn ends
        expect(await agent.hooks.beforeStop()).toBeUndefined()
    })

    test('a task the agent stops while the run waits ends the wait with no note', async () => {
        hook(5_000)
        const task = manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        const stop = agent.hooks.beforeStop()
        await sleep(20)
        manager.killTask(task.id, 'agent')
        expect(await stop).toBeUndefined()
    })

    test('with two awaited tasks the model hears about each when it ends', async () => {
        hook(5_000)
        const a = manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        const b = manager.addTask('bun run build', child(), { backgroundedBy: 'wait' })

        const first = agent.hooks.beforeStop()
        await sleep(10)
        manager.markCompleted(a.id, 0)
        expect((await first).message).toContain(`Background shell ${a.id}`)

        const second = agent.hooks.beforeStop()
        await sleep(10)
        manager.markCompleted(b.id, 1)
        expect((await second).message).toContain(`Background shell ${b.id}`)
        expect(await agent.hooks.beforeStop()).toBeUndefined()
    })

    test('no wait when the bound is 0', async () => {
        hook(0)
        manager.addTask('bun test', child(), { backgroundedBy: 'wait' })
        const start = performance.now()
        expect(await agent.hooks.beforeStop()).toBeUndefined()
        expect(performance.now() - start).toBeLessThan(100)
    })
})

describe('taskNotificationSummaries', () => {
    test('gives the first line of each note, and nothing for other text', () => {
        const manager = new TaskManager()
        const a = manager.addTask('bun test', {} as ChildProcess)
        const b = manager.addTask('bun run lint', {} as ChildProcess)
        manager.appendOutput(a.id, 'line one\nline two\n')
        manager.markCompleted(a.id, 0)
        manager.markCompleted(b.id, 1)
        const text = [
            formatTaskNotification(a).modelText,
            formatTaskNotification(b).modelText,
        ].join('\n\n')
        const summaries = taskNotificationSummaries(text)
        expect(summaries).toHaveLength(2)
        expect(summaries[0]).toStartWith(`Background shell ${a.id} (bun test) exited with code 0`)
        expect(summaries[1]).toStartWith(
            `Background shell ${b.id} (bun run lint) exited with code 1`
        )

        expect(taskNotificationSummaries('fix the login page')).toEqual([])
        expect(taskNotificationSummaries(undefined)).toEqual([])
        expect(taskNotificationSummaries('see <task-notification> in the docs')).toEqual([])
    })
})
