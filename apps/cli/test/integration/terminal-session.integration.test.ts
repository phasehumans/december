import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { AgentHarness, FileGuard, runAgentLoop } from '@december/agent'
import { CORE_TOOLS } from '@december/tools'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { localOperations } from '../../src/local-operations'
import { addStopChecks, SILENT_END_MESSAGE } from '../../src/stop-checks'
import { setupAgentInterceptors } from '../../src/store/interceptors'
import { convertAgentMessagesToDifferentialMessages } from '../../src/utils/message-converter'

import type { LLMProvider, Message, ProviderStreamChunk } from '@december/providers'

/**
 * #693: the problems of one real terminal session, replayed with the real harness, tools
 * and shell. Only the model is scripted, so these check what December does with its calls;
 * packages/evals checks what a real model does.
 */

type Step = ProviderStreamChunk[] | (() => ProviderStreamChunk[])

const call = (id: string, name: string, input: Record<string, unknown>): ProviderStreamChunk => ({
    type: 'tool_call',
    toolCall: { id, name, input: JSON.stringify(input) },
})
const say = (text: string): ProviderStreamChunk[] => [{ type: 'text', text }]

describe('a real terminal session, replayed (#693)', () => {
    let dir: string
    let savedCwd: string

    const git = (...args: string[]) =>
        execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=t@example.com', ...args], {
            cwd: dir,
            stdio: 'pipe',
        })

    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-session-')))
        savedCwd = process.cwd()
        git('init', '-q')
        git('config', 'core.autocrlf', 'false')
        fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n')
        fs.writeFileSync(path.join(dir, 'app.ts'), 'export const port = 1\n')
        git('add', '.')
        git('commit', '-q', '-m', 'first')
        process.chdir(dir)
    })
    afterEach(() => {
        process.chdir(savedCwd)
        fs.rmSync(dir, { recursive: true, force: true })
    })

    const run = async (
        steps: Step[],
        options: {
            prompt?: string
            readOnly?: boolean
            isWaiting?: () => boolean
            ask?: () => Promise<any>
            /** the app that shows the permission question, with the real checks in front */
            app?: { requestToolPermission: (call: any) => Promise<string> }
        } = {}
    ) => {
        const requests: Message[][] = []
        const llm: LLMProvider = {
            id: 'scripted',
            async *stream(messages: Message[]) {
                requests.push(structuredClone(messages))
                const step = steps.shift() ?? say('done')
                yield* typeof step === 'function' ? step() : step
            },
        }
        const harness = new AgentHarness({
            llm,
            tools: CORE_TOOLS,
            operations: {
                ...localOperations,
                ui: {
                    ...localOperations.ui,
                    ...(options.ask ? { requestPermission: options.ask } : {}),
                },
            },
            workspaceDir: dir,
            sessionId: 'replay',
            modelOptions: { model: 'claude-sonnet-5-5' },
        })
        const agent = harness.getAgent()
        if (options.app) setupAgentInterceptors(agent, options.app)
        agent.parallelReads = true
        agent.fileGuard = new FileGuard(() => localOperations.env.cwd())
        addStopChecks(agent, options.isWaiting ?? (() => false))
        const events: any[] = []
        const { prompt: content = 'do the task', readOnly } = options
        for await (const event of runAgentLoop(agent, { content, readOnly })) events.push(event)
        const result = (id: string) =>
            agent.messages.find((m) => m.role === 'tool' && m.toolCallId === id)!
        return { agent, events, requests, result }
    }

    it('a multi-line command runs every line', async () => {
        const { result } = await run([
            [call('c1', 'bash', { command: 'echo one > out.txt\necho two >> out.txt' })],
        ])
        expect(result('c1').isError).toBeUndefined()
        expect(fs.readFileSync(path.join(dir, 'out.txt'), 'utf8')).toBe('one\ntwo\n')
    })

    it('the search command of the prompt finds code in a file that is not tracked', async () => {
        fs.writeFileSync(path.join(dir, 'new.ts'), 'export const freshName = 1\n')
        const { result } = await run([
            [call('c1', 'bash', { command: 'git grep -n --untracked freshName' })],
            [call('c2', 'bash', { command: 'git grep -n --untracked "no such text"' })],
        ])
        expect(result('c1').content).toContain('new.ts:1:')
        expect(result('c2').content).toBe('No matches found.')
        expect(result('c2').isError).toBeUndefined()
    })

    it('a file another agent moved away stays away', async () => {
        const { result, events } = await run([
            [call('c1', 'read_file', { path: 'plan.md' })],
            () => {
                // the other agent works in the same folder
                fs.renameSync(path.join(dir, 'plan.md'), path.join(dir, 'done.md'))
                return [call('c2', 'bash', { command: 'git checkout HEAD -- plan.md' })]
            },
            [call('c3', 'write_file', { path: 'plan.md', content: '# Plan\n' })],
        ])
        expect(result('c2').content).toContain('Do not bring it back')
        expect(result('c2').isError).toBe(true)
        expect(result('c3').isError).toBe(true)
        expect(fs.existsSync(path.join(dir, 'plan.md'))).toBe(false)
        // each call that did not run still has its result for the terminal
        expect(events.filter((e) => e.type === 'ToolCallResult')).toHaveLength(3)
    })

    it('the safety checks see the calls of the model (#707)', async () => {
        fs.mkdirSync(path.join(dir, 'build'))
        fs.writeFileSync(path.join(dir, '.env'), 'KEY=secret-value\n')
        const asked: string[] = []
        const { result } = await run(
            [
                [call('c1', 'read_file', { path: '~/.ssh/id_rsa' })],
                [call('c2', 'bash', { command: 'cat ~/.ssh/id_rsa' })],
                [call('c3', 'read_file', { path: '/home/other/notes.md' })],
                [call('c4', 'bash', { command: 'rm -rf ./build' })],
                [call('c5', 'read_file', { path: '.env' })],
                [call('c6', 'bash', { command: 'git reset --hard' })],
                [call('c7', 'bash', { command: '/usr/bin/env echo ran 2>/dev/null' })],
            ],
            {
                app: {
                    requestToolPermission: async ({ commandOrTarget }) => {
                        asked.push(commandOrTarget)
                        return commandOrTarget === 'git reset --hard' ? 'approve' : 'deny'
                    },
                },
            }
        )
        expect(asked).toEqual(['rm -rf ./build', 'read_file: .env', 'git reset --hard'])
        for (const id of ['c1', 'c2', 'c3']) {
            expect(result(id).content).toContain('Tool execution blocked: Access denied')
        }
        expect(result('c4').content).toContain('User denied permission')
        expect(fs.existsSync(path.join(dir, 'build'))).toBe(true)
        expect(result('c5').content).not.toContain('secret-value')
        expect(result('c6').content).toContain('HEAD is now at')
        expect(result('c7').content).toBe('ran')
    })

    it('one read call gives several files', async () => {
        const { result } = await run([[call('c1', 'read_file', { paths: ['app.ts', 'plan.md'] })]])
        expect(result('c1').content).toBe(
            '==> app.ts <==\n1\texport const port = 1\n\n==> plan.md <==\n1\t# Plan'
        )
    })

    it('reads that run together ask the user one question at a time', async () => {
        let open = 0
        let most = 0
        let asked = 0
        const ask = async () => {
            most = Math.max(most, ++open)
            await new Promise((resolve) => setTimeout(resolve, 20))
            open--
            return { block: ++asked === 2, reason: 'no' }
        }
        const { result } = await run(
            [
                ['app.ts', 'plan.md', 'app.ts'].map((path, i) =>
                    call(`c${i}`, 'read_file', { path })
                ),
            ],
            { ask }
        )
        expect([asked, most]).toEqual([3, 1])
        expect(['c0', 'c1', 'c2'].map((id) => Boolean(result(id).isError))).toEqual([
            false,
            true,
            false,
        ])
    })

    it('the model gets command output without colors, the terminal gets it as it was', async () => {
        const { result, events } = await run([
            [call('c1', 'bash', { command: String.raw`printf '\033[31mred\033[0m'` })],
        ])
        expect(result('c1').content).toBe('red')
        const event = events.find((e) => e.type === 'ToolCallResult')
        expect(event.result.result).toBe('\u001b[31mred\u001b[0m')
    })

    describe('the end of a turn', () => {
        const edit = call('e1', 'edit_file', {
            path: 'app.ts',
            oldText: 'port = 1',
            newText: 'port = 2',
        })
        const plan = (status: string) =>
            call(`p-${status}`, 'update_plan', { items: [{ text: 'change the port', status }] })

        it('asks once for a check of changed code, and to leave other failures', async () => {
            const { requests, agent } = await run([[edit], say('done'), say('no check here')])
            expect(requests).toHaveLength(3)
            const ask = requests[2]!.at(-1)!.content
            expect(ask).toContain('app.ts')
            expect(ask).toContain('Leave a failure in code you did not change')
            // it is not shown as a message of the user when the session is opened again
            const users = convertAgentMessagesToDifferentialMessages(agent.messages).filter(
                (m) => m.role === 'user'
            )
            expect(users).toHaveLength(1)
        })

        it('goes on while the plan has open items', async () => {
            const { requests } = await run([[plan('in_progress')], say('done'), [plan('done')]])
            expect(requests[2]!.at(-1)!.content).toContain('change the port')
            expect(requests).toHaveLength(4)
        })

        // #706: the model works, then ends with no text at all
        it('a turn that ends with no words gets one more answer', async () => {
            const read = [call('r1', 'read_file', { path: 'app.ts' })]
            const { requests, agent, events } = await run([read, [], say('the port is 1')])
            expect(requests).toHaveLength(3)
            expect(requests[2]!.at(-1)!.content).toBe(SILENT_END_MESSAGE)
            expect(agent.messages.at(-1)!.content).toBe('the port is 1')
            expect(events.some((e) => e.type === 'AgentError')).toBe(false)
            // the ask is not shown as a message of the user
            const users = convertAgentMessagesToDifferentialMessages(agent.messages).filter(
                (m) => m.role === 'user'
            )
            expect(users).toHaveLength(1)
        })

        it('asks for words in a read-only turn too, and only once', async () => {
            const read = [call('r1', 'read_file', { path: 'app.ts' })]
            const { requests } = await run([read, [], []], { readOnly: true })
            expect(requests).toHaveLength(3)
        })

        it('still asks for a check of the code after a silent end', async () => {
            const { requests } = await run([[edit], [], say('changed it'), say('no check here')])
            expect(requests).toHaveLength(4)
            expect(requests[2]!.at(-1)!.content).toBe(SILENT_END_MESSAGE)
            expect(requests[3]!.at(-1)!.content).toContain('ran no check after your last edit')
        })

        it('the text has no labels of the cloud', () => {
            expect(SILENT_END_MESSAGE).not.toMatch(/changed:|checked:/i)
        })

        it('ends at once in a read-only turn, and while a background task runs', async () => {
            const steps = () => [[plan('in_progress')], say('here is the plan')]
            expect((await run(steps(), { readOnly: true })).requests).toHaveLength(2)
            expect((await run(steps(), { isWaiting: () => true })).requests).toHaveLength(2)
        })
    })
})
