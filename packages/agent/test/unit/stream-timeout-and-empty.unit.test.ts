import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import {
    getModelStreamTimeouts,
    getModelStreamTimeoutMs,
    hideRepeatedPrompt,
    hideUnansweredUserMessage,
    partialToolTarget,
    runAgentLoop,
} from '../../src/agent-loop'

import type { LLMProvider } from '@december/providers'

/** the retry waits (2 s, 4 s) take 1 ms, so a test of 3 tries stays fast */
const fastRetryWaits = () => {
    const realSetTimeout = globalThis.setTimeout
    ;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
        realSetTimeout(fn, ms && ms >= 1000 && ms <= 10000 ? 1 : ms)
    return () => {
        globalThis.setTimeout = realSetTimeout
    }
}

describe('Stream Timeouts and Empty Responses (Unit)', () => {
    it('getModelStreamTimeouts returns 90s firstTokenTimeout and 60s gap for reasoning models', () => {
        const reasoningTimeouts = getModelStreamTimeouts('gemini-2.5-pro')
        expect(reasoningTimeouts.firstTokenTimeoutMs).toBe(90000)
        expect(reasoningTimeouts.interTokenTimeoutMs).toBe(60000)

        const flashThinkingTimeouts = getModelStreamTimeouts('gemini-3.8-flash', 'high')
        expect(flashThinkingTimeouts.firstTokenTimeoutMs).toBe(90000)
        expect(flashThinkingTimeouts.interTokenTimeoutMs).toBe(60000)
    })

    it('getModelStreamTimeouts returns 20s firstTokenTimeout for non-reasoning models', () => {
        const standardTimeouts = getModelStreamTimeouts('gpt-4o', 'off')
        expect(standardTimeouts.firstTokenTimeoutMs).toBe(20000)
        expect(standardTimeouts.interTokenTimeoutMs).toBe(15000)
    })

    it('a model that thinks, or that no rule knows, gets the long wait at every level', () => {
        for (const model of ['gemini-4-neon', 'google/gemini-4-carbon', 'gpt-6', 'grok-5']) {
            expect(getModelStreamTimeouts(model, 'off').firstTokenTimeoutMs).toBe(90000)
        }
    })

    it('getModelStreamTimeoutMs returns firstTokenTimeoutMs for backward compatibility', () => {
        expect(getModelStreamTimeoutMs('gemini-2.5-pro')).toBe(90000)
        expect(getModelStreamTimeoutMs('gpt-4o', 'off')).toBe(20000)
    })

    it('throws descriptive error and emits AgentError when stream finishes without any tokens or tool calls', async () => {
        const restore = fastRetryWaits()
        const mockEmptyLLM: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                // Yield nothing: simulates dropped stream / empty completion
            },
        }

        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm: mockEmptyLLM,
            tools: [],
            operations: {} as any,
        })

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hello')) {
            events.push(event)
        }

        restore()
        const errorEvent = events.find((e) => e.type === 'AgentError')
        expect(errorEvent).toBeDefined()
        expect(errorEvent.error).toContain(
            'The model completed the request without returning any content or tool calls'
        )
    })

    it('T1-B: a turn that used tools and ends with no text asks once for a reply', async () => {
        const requests: any[][] = []
        let call = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* (messages: any[]) {
                requests.push(messages.map((m: any) => ({ role: m.role, content: m.content })))
                call++
                if (call === 1) {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: 't1', name: 'echo', input: '{}' },
                    } as any
                    return
                }
                if (call === 2) return // the silent end: no text, no tools
                yield { type: 'text', text: 'Ran echo. Nothing is left.' }
            } as any,
        }
        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm,
            tools: [
                {
                    name: 'echo',
                    description: 'echo',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async () => 'ok',
                },
            ],
            operations: {} as any,
        })
        agent.hooks = { silentEndMessage: 'Write a short reply.' }

        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)

        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(call).toBe(3)
        const last = requests[2]!
        expect(last[last.length - 1]).toEqual({ role: 'user', content: 'Write a short reply.' })
        // the empty answer is not kept: no empty assistant message before the ask
        expect(
            agent.messages.some((m) => m.role === 'assistant' && !m.content && !m.toolCalls)
        ).toBe(false)
        expect(agent.messages[agent.messages.length - 1]!.content).toBe(
            'Ran echo. Nothing is left.'
        )
    })

    it('R1-A: after the agent works again, its next silent end is asked again', async () => {
        let call = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                call++
                // tools, silent, (ask) tools again, silent, (ask) words
                if (call === 1 || call === 3) {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: `t${call}`, name: 'echo', input: '{}' },
                    } as any
                    return
                }
                if (call === 2 || call === 4) return
                yield { type: 'text', text: 'Done twice.' }
            } as any,
        }
        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm,
            tools: [
                {
                    name: 'echo',
                    description: 'echo',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async () => 'ok',
                },
            ],
            operations: {} as any,
        })
        agent.hooks = { silentEndMessage: 'Write a short reply.' }

        for await (const _event of runAgentLoop(agent, 'go')) {
            // drained
        }

        expect(call).toBe(5)
        const asks = agent.messages.filter((m) => m.content === 'Write a short reply.')
        expect(asks).toHaveLength(2)
        expect(agent.messages[agent.messages.length - 1]!.content).toBe('Done twice.')
    })

    it('R1-A: a second silent end right after the ask stays silent (no loop)', async () => {
        let call = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* () {
                call++
                if (call === 1) {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: 't1', name: 'echo', input: '{}' },
                    } as any
                }
            } as any,
        }
        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm,
            tools: [
                {
                    name: 'echo',
                    description: 'echo',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async () => 'ok',
                },
            ],
            operations: {} as any,
        })
        agent.hooks = { silentEndMessage: 'Write a short reply.' }
        for await (const _event of runAgentLoop(agent, 'go')) {
            // drained
        }
        expect(call).toBe(3)
    })

    it('S4-A: the file a tool call names is read while its input streams', () => {
        expect(partialToolTarget('{"path": "src/app.ts", "content": "ab')).toBe('src/app.ts')
        expect(partialToolTarget('{"file_path":"a\\\\b.ts"')).toBe('a\\b.ts')
        expect(partialToolTarget('{"path": "src/ap')).toBeNull()
        expect(partialToolTarget('{"content": "x"}')).toBeNull()
    })

    it('heartbeats keep a slow first answer alive and never reach the chat', async () => {
        const realSetTimeout = globalThis.setTimeout
        // every stream timer fires after 5 ms, the real wait between heartbeats is 2 ms
        ;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
            realSetTimeout(fn, ms && ms >= 15000 ? 5 : ms)
        try {
            const slowLLM: LLMProvider = {
                id: 'anthropic',
                stream: async function* () {
                    for (let i = 0; i < 6; i++) {
                        await new Promise((r) => realSetTimeout(r, 2))
                        yield { type: 'heartbeat' } as any
                    }
                    yield { type: 'text', text: 'done' }
                },
            }
            const agent = new Agent({
                systemPrompt: 'You are an agent',
                llm: slowLLM,
                tools: [],
                operations: {} as any,
            })
            let alive = 0
            agent.onModelAlive = () => alive++
            const events: any[] = []
            for await (const event of runAgentLoop(agent, 'hello')) events.push(event)

            expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
            // the terminal is told, so it does not call the model quiet (#705)
            expect(alive).toBe(6)
            const chunks = events.filter((e) => e.type === 'StreamChunk').map((e) => e.content)
            expect(chunks).toEqual(['done'])
        } finally {
            globalThis.setTimeout = realSetTimeout
        }
    })

    it('hides the user message of a failed turn when nothing answered it', () => {
        const messages: any[] = [
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'answer' },
            { role: 'user', content: 'second' },
            { role: 'assistant', content: 'error', isUI: true },
        ]
        hideUnansweredUserMessage(messages)
        expect(messages[2].isUI).toBe(true)
        expect(messages[0].isUI).toBeUndefined()
    })

    it('keeps the user message when the failed turn already has answers and tool results', () => {
        // a thinking block in the answer is signed with the user message before it:
        // hiding that message makes every later request fail
        const messages: any[] = [
            { role: 'user', content: 'make it in react' },
            { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'read', input: {} }] },
            { role: 'tool', content: 'file text', toolCallId: 't1' },
            { role: 'assistant', content: 'timed out', isUI: true },
        ]
        hideUnansweredUserMessage(messages)
        expect(messages.some((m) => m.role !== 'assistant' && m.isUI)).toBe(false)
    })

    it('a timeout after a tool call leaves the history the model saw unchanged', async () => {
        const restore = fastRetryWaits()
        let calls = 0
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                calls++
                if (calls === 1) {
                    yield {
                        type: 'tool_call',
                        toolCall: { id: 't1', name: 'echo', input: { text: 'hi' } },
                    } as any
                    return
                }
                throw new Error('Request to Anthropic timed out after 90s without response.')
            },
        }
        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm,
            tools: [
                {
                    name: 'echo',
                    description: 'echo',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async () => ({ output: 'hi' }),
                } as any,
            ],
            operations: {} as any,
        })
        try {
            for await (const _ of runAgentLoop(agent, 'make it in react')) {
                // consume stream
            }
        } finally {
            restore()
        }
        const sent = agent.convertToLlm(agent.messages)
        expect(sent.some((m: any) => m.role === 'user' && m.content === 'make it in react')).toBe(
            true
        )
    })

    /** runs one turn whose every model call fails with this error */
    const failedTurn = async (error: unknown) => {
        const restore = fastRetryWaits()
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                yield* []
                throw error
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        try {
            for await (const _ of runAgentLoop(agent, 'fix the login bug')) {
                // drained
            }
        } finally {
            restore()
        }
        return agent
    }
    const promptsSent = (agent: Agent) =>
        agent
            .convertToLlm(agent.messages)
            .filter((m: any) => m.role === 'user')
            .map((m: any) => m.content)

    it('a timeout keeps the prompt, so "try again" has something to try', async () => {
        const agent = await failedTurn(
            new Error('Request to Gemini timed out after 20s without response.')
        )
        expect(promptsSent(agent)).toEqual(['fix the login bug'])

        const requests: any[][] = []
        agent.llm = {
            id: 'anthropic',
            stream: async function* (messages: any[]) {
                requests.push(messages)
                yield { type: 'text', text: 'ok' }
            },
        } as any
        for await (const _ of runAgentLoop(agent, 'try again')) {
            // drained
        }
        expect(JSON.stringify(requests[0])).toContain('fix the login bug')
        expect(JSON.stringify(requests[0])).toContain('try again')
    })

    it('a prompt the provider refused is still hidden', async () => {
        const agent = await failedTurn(
            Object.assign(new Error('messages.0: content is not valid'), { status: 400 })
        )
        expect(promptsSent(agent)).toEqual([])
    })

    it('the same prompt sent again after a failed turn reaches the model once', async () => {
        const agent = await failedTurn(new Error('Request timed out after 90s without response.'))
        const requests: any[][] = []
        agent.llm = {
            id: 'anthropic',
            stream: async function* (messages: any[]) {
                requests.push(messages)
                yield { type: 'text', text: 'ok' }
            },
        } as any
        for await (const _ of runAgentLoop(agent, 'fix the login bug')) {
            // drained
        }
        expect(JSON.stringify(requests[0]).split('fix the login bug')).toHaveLength(2)
    })

    it('hideRepeatedPrompt leaves a prompt that was answered', () => {
        const messages: any[] = [
            { role: 'user', content: 'go on' },
            { role: 'assistant', content: 'done' },
        ]
        hideRepeatedPrompt(messages, 'go on')
        expect(messages[0].isUI).toBeUndefined()
    })

    it('a request that times out is cancelled before its retry starts', async () => {
        const realSetTimeout = globalThis.setTimeout
        // the stream timers fire after 5 ms, the retry waits after 1 ms
        ;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
            realSetTimeout(fn, ms && ms >= 15000 ? 5 : ms && ms >= 1000 ? 1 : ms)
        const signals: AbortSignal[] = []
        const abortedAtStart: boolean[][] = []
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* (_messages, _tools, _system, _options, signal) {
                abortedAtStart.push(signals.map((s) => s.aborted))
                signals.push(signal!)
                if (signals.length < 3) {
                    await new Promise((_, reject) =>
                        signal!.addEventListener('abort', () => reject(new Error('aborted')))
                    )
                }
                yield { type: 'text', text: 'third time' }
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        const events: any[] = []
        try {
            for await (const event of runAgentLoop(agent, 'hello')) events.push(event)
        } finally {
            globalThis.setTimeout = realSetTimeout
        }
        expect(abortedAtStart).toEqual([[], [true], [true, true]])
        expect(signals[2]!.aborted).toBe(false)
        expect(events.find((e) => e.type === 'AgentInterrupt')).toBeUndefined()
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(events.filter((e) => e.type === 'StreamChunk').map((e) => e.content)).toEqual([
            'third time',
        ])
    })

    it('ST4-B: a dropped stream is tried 3 times, with backoff, before the run fails', async () => {
        const restore = fastRetryWaits()
        let calls = 0
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                calls++
                yield* []
                throw new Error('Request to Anthropic timed out after 90s without response.')
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        const events: any[] = []
        try {
            for await (const event of runAgentLoop(agent, 'hello')) events.push(event)
        } finally {
            restore()
        }
        expect(calls).toBe(3)
        const retries = events.filter((e) => e.type === 'AgentRetry')
        expect(retries.map((e) => [e.attempt, e.maxAttempts, e.delayMs])).toEqual([
            [1, 3, 2000],
            [2, 3, 4000],
        ])
        expect(events.find((e) => e.type === 'AgentError')?.code).toBe('TIMEOUT')
    })

    it('ST4-B: a dropped stream that works on the third try ends the run as usual', async () => {
        const restore = fastRetryWaits()
        let calls = 0
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                calls++
                if (calls < 3) throw new Error('The connection may have closed prematurely.')
                yield { type: 'text', text: 'done' }
            },
        }
        const agent = new Agent({ systemPrompt: 'x', llm, tools: [], operations: {} as any })
        const events: any[] = []
        try {
            for await (const event of runAgentLoop(agent, 'hello')) events.push(event)
        } finally {
            restore()
        }
        expect(calls).toBe(3)
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(events.filter((e) => e.type === 'StreamChunk').map((e) => e.content)).toEqual([
            'done',
        ])
    })

    /** timers of 15 s to 60 s fire after 5 ms, the 5 minute one after 200 ms */
    const fastStreamTimers = () => {
        const realSetTimeout = globalThis.setTimeout
        ;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
            realSetTimeout(fn, !ms || ms < 1000 ? ms : ms >= 300000 ? 200 : ms >= 15000 ? 5 : 1)
        return {
            wait: (ms: number) => new Promise((r) => realSetTimeout(r, ms)),
            restore: () => {
                globalThis.setTimeout = realSetTimeout
            },
        }
    }

    const writeAgent = (llm: LLMProvider, ran: any[]) =>
        new Agent({
            systemPrompt: 'x',
            llm,
            tools: [
                {
                    name: 'write_file',
                    description: 'write',
                    inputSchema: { type: 'object', properties: {} },
                    execute: async (args: any) => {
                        ran.push(args)
                        return 'ok'
                    },
                } as any,
            ],
            operations: {} as any,
        })

    it('a long silence while a big file is written does not time out', async () => {
        const { wait, restore } = fastStreamTimers()
        const ran: any[] = []
        let calls = 0
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                calls++
                if (calls > 1) {
                    yield { type: 'text', text: 'done' }
                    return
                }
                yield { type: 'tool_call_delta', id: 't1', name: 'write_file', inputDelta: '' }
                yield { type: 'tool_call_delta', id: 't1', inputDelta: '{"path":"a.css",' } as any
                await wait(40)
                yield { type: 'tool_call_delta', id: 't1', inputDelta: '"content":"b"}' } as any
            },
        }
        const events: any[] = []
        try {
            for await (const event of runAgentLoop(writeAgent(llm, ran), 'go')) events.push(event)
        } finally {
            restore()
        }
        expect(events.filter((e) => e.type === 'AgentRetry')).toHaveLength(0)
        expect(ran).toEqual([{ path: 'a.css', content: 'b' }])
    })

    it('the same silence after plain text still times out', async () => {
        const { wait, restore } = fastStreamTimers()
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                yield { type: 'text', text: 'a' }
                await wait(40)
                yield { type: 'text', text: 'b' }
            },
        }
        const events: any[] = []
        try {
            for await (const event of runAgentLoop(writeAgent(llm, []), 'go')) events.push(event)
        } finally {
            restore()
        }
        expect(events.find((e) => e.type === 'AgentError')?.code).toBe('TIMEOUT')
    })

    it('a cut-off tool input is not run, and the history stays valid JSON', async () => {
        const ran: any[] = []
        let calls = 0
        const llm: LLMProvider = {
            id: 'anthropic',
            stream: async function* () {
                calls++
                if (calls > 1) {
                    yield { type: 'text', text: 'I will write it in parts.' }
                    return
                }
                yield {
                    type: 'tool_call_delta',
                    id: 't1',
                    name: 'write_file',
                    inputDelta: '{"path":"a.css","content":"body {',
                }
            },
        }
        const agent = writeAgent(llm, ran)
        let asked = 0
        agent.operations = {
            ui: {
                requestPermission: async () => {
                    asked++
                },
            },
        } as any
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'go')) events.push(event)

        expect(ran).toHaveLength(0)
        expect(asked).toBe(0)
        expect(calls).toBe(2)
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        const result = events.find((e) => e.type === 'ToolCallResult')
        expect(result.result.error).toContain('truncated')
        const call = agent.messages.find((m) => m.toolCalls)!.toolCalls![0]!
        expect(JSON.parse(call.input as string)).toEqual({
            INVALID_JSON: '{"path":"a.css","content":"body {',
        })
    })
})
