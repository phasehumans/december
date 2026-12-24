import { expect, test, describe, beforeEach, spyOn, afterEach } from 'bun:test'

import { taskManager } from '../src/task-manager'

import type { ChildProcess } from 'node:child_process'

// Windows: no process groups
const isWindows = process.platform === 'win32'

describe('taskManager', () => {
    let mockProcessKill: any

    beforeEach(() => {
        // clear tasks before each test
        const tasks = taskManager.getTasks()
        for (const task of tasks) {
            taskManager.removeTask(task.id)
        }

        mockProcessKill = spyOn(process, 'kill').mockImplementation(() => true as any)
    })

    afterEach(() => {
        mockProcessKill.mockRestore()
    })

    test('adds a task', () => {
        const mockCp = { pid: 1234 } as ChildProcess
        const task = taskManager.addTask('npm start', mockCp)

        expect(task.command).toBe('npm start')
        expect(task.status).toBe('running')
        expect(task.pid).toBe(1234)
        expect(task.output).toBe('')
        expect(task.childProcess).toBe(mockCp)
        expect(task.id).toMatch(/^task-\d+$/)
    })

    test('gets task by id', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('npm test', mockCp)

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved).toBeDefined()
        expect(retrieved?.id).toBe(task.id)
    })

    test('appends output', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('echo hello', mockCp)

        taskManager.appendOutput(task.id, 'hello')
        taskManager.appendOutput(task.id, ' world')

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved?.output).toBe('hello world')
    })

    test('marks completed with success', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('ls', mockCp)

        taskManager.markCompleted(task.id, 0)

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved?.status).toBe('completed')
    })

    test('marks completed with failure', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('ls /nonexistent', mockCp)

        taskManager.markCompleted(task.id, 1)

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved?.status).toBe('failed')
    })

    test('removes task', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('ls', mockCp)

        taskManager.removeTask(task.id)
        const retrieved = taskManager.getTask(task.id)
        expect(retrieved).toBeUndefined()
    })

    test.skipIf(isWindows)('kills task using process.kill with negative pid', () => {
        let killed = false
        const mockCp = {
            pid: 5555,
            kill: () => {
                killed = true
                return true
            },
        } as unknown as ChildProcess

        const task = taskManager.addTask('tail -f log', mockCp)

        const result = taskManager.killTask(task.id)
        expect(result).toBe(true)

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved?.status).toBe('killed')

        expect(mockProcessKill).toHaveBeenCalledWith(-5555, 'SIGKILL')
    })

    test('kills task using childProcess.kill if pid is missing', () => {
        let killed = false
        const mockCp = {
            kill: (signal?: string) => {
                expect(signal).toBe('SIGKILL')
                killed = true
                return true
            },
        } as unknown as ChildProcess

        const task = taskManager.addTask('tail -f log', mockCp)

        taskManager.killTask(task.id)
        expect(killed).toBe(true)
    })

    test('does not kill already completed task', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('echo done', mockCp)

        taskManager.markCompleted(task.id, 0)

        const result = taskManager.killTask(task.id)
        expect(result).toBe(false)
        expect(taskManager.getTask(task.id)?.status).toBe('completed')
    })

    test('records exitCode and completedAt on completion', () => {
        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('echo test', mockCp)

        taskManager.markCompleted(task.id, 42)

        const retrieved = taskManager.getTask(task.id)
        expect(retrieved?.exitCode).toBe(42)
        expect(retrieved?.completedAt).toBeInstanceOf(Date)
    })

    test('clears completed and failed tasks with clearCompleted', () => {
        const mockCp = { pid: 9999 } as ChildProcess
        const t1 = taskManager.addTask('running cmd', mockCp)
        const t2 = taskManager.addTask('completed cmd', mockCp)
        const t3 = taskManager.addTask('failed cmd', mockCp)

        taskManager.markCompleted(t2.id, 0)
        taskManager.markCompleted(t3.id, 1)

        expect(taskManager.getTasks().length).toBe(3)
        taskManager.clearCompleted()

        const remaining = taskManager.getTasks()
        expect(remaining.length).toBe(1)
        expect(remaining[0].id).toBe(t1.id)
        expect(remaining[0].status).toBe('running')
    })

    test('kills all running tasks with killAll', () => {
        const mockCp = {
            pid: 1111,
            kill: () => true,
        } as unknown as ChildProcess

        const t1 = taskManager.addTask('cmd 1', mockCp)
        const t2 = taskManager.addTask('cmd 2', mockCp)
        const t3 = taskManager.addTask('cmd 3', mockCp)
        taskManager.markCompleted(t3.id, 0)

        const killedCount = taskManager.killAll()
        expect(killedCount).toBe(2)
        expect(taskManager.getTask(t1.id)?.status).toBe('killed')
        expect(taskManager.getTask(t2.id)?.status).toBe('killed')
        expect(taskManager.getTask(t3.id)?.status).toBe('completed')
    })

    test('emits events on task lifecycle', () => {
        let changeCount = 0
        const changeListener = () => {
            changeCount++
        }
        taskManager.on('change', changeListener)

        const mockCp = {} as ChildProcess
        const task = taskManager.addTask('test event', mockCp)
        taskManager.appendOutput(task.id, 'output chunk')
        taskManager.markCompleted(task.id, 0)

        expect(changeCount).toBe(3)
        taskManager.off('change', changeListener)
    })

    test('adds subagent task and aborts via killTask', () => {
        let aborted = false
        let onKillCalled = false
        const abortController = new AbortController()
        abortController.signal.addEventListener('abort', () => {
            aborted = true
        })

        const task = taskManager.addSubagentTask({
            role: 'researcher',
            task: 'Analyze module architecture',
            abortController,
            onKill: () => {
                onKillCalled = true
            },
        })

        expect(task.command).toBe('Analyze module architecture')
        expect(task.status).toBe('running')
        expect(task.type).toBe('subagent')
        expect(task.role).toBe('researcher')

        const killed = taskManager.killTask(task.id)
        expect(killed).toBe(true)
        expect(aborted).toBe(true)
        expect(onKillCalled).toBe(true)
        expect(taskManager.getTask(task.id)?.status).toBe('killed')
    })

    test('readNewOutput returns only output since the last read', () => {
        const task = taskManager.addTask('tail -f log', {} as ChildProcess)
        taskManager.appendOutput(task.id, 'a\nb\n')
        expect(taskManager.readNewOutput(task.id)?.output).toBe('a\nb\n')
        expect(taskManager.readNewOutput(task.id)?.output).toBe('')
        taskManager.appendOutput(task.id, 'c\n')
        expect(taskManager.readNewOutput(task.id)).toEqual({ output: 'c\n', missedChars: 0 })
        expect(taskManager.readNewOutput('missing')).toBeUndefined()
    })

    test('readNewOutput filters lines but still marks everything as read', () => {
        const task = taskManager.addTask('server', {} as ChildProcess)
        taskManager.appendOutput(task.id, 'info: ok\nerror: bad\ninfo: ok\n')
        expect(taskManager.readNewOutput(task.id, /error/)?.output).toBe('error: bad')
        expect(taskManager.readNewOutput(task.id)?.output).toBe('')
    })

    test('readNewOutput keeps its place when old output is dropped', () => {
        const task = taskManager.addTask('noisy', {} as ChildProcess)
        taskManager.appendOutput(task.id, 'x'.repeat(1_000_000))
        taskManager.readNewOutput(task.id)
        taskManager.appendOutput(task.id, 'y'.repeat(1_100_000))
        expect(task.droppedChars).toBeGreaterThan(0)
        const result = taskManager.readNewOutput(task.id)
        expect(result?.missedChars).toBe(0)
        expect(result?.output).toBe('y'.repeat(1_100_000))
    })

    test('records why a task was killed', () => {
        const task = taskManager.addTask('sleep 100', {
            kill: () => true,
        } as unknown as ChildProcess)
        taskManager.killTask(task.id, 'timeout')
        expect(task.status).toBe('killed')
        expect(task.killReason).toBe('timeout')
    })

    test('backgroundForeground runs and clears registered promotions', () => {
        let promoted = 0
        const unregister = taskManager.registerForeground(() => {
            promoted++
        })
        const unregistered = taskManager.registerForeground(() => {
            promoted += 10
        })
        unregistered()
        expect(taskManager.hasForeground()).toBe(true)
        expect(taskManager.backgroundForeground()).toBe(1)
        expect(promoted).toBe(1)
        expect(taskManager.backgroundForeground()).toBe(0)
        unregister()
    })

    test('subagent tasks keep depth and background flags', () => {
        const task = taskManager.addSubagentTask({
            role: 'explore',
            task: 'find auth',
            depth: 2,
            background: false,
        })
        expect(task.depth).toBe(2)
        expect(task.background).toBe(false)
        expect(task.type).toBe('subagent')
    })

    test('setTurns records subagent progress and emits change', () => {
        const task = taskManager.addSubagentTask({ role: 'explore', task: 'find auth' })
        let changes = 0
        const onChange = () => {
            changes++
        }
        taskManager.on('change', onChange)
        taskManager.setTurns(task.id, 3)
        taskManager.setTurns(task.id, 3)
        taskManager.off('change', onChange)
        expect(task.turns).toBe(3)
        expect(changes).toBe(1)
    })
})
