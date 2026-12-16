import { describe, expect, it } from 'bun:test'

import { Agent, TOOL_NOT_RUN_TEXT, withMissingToolResults } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { MockLLM } from '../mock-provider'

import type { Message, ProviderStreamChunk } from '@december/providers'

const call = (
    id: string,
    name: string,
    input: Record<string, unknown> = {}
): ProviderStreamChunk => ({
    type: 'tool_call',
    toolCall: { id, name, input: JSON.stringify(input) },
})

const drain = async (agent: Agent, prompt: string) => {
    for await (const _ of runAgentLoop(agent, prompt)) {
        // Intentionally consume generator events
    }
}

/** a file body of the size the old code cut to 40 lines: about 24 KB, 615 lines */
const bigFile = (name: string) =>
    Array.from(
        { length: 615 },
        (_, i) => `${name} line ${i + 1}: const value${i} = compute(${i})`
    ).join('\n')

describe('What the model sees (C1, C2, C6)', () => {
    it('a large tool result reaches the model whole, also on the same step', async () => {
        const llm = new MockLLM()
        const body = bigFile('agent.ts')
        const readTool = {
            name: 'read_file',
            description: 'read',
            inputSchema: {},
            execute: async () => body,
        }
        llm.pushResponse([call('r1', 'read_file', { path: 'agent.ts' })])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [readTool], operations: {} as any })
        await drain(agent, 'read the file')

        const second = llm.calls[1]!.messages
        const result = second.find((m) => m.role === 'tool')!
        expect(result.content).toBe(body)
        expect(result.content.split('\n')).toHaveLength(615)
        expect(result.content).not.toContain('truncated')
    })

    it('results from many steps back are still there, unchanged', async () => {
        const llm = new MockLLM()
        const bodies = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'].map(bigFile)
        let reads = 0
        const readTool = {
            name: 'read_file',
            description: 'read',
            inputSchema: {},
            execute: async () => bodies[reads++]!,
        }
        for (let i = 0; i < 6; i++)
            llm.pushResponse([call(`r${i}`, 'read_file', { path: `${i}.ts` })])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [readTool], operations: {} as any })
        await drain(agent, 'read six files')

        // the last request holds all six results in full: none became a one-line tombstone
        const last = llm.calls[6]!.messages.filter((m) => m.role === 'tool')
        expect(last).toHaveLength(6)
        last.forEach((message, i) => expect(message.content).toBe(bodies[i]!))
        expect(JSON.stringify(last)).not.toContain('Evaporated')
    })

    it('C5: each request starts with exactly the messages of the request before it', async () => {
        const llm = new MockLLM()
        const readTool = {
            name: 'read_file',
            description: 'read',
            inputSchema: {},
            execute: async (args: any) => bigFile(String(args.path)),
        }
        for (let i = 0; i < 5; i++)
            llm.pushResponse([call(`r${i}`, 'read_file', { path: `f${i}.ts` })])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [readTool], operations: {} as any })
        await drain(agent, 'read five files')

        // the provider caches a prefix: a rewritten old message would end the match there
        const stable = (messages: Message[]) =>
            messages.map((m) =>
                JSON.stringify({ role: m.role, content: m.content, toolCallId: m.toolCallId })
            )
        for (let i = 1; i < llm.calls.length; i++) {
            const before = stable(llm.calls[i - 1]!.messages)
            const now = stable(llm.calls[i]!.messages)
            expect(now.length).toBeGreaterThan(before.length)
            expect(now.slice(0, before.length)).toEqual(before)
        }
    })

    it('C6: a result with an error word in it is treated like any other result', async () => {
        const llm = new MockLLM()
        const withErrorWord = `${bigFile('errors.ts')}\nthrow new Error('failed: bad input')`
        const plain = bigFile('plain.ts')
        const bodies = [withErrorWord, plain]
        let reads = 0
        const readTool = {
            name: 'read_file',
            description: 'read',
            inputSchema: {},
            execute: async () => bodies[reads++]!,
        }
        llm.pushResponse([call('r0', 'read_file'), call('r1', 'read_file')])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [readTool], operations: {} as any })
        await drain(agent, 'read two files')

        const results = llm.calls[1]!.messages.filter((m) => m.role === 'tool')
        expect(results.map((m) => m.content.split('\n').length)).toEqual([616, 615])
        // a file that only mentions an error is not a failed call
        expect(results[0]!.isError).toBeUndefined()
    })
})

describe('Tool order (T3)', () => {
    const orderedTools = (log: string[]) => {
        const make = (name: string, delayMs: number, executionMode?: 'sequential') => ({
            name,
            description: name,
            inputSchema: {},
            ...(executionMode ? { executionMode } : {}),
            execute: async (args: any) => {
                log.push(`start ${name} ${args.path ?? ''}`.trim())
                await new Promise((r) => setTimeout(r, delayMs))
                log.push(`end ${name} ${args.path ?? ''}`.trim())
                return `${name} ok`
            },
        })
        return [make('read_file', 15), make('edit_file', 5), make('bash', 5)]
    }

    it('an edit followed by a read of the same file runs in that order', async () => {
        const log: string[] = []
        const llm = new MockLLM()
        llm.pushResponse([
            call('e1', 'edit_file', { path: 'a.ts' }),
            call('r1', 'read_file', { path: 'a.ts' }),
        ])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: orderedTools(log), operations: {} as any })
        await drain(agent, 'edit then check')

        // the old code ran every read first: the read saw the file before the edit
        expect(log).toEqual([
            'start edit_file a.ts',
            'end edit_file a.ts',
            'start read_file a.ts',
            'end read_file a.ts',
        ])
        const results = agent.messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
        expect(results).toEqual(['e1', 'r1'])
    })

    it('reads that are next to each other run together, and results keep the order sent', async () => {
        const log: string[] = []
        const llm = new MockLLM()
        llm.pushResponse([
            call('r1', 'read_file', { path: 'a.ts' }),
            call('r2', 'read_file', { path: 'b.ts' }),
            call('b1', 'bash'),
            call('r3', 'read_file', { path: 'c.ts' }),
            call('e1', 'edit_file', { path: 'c.ts' }),
            call('r4', 'read_file', { path: 'c.ts' }),
        ])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: orderedTools(log), operations: {} as any })
        await drain(agent, 'mixed step')

        // the two first reads overlap: both start before either ends
        expect(log.slice(0, 2)).toEqual(['start read_file a.ts', 'start read_file b.ts'])
        // each call that can change something runs alone, after what came before it
        expect(log.indexOf('start bash')).toBeGreaterThan(log.indexOf('end read_file b.ts'))
        expect(log.indexOf('start read_file c.ts')).toBeGreaterThan(log.indexOf('end bash'))
        expect(log.indexOf('start edit_file c.ts')).toBeGreaterThan(
            log.indexOf('end read_file c.ts')
        )
        expect(log.lastIndexOf('start read_file c.ts')).toBeGreaterThan(
            log.indexOf('end edit_file c.ts')
        )
        const results = agent.messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
        expect(results).toEqual(['r1', 'r2', 'b1', 'r3', 'e1', 'r4'])
    })
})

describe('A stop in the middle of a step', () => {
    it('each tool call that did not run still gets a result, so the session can go on', async () => {
        const llm = new MockLLM()
        const ran: string[] = []
        let agent!: Agent
        const bash = {
            name: 'bash',
            description: 'bash',
            inputSchema: {},
            execute: async (args: any) => {
                ran.push(args.command)
                // the user presses Esc while the first command runs
                if (args.command === 'first') agent.abort()
                return `${args.command} done`
            },
        }
        llm.pushResponse([
            call('c1', 'bash', { command: 'first' }),
            call('c2', 'bash', { command: 'second' }),
            call('c3', 'bash', { command: 'third' }),
        ])
        agent = new Agent({ llm, tools: [bash], operations: {} as any })
        await drain(agent, 'run three commands')

        // only the first one ran
        expect(ran).toEqual(['first'])
        const results = agent.messages.filter((m) => m.role === 'tool')
        expect(results.map((m) => m.toolCallId)).toEqual(['c1', 'c2', 'c3'])
        expect(results[1]!.content).toBe(TOOL_NOT_RUN_TEXT)
        expect(results[1]!.isError).toBe(true)
        expect(results[2]!.content).toBe(TOOL_NOT_RUN_TEXT)

        // the next message of the user: the request holds a result for each call
        llm.pushResponse('ok')
        await drain(agent, 'go on')
        const sent = llm.calls[llm.calls.length - 1]!.messages
        const callIds = sent.flatMap((m) => (m.toolCalls ?? []).map((c) => c.id))
        const resultIds = sent.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
        expect(callIds).toEqual(['c1', 'c2', 'c3'])
        expect(resultIds).toEqual(['c1', 'c2', 'c3'])
    })

    it('a session saved with a tool call that has no result is repaired when a request is built', () => {
        const broken: any[] = [
            { role: 'system', content: 'prompt' },
            { role: 'user', content: 'run three commands' },
            {
                role: 'assistant',
                content: '',
                toolCalls: [
                    { id: 'c1', name: 'bash', input: '{}' },
                    { id: 'c2', name: 'bash', input: '{}' },
                ],
            },
            { role: 'tool', content: 'first done', toolCallId: 'c1', toolName: 'bash' },
            { role: 'user', content: 'go on' },
        ]
        const fixed = withMissingToolResults(broken)
        expect(fixed.map((m) => `${m.role}:${m.toolCallId ?? ''}`)).toEqual([
            'system:',
            'user:',
            'assistant:',
            'tool:c1',
            'tool:c2',
            'user:',
        ])
        expect(fixed[4]!.content).toBe(TOOL_NOT_RUN_TEXT)
        // the same history gives the same output: the prompt cache still matches
        expect(withMissingToolResults(broken)).toEqual(fixed)
        // a whole history is returned as it is
        const whole = fixed.slice()
        expect(withMissingToolResults(whole)).toEqual(whole)
        expect(withMissingToolResults([{ role: 'user', content: 'hi' }])).toEqual([
            { role: 'user', content: 'hi' },
        ])
    })

    it('the agent sends the repaired history to the model', async () => {
        const llm = new MockLLM()
        llm.pushResponse('ok')
        const agent = new Agent({ llm, tools: [], operations: {} as any })
        agent.addMessage({ role: 'user', content: 'old task' })
        agent.addMessage({
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'old1', name: 'bash', input: '{}' }],
        })
        await drain(agent, 'continue')
        const sent = llm.calls[0]!.messages
        const result = sent.find((m) => m.role === 'tool')
        expect(result?.toolCallId).toBe('old1')
        expect(result?.content).toBe(TOOL_NOT_RUN_TEXT)
    })
})

describe('A resumed session', () => {
    it('gets the prompt of today, and the saved prompt is not sent as a message of the user', async () => {
        const saved: any[] = [
            { role: 'system', content: 'PROMPT OF MONDAY\nCurrent date: 2026-12-14', id: 's' },
            { role: 'user', content: 'first question', id: 'u1', parentId: 's' },
            { role: 'assistant', content: 'first answer', id: 'a1', parentId: 'u1' },
        ]
        const llm = new MockLLM()
        llm.pushResponse('second answer')
        const agent = new Agent({
            llm,
            tools: [],
            operations: {} as any,
            systemPrompt: 'PROMPT OF TODAY\nCurrent date: 2026-12-16',
            sessionRepository: {
                saveContext: async () => {},
                loadContext: async () => saved,
            } as any,
        })
        await agent.loadContext('session-1')
        expect(agent.messages[0]!.content).toBe('PROMPT OF TODAY\nCurrent date: 2026-12-16')

        await drain(agent, 'second question')
        const call = llm.calls[0]!
        expect(call.systemPrompt).toBe('PROMPT OF TODAY\nCurrent date: 2026-12-16')
        // no system message in the dialogue, and the old prompt is nowhere in the request
        expect(call.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
        expect(JSON.stringify(call.messages)).not.toContain('PROMPT OF MONDAY')
    })

    it('a saved list that starts with a compaction summary keeps it', async () => {
        const saved: any[] = [
            {
                role: 'system',
                content: '[COMPACTED HISTORY SUMMARY]\nThe task: fix the parser.',
                id: 's',
            },
            { role: 'user', content: 'go on', id: 'u1', parentId: 's' },
        ]
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: {} as any,
            systemPrompt: 'PROMPT OF TODAY',
            sessionRepository: {
                saveContext: async () => {},
                loadContext: async () => saved,
            } as any,
        })
        await agent.loadContext('session-2')
        expect(agent.messages[0]!.content).toContain('The task: fix the parser.')
    })
})

describe('Failed tool calls (P6)', () => {
    it('a tool that throws sends the real error, with no "adjust your arguments"', async () => {
        const llm = new MockLLM()
        const failing = {
            name: 'bash',
            description: 'bash',
            inputSchema: {},
            execute: async () => {
                throw new Error('the sandbox is not connected')
            },
        }
        llm.pushResponse([call('b1', 'bash', { command: 'ls' })])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [failing], operations: {} as any })
        await drain(agent, 'list files')

        const result = agent.messages.find((m) => m.role === 'tool')!
        expect(result.content).toBe('Error executing tool: the sandbox is not connected')
        expect(result.content).not.toContain('adjust your arguments')
        expect(result.isError).toBe(true)
        // the model gets the flag on the next request
        const sent = llm.calls[1]!.messages.find((m) => m.role === 'tool')!
        expect(sent.isError).toBe(true)
    })

    it('a tool that returns its own error text gets the flag; a good result does not', async () => {
        const llm = new MockLLM()
        const outputs = [
            'Error: oldText not found in a.ts',
            'Command failed with exit code 2:\nboom',
            'Failed to read file: ENOENT',
            'all good',
        ]
        let i = 0
        const tool = {
            name: 'read_file',
            description: 'x',
            inputSchema: {},
            execute: async () => outputs[i++]!,
        }
        llm.pushResponse([
            call('c0', 'read_file'),
            call('c1', 'read_file'),
            call('c2', 'read_file'),
            call('c3', 'read_file'),
        ])
        llm.pushResponse('done')

        const agent = new Agent({ llm, tools: [tool], operations: {} as any })
        await drain(agent, 'four calls')

        const flags = agent.messages.filter((m) => m.role === 'tool').map((m) => m.isError === true)
        expect(flags).toEqual([true, true, true, false])
    })

    it('a blocked call says why it was blocked', async () => {
        const llm = new MockLLM()
        const tool = { name: 'bash', description: 'x', inputSchema: {}, execute: async () => 'ran' }
        llm.pushResponse([call('b1', 'bash', { command: 'rm -r /' })])
        llm.pushResponse('done')

        const agent = new Agent({
            llm,
            tools: [tool],
            operations: {
                ui: {
                    requestPermission: async () => ({ block: true, reason: 'the user said no' }),
                },
            } as any,
        })
        await drain(agent, 'delete')

        const result = agent.messages.find((m) => m.role === 'tool')!
        expect(result.content).toBe('Tool execution blocked: the user said no')
        expect(result.isError).toBe(true)
    })
})
