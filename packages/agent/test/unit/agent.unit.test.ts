import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, test, expect } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { MockLLM } from '../mock-provider'

const mockOperations = {} as any

describe('Agent core functionality (Unit)', () => {
    test('initializes with default system prompt and tools map', () => {
        const tool1 = { name: 'tool_a', description: 'desc a', inputSchema: {} } as any
        const tool2 = { name: 'tool_b', description: 'desc b', inputSchema: {} } as any

        const agent = new Agent({
            llm: new MockLLM(),
            tools: [tool1, tool2],
            operations: mockOperations,
        })

        expect(agent.messages.length).toBe(1)
        expect(agent.messages[0]!.role).toBe('system')
        expect(agent.messages[0]!.content).toBe('You are a helpful coding agent.')
        expect(agent.tools.size).toBe(2)
        expect(agent.tools.get('tool_a')).toBe(tool1)
        expect(agent.tools.get('tool_b')).toBe(tool2)
        // M1: no level set stays unset, so the loop uses the default of the model
        expect(agent.thinkingLevel).toBeUndefined()
    })

    test('initializes queues based on mode', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
            steeringMode: 'one-at-a-time',
            followUpMode: 'all',
        })
        expect(agent.steeringQueue.mode).toBe('one-at-a-time')
        expect(agent.followUpQueue.mode).toBe('all')
    })

    test('steer queue push and drain', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
            steeringMode: 'one-at-a-time',
        })
        agent.steer({ role: 'user', content: 'steer1' })
        agent.steer({ role: 'user', content: 'steer2' })
        expect(agent.steeringQueue.length).toBe(2)

        const drained1 = agent.steeringQueue.drain()
        expect(drained1.length).toBe(1)
        expect(drained1[0]!.content).toBe('steer1')
        expect(agent.steeringQueue.length).toBe(1)

        const drained2 = agent.steeringQueue.drain()
        expect(drained2.length).toBe(1)
        expect(drained2[0]!.content).toBe('steer2')

        expect(agent.steeringQueue.drain()).toEqual([])
    })

    test('followUp queue drain all mode', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
            followUpMode: 'all',
        })
        agent.followUp({ role: 'user', content: 'follow1' })
        agent.followUp({ role: 'user', content: 'follow2' })

        const drained = agent.followUpQueue.drain()
        expect(drained.length).toBe(2)
        expect(drained[0]!.content).toBe('follow1')
        expect(drained[1]!.content).toBe('follow2')
        expect(agent.followUpQueue.length).toBe(0)
        expect(agent.followUpQueue.drain()).toEqual([])
    })

    test('filters out isUI messages in defaultConvertToLlm', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        agent.addMessage({ role: 'user', content: 'User msg' })
        agent.addMessage({ role: 'assistant', content: 'UI status msg', isUI: true })

        const providerMsgs = agent.convertToLlm(agent.messages)
        expect(providerMsgs.length).toBe(2) // system prompt + user msg
        expect(providerMsgs.some((m) => m.content === 'UI status msg')).toBe(false)
    })

    test('preserves thinking property in defaultConvertToLlm', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        agent.addMessage({ role: 'user', content: 'Explain code' })
        agent.addMessage({
            role: 'assistant',
            content: '',
            thinking: 'Let me inspect the files first',
            toolCalls: [{ id: 'tc-1', name: 'read_file', input: '{"path":"main.ts"}' }],
        })

        const providerMsgs = agent.convertToLlm(agent.messages)
        const assistantMsg = providerMsgs.find((m) => m.role === 'assistant')
        expect(assistantMsg?.thinking).toBe('Let me inspect the files first')
    })

    test('uses custom convertToLlm when provided', () => {
        const customConvert = (msgs: any[]) => msgs.map((m) => ({ ...m, content: 'custom' }))
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
            convertToLlm: customConvert,
        })
        const providerMsgs = agent.convertToLlm(agent.messages)
        expect(providerMsgs[0]!.content).toBe('custom')
    })

    test('clearContext leaves only system prompt', async () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        agent.addMessage({ role: 'user', content: 'hello' })
        expect(agent.messages.length).toBe(2)

        await agent.clearContext()
        expect(agent.messages.length).toBe(1)
        expect(agent.messages[0]!.role).toBe('system')
    })

    test('handles saveContext, loadContext without sessionRepository gracefully', async () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        await expect(agent.saveContext()).resolves.toBeUndefined()
        await expect(agent.loadContext()).resolves.toBeUndefined()
    })

    test('persistence and session handling', async () => {
        const store: Record<string, any> = {}
        const mockSessionRepo = {
            saveContext: async (id: string, msgs: any[]) => {
                store[id] = msgs
            },
            loadContext: async (id: string) => store[id] || [],
        }

        const agent = new Agent({
            sessionId: 'session-1',
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
            sessionRepository: mockSessionRepo,
        })

        agent.addMessage({ role: 'user', content: 'msg 1' })
        await agent.saveContext()
        expect(store['session-1'].length).toBe(2)

        const newSessionId = await agent.forkContext('second try')
        expect(newSessionId).not.toBe('session-1')
        expect(agent.sessionId).toBe(newSessionId)
        expect(store[newSessionId].length).toBe(2)

        await agent.newContext()
        expect(agent.sessionId).not.toBe(newSessionId)
        expect(agent.messages.length).toBe(1)

        await agent.loadContext('session-1')
        expect(agent.sessionId).toBe('session-1')
        expect(agent.messages.length).toBe(2)
        expect(agent.messages[1]!.content).toBe('msg 1')
    })

    test('forkContext keeps the name as a title and makes a unique internal id', async () => {
        const store: Record<string, any[]> = {}
        const metas: Record<string, any> = {}
        const repo = {
            saveContext: async (id: string, msgs: any[]) => {
                store[id] = [...msgs]
            },
            loadContext: async (id: string) => store[id] || [],
            hasSession: async (id: string) => id in store,
            setSessionMeta: async (id: string, meta: any) => {
                metas[id] = meta
            },
        }

        const agent = new Agent({
            sessionId: 'orig-session',
            llm: new MockLLM('mock'),
            tools: [],
            operations: mockOperations,
            sessionRepository: repo,
        })

        // The name can hold any characters, because it is not a file name
        const first = await agent.forkContext('feature/login:v2')
        expect(first).toMatch(/^session-\d+(-\d+)?$/)
        expect(agent.sessionTitle).toBe('feature/login:v2')
        expect(metas[first]).toEqual({ title: 'feature/login:v2', titleSource: 'manual' })

        // Two forks in the same millisecond still get different ids
        const second = await agent.forkContext('feature/login:v2')
        expect(second).not.toBe(first)
        expect(agent.sessionId).toBe(second)
    })

    test('setLLM updates the llm provider', () => {
        const agent = new Agent({
            llm: new MockLLM('mock1'),
            tools: [],
            operations: mockOperations,
        })
        expect(agent.llm.id).toBe('mock1')

        agent.setLLM(new MockLLM('mock2'))
        expect(agent.llm.id).toBe('mock2')
    })

    test('abort controller triggers abort', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        const abortController = new AbortController()
        agent.activeAbortController = abortController

        expect(abortController.signal.aborted).toBe(false)
        agent.abort()
        expect(abortController.signal.aborted).toBe(true)
    })

    test('merges adjacent user messages in defaultConvertToLlm', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        agent.addMessage({ role: 'user', content: 'First message' })
        agent.addMessage({ role: 'user', content: 'Second message' })

        const providerMsgs = agent.convertToLlm(agent.messages)
        expect(providerMsgs.length).toBe(2) // system prompt + merged user message
        expect(providerMsgs[1]!.content).toBe('First message\n\nSecond message')
    })

    test('converts compacted history summary into user context in defaultConvertToLlm to prevent illegal system roles', () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })
        agent.addMessage({
            role: 'system',
            content: '[COMPACTED HISTORY SUMMARY]\nGoal: Refactor auth module',
        })
        agent.addMessage({ role: 'user', content: 'Continue refactoring' })
        agent.addMessage({ role: 'assistant', content: 'Working on it' })

        const providerMsgs = agent.convertToLlm(agent.messages)

        // Index 0 is root system prompt
        expect(providerMsgs[0]!.role).toBe('system')

        // Index 1 must not be an illegal system role. It should be merged into user role!
        expect(providerMsgs[1]!.role).toBe('user')
        expect(providerMsgs[1]!.content).toContain('[COMPACTED HISTORY SUMMARY]')
        expect(providerMsgs[1]!.content).toContain('Continue refactoring')

        // Index 2 is assistant
        expect(providerMsgs[2]!.role).toBe('assistant')

        // There must be no system message beyond index 0 in the provider message stream
        for (let i = 1; i < providerMsgs.length; i++) {
            expect(providerMsgs[i]!.role).not.toBe('system')
        }
    })

    test('marks unanswered user message as isUI on turn failure so next turn is not polluted', async () => {
        let attempts = 0
        const failingLlm = {
            id: 'failing-llm',
            stream: async function* () {
                attempts++
                yield* []
                throw new Error('API Error: reasoning_effort is not enabled for this model')
            },
        }

        const agent = new Agent({
            llm: failingLlm as any,
            tools: [],
            operations: mockOperations,
        })

        // Turn 1 fails
        for await (const _ of runAgentLoop(agent, 'what is date tday')) {
            // consume stream
        }

        // The failed user message should be marked isUI: true
        const lastUser = agent.messages.filter((m) => m.role === 'user')[0]
        expect(lastUser?.isUI).toBe(true)

        // For the next turn, convertToLlm should NOT contain the failed user message
        const nextMsgs = agent.convertToLlm(agent.messages)
        expect(nextMsgs.length).toBe(1) // only system prompt
        expect(nextMsgs.some((m) => m.content === 'what is date tday')).toBe(false)
    })

    test('runAgentLoop records displayText on user message when provided', async () => {
        const agent = new Agent({
            llm: new MockLLM(),
            tools: [],
            operations: mockOperations,
        })

        for await (const _ of runAgentLoop(agent, {
            content: 'Full expanded skill prompt with procedures...',
            displayText: '/skill:implement',
        })) {
            // consume stream
        }

        const userMsg = agent.messages.find((m) => m.role === 'user')
        expect(userMsg).toBeDefined()
        expect(userMsg?.content).toBe('Full expanded skill prompt with procedures...')
        expect(userMsg?.displayText).toBe('/skill:implement')
    })

    test('runAgentLoop with readOnly filters out mutation tools so LLM only receives read-only tools', async () => {
        const mockLlm = new MockLLM()
        const agent = new Agent({
            llm: mockLlm,
            tools: [
                { name: 'read_file', description: 'read', inputSchema: {} } as any,
                { name: 'write_file', description: 'write', inputSchema: {} } as any,
                { name: 'bash', description: 'bash', inputSchema: {} } as any,
                { name: 'ls', description: 'ls', inputSchema: {} } as any,
            ],
            operations: mockOperations,
        })

        for await (const _ of runAgentLoop(agent, {
            content: 'How does this work?',
            displayText: '/ask How does this work?',
            readOnly: true,
        })) {
            // consume stream
        }

        expect(mockLlm.calls.length).toBeGreaterThan(0)
        const sentTools = mockLlm.calls[0]?.tools || []
        const sentToolNames = sentTools.map((t) => t.name)
        expect(sentToolNames).toContain('read_file')
        expect(sentToolNames).toContain('ls')
        expect(sentToolNames).not.toContain('write_file')
        expect(sentToolNames).not.toContain('bash')
    })

    test('runAgentLoop with readOnly blocks mutation tool execution if called', async () => {
        const mockLlm = new MockLLM()
        mockLlm.pushResponse([
            {
                type: 'tool_call',
                toolCall: {
                    id: 'tc-1',
                    name: 'bash',
                    input: JSON.stringify({ command: 'rm -rf /' }),
                },
            },
        ])
        mockLlm.pushResponse([{ type: 'text', text: 'I understand.' }])

        let executedBash = false
        const agent = new Agent({
            llm: mockLlm,
            tools: [
                {
                    name: 'bash',
                    description: 'bash',
                    inputSchema: {},
                    execute: async () => {
                        executedBash = true
                        return 'done'
                    },
                } as any,
            ],
            operations: mockOperations,
        })

        const events = []
        for await (const event of runAgentLoop(agent, {
            content: 'How does this work?',
            readOnly: true,
        })) {
            events.push(event)
        }

        expect(executedBash).toBe(false)
        const toolResult = events.find((e) => e.type === 'ToolCallResult')
        expect(toolResult).toBeDefined()
        expect((toolResult as any)?.result?.error).toContain(
            'not permitted in read-only / ask mode'
        )
    })

    test('does not ingest legacy .december/memory.md into the agent systemPrompt', () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-mem-test-'))
        try {
            const decDir = path.join(tmpDir, '.december')
            fs.mkdirSync(decDir, { recursive: true })
            fs.writeFileSync(
                path.join(decDir, 'memory.md'),
                '## quirks\n- e2e tests need headless mode'
            )

            const agent = new Agent({
                llm: new MockLLM(),
                tools: [],
                operations: mockOperations,
                workspaceDir: tmpDir,
                systemPrompt: 'You are December.',
            })

            expect(agent.systemPrompt).not.toContain('<project_memory>')
            expect(agent.systemPrompt).not.toContain('e2e tests need headless mode')
            expect(agent.messages[0]!.content).toBe(agent.systemPrompt)
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true })
        }
    })
})
