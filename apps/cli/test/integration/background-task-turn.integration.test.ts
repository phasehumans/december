import { PassThrough } from 'node:stream'

import { Agent, runAgentLoop } from '@december/agent'
import { BashTool } from '@december/tools'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { runHeadlessTask } from '../../src/headless-runner'
import { localOperations } from '../../src/local-operations'
import { taskManager } from '../../src/task-manager'
import {
    createTaskNotifier,
    hookTaskNotifier,
    type TaskNotifier,
} from '../../src/task-notifications'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '@december/providers'

/** a model with scripted answers that records what each call was sent */
class ScriptedProvider implements LLMProvider {
    public id = 'test-mock-provider'
    public calls: Message[][] = []
    private queue: ProviderStreamChunk[][] = []

    enqueue(chunks: ProviderStreamChunk[]) {
        this.queue.push(chunks)
    }

    async *stream(
        messages: Message[],
        _tools?: ProviderTool[],
        _systemPrompt?: string,
        _modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
        this.calls.push(messages.map((m) => ({ ...m })))
        const next = this.queue.shift() || [{ type: 'text', text: 'nothing more' }]
        for (const chunk of next) {
            if (signal?.aborted) {
                const err = new Error('Aborted')
                err.name = 'AbortError'
                throw err
            }
            yield chunk
        }
    }
}

const bashCall = (id: string, input: Record<string, unknown>): ProviderStreamChunk[] => [
    { type: 'tool_call', toolCall: { id, name: 'bash', input: JSON.stringify(input) } },
]
const say = (text: string): ProviderStreamChunk[] => [{ type: 'text', text }]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const waitUntil = async (check: () => boolean, timeoutMs = 6_000): Promise<boolean> => {
    const end = performance.now() + timeoutMs
    while (performance.now() < end) {
        if (check()) return true
        await sleep(20)
    }
    return check()
}
const textOf = (messages: Message[]) =>
    messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')

// T2 against the real agent loop and the real bash tool: no model call is paid, the
// provider is scripted
describe('a background task that ends reaches the model (integration)', () => {
    let provider: ScriptedProvider
    let agent: Agent

    beforeEach(() => {
        // the task list is one for the process: start each test with none
        for (const task of [...taskManager.getTasks()]) taskManager.removeTask(task.id)
        provider = new ScriptedProvider()
        agent = new Agent({
            llm: provider,
            tools: [BashTool],
            // a copy: the runner sets its own ui on it
            operations: { ...localOperations, ui: { ...localOperations.ui } },
            sessionId: `bg-task-${performance.now()}`,
            modelOptions: { model: 'mock-model' },
        })
    })

    afterEach(() => {
        taskManager.killAll('exit')
    })

    describe('terminal session', () => {
        let notifier: TaskNotifier
        let unhook: () => void
        let running: boolean
        let turnsStarted: string[]
        let held: boolean

        const runTurn = async (input: string) => {
            running = true
            try {
                for await (const event of runAgentLoop(agent, input)) {
                    if (event.type === 'AgentError') throw new Error(event.error)
                }
            } finally {
                running = false
            }
        }

        beforeEach(() => {
            running = false
            held = false
            turnsStarted = []
            notifier = createTaskNotifier(
                taskManager,
                {
                    canStartTurn: () => !running && !held,
                    startTurn: (input) => {
                        turnsStarted.push(input)
                        void runTurn(input)
                        return true
                    },
                    sessionKey: () => agent.sessionId,
                },
                { batchMs: 30, retryMs: 30 }
            )
            unhook = hookTaskNotifier(agent, notifier)
        })

        afterEach(() => {
            unhook()
            notifier.detach()
        })

        it('starts a turn when the agent is idle, with the note as its input', async () => {
            provider.enqueue(
                bashCall('c1', { command: 'sleep 0.3; echo BUILD_OK', run_in_background: true })
            )
            provider.enqueue(say('The build runs in the background.'))
            provider.enqueue(say('The build finished.'))

            await runTurn('build it in the background')
            // the model ended its turn and the command still runs
            expect(provider.calls).toHaveLength(2)
            expect(textOf(provider.calls[1]!)).toContain('Started in background as task-')
            expect(turnsStarted).toHaveLength(0)

            expect(await waitUntil(() => provider.calls.length === 3 && !running)).toBe(true)
            expect(turnsStarted).toHaveLength(1)
            expect(turnsStarted[0]).toStartWith('<task-notification>')
            const sent = textOf(provider.calls[2]!)
            expect(sent).toContain('exited with code 0')
            expect(sent).toContain('BUILD_OK')

            // one note, one turn: nothing starts again
            await sleep(200)
            expect(provider.calls).toHaveLength(3)
            expect(turnsStarted).toHaveLength(1)
        })

        it('gives the note to a running turn at its next model call, and starts no turn', async () => {
            provider.enqueue(
                bashCall('c1', { command: 'sleep 0.2; echo QUICK_DONE', run_in_background: true })
            )
            // the model keeps working while the background command ends
            provider.enqueue(bashCall('c2', { command: 'sleep 0.6; echo slow step' }))
            provider.enqueue(say('Both are done.'))

            await runTurn('run both')
            expect(provider.calls).toHaveLength(3)
            const third = textOf(provider.calls[2]!)
            expect(third).toContain('<task-notification>')
            expect(third).toContain('QUICK_DONE')
            expect(third).toContain('slow step')

            await sleep(200)
            expect(turnsStarted).toHaveLength(0)
            expect(provider.calls).toHaveLength(3)
            expect(notifier.pendingCount()).toBe(0)
        })

        it('keeps the turn going when the note comes during the last answer', async () => {
            provider.enqueue(bashCall('c1', { command: 'echo INSTANT', run_in_background: true }))
            provider.enqueue(say('Waiting for it.'))
            provider.enqueue(say('It printed INSTANT.'))

            // the command ends while the turn is still in its second model call or just after
            await runTurn('run it')
            await waitUntil(() => provider.calls.length === 3 && !running)
            expect(provider.calls).toHaveLength(3)
            expect(textOf(provider.calls[2]!)).toContain('INSTANT')
            // told once, by the same turn or by one new turn, never by both
            await sleep(150)
            expect(provider.calls).toHaveLength(3)
            expect(turnsStarted.length).toBeLessThanOrEqual(1)
        })

        it('starts nothing after the user stopped the agent, and the next prompt carries the note', async () => {
            provider.enqueue(
                bashCall('c1', { command: 'sleep 0.3; echo LATE', run_in_background: true })
            )
            provider.enqueue(say('Started.'))
            provider.enqueue(say('I see it finished.'))

            await runTurn('start it')
            // Esc: index.ts calls hold() from onAbort
            notifier.hold()
            // the command ends (a new process is slow on Windows), and its note waits
            expect(await waitUntil(() => notifier.pendingCount() === 1)).toBe(true)
            await sleep(150)
            expect(turnsStarted).toHaveLength(0)
            expect(provider.calls).toHaveLength(2)
            expect(notifier.pendingCount()).toBe(1)

            // the user sends something: index.ts calls release() when that turn starts
            notifier.release()
            await runTurn('what happened?')
            expect(provider.calls).toHaveLength(3)
            const sent = textOf(provider.calls[2]!)
            expect(sent).toContain('what happened?')
            expect(sent).toContain('LATE')
            await sleep(150)
            expect(turnsStarted).toHaveLength(0)
        })

        it('stays silent for a task the agent stopped', async () => {
            provider.enqueue(bashCall('c1', { command: 'sleep 30', run_in_background: true }))
            provider.enqueue(say('Started the server.'))

            await runTurn('start the server')
            const task = taskManager.getTasks().find((t) => t.status === 'running')!
            expect(task).toBeDefined()
            taskManager.killTask(task.id, 'agent')

            await sleep(250)
            expect(turnsStarted).toHaveLength(0)
            expect(provider.calls).toHaveLength(2)
        })
    })

    describe('december --print', () => {
        const print = async (prompt: string, backgroundWaitMs: number) => {
            const stdout = new PassThrough()
            let out = ''
            stdout.on('data', (chunk) => {
                out += chunk.toString()
            })
            const startedAt = performance.now()
            const result = await runHeadlessTask(prompt, {
                agent,
                stdin: new PassThrough() as any,
                stdout: stdout as any,
                stderr: new PassThrough() as any,
                print: true,
                backgroundWaitMs,
            })
            return { result, out, elapsed: performance.now() - startedAt }
        }

        it('does not exit while a command whose wait ran out still runs', async () => {
            // the smallest wait of the tool is 1 second; the command needs 1.6
            provider.enqueue(bashCall('c1', { command: 'sleep 1.6; echo BUILD_DONE', timeout: 1 }))
            provider.enqueue(say('The build is still running. '))
            provider.enqueue(say('The build finished.'))

            const { result, out, elapsed } = await print('build it', 10_000)
            expect(result.success).toBe(true)
            expect(provider.calls).toHaveLength(3)
            // the model was told the command moved to the background, then got its result
            expect(textOf(provider.calls[1]!)).toContain('[Auto-Backgrounded]')
            const third = textOf(provider.calls[2]!)
            expect(third).toContain('<task-notification>')
            expect(third).toContain('BUILD_DONE')
            expect(out).toBe('The build is still running. The build finished.')
            expect(elapsed).toBeGreaterThanOrEqual(1_500)
            expect(elapsed).toBeLessThan(6_000)
        }, 15_000)

        it('exits at once with a server the model started in the background', async () => {
            provider.enqueue(bashCall('c1', { command: 'sleep 30', run_in_background: true }))
            provider.enqueue(say('The server is up.'))

            const { result, out, elapsed } = await print('start the server', 10_000)
            expect(result.success).toBe(true)
            expect(out).toBe('The server is up.')
            expect(provider.calls).toHaveLength(2)
            expect(elapsed).toBeLessThan(3_000)
        }, 15_000)
    })
})
