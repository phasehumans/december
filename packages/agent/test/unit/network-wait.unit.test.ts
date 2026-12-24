import { isNetworkFailure } from '@december/providers'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { withNetworkWait } from '../../src/utils/network-wait'

const realSetTimeout = globalThis.setTimeout
const offline = () => new TypeError('fetch failed')

describe('a lost connection (#695)', () => {
    // the waits (2 s to 15 s) take 1 ms
    beforeEach(() => {
        ;(globalThis as any).setTimeout = (fn: () => void, ms?: number) =>
            realSetTimeout(fn, ms && ms >= 1000 && ms <= 15_000 ? 1 : ms)
    })
    afterEach(() => {
        globalThis.setTimeout = realSetTimeout
    })

    let online = true
    beforeEach(() => {
        online = true
    })
    const agentWith = (stream: (call: number) => any) => {
        let call = 0
        const agent = new Agent({
            systemPrompt: 'You are an agent',
            llm: {
                id: 'mock',
                stream: async function* () {
                    yield* stream(++call)
                },
            } as any,
            tools: [],
            operations: {} as any,
        })
        agent.hasInternet = async () => online
        return { agent, calls: () => call }
    }
    const runTurn = async (agent: Agent, onEvent?: (event: any) => void) => {
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'hello')) {
            events.push(event)
            onEvent?.(event)
        }
        return events
    }

    test('the turn goes on when the connection comes back', async () => {
        const { agent, calls } = agentWith(function* (call: number) {
            if (call === 1) return yield { type: 'text', text: 'first' }
            // more drops than the 5 retries of the other errors
            if (call <= 9) throw offline()
            yield { type: 'text', text: 'back' }
        })
        await runTurn(agent)
        const events = await runTurn(agent)

        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(agent.messages.at(-1)!.content).toBe('back')
        expect(calls()).toBe(10)
        const retries = events.filter((e) => e.type === 'AgentRetry')
        expect(retries).toHaveLength(8)
        expect(retries[0]).toMatchObject({
            attempt: 2,
            delayMs: 2000,
            reason: 'Cannot reach LLM Provider',
        })
        expect(retries.at(-1).delayMs).toBe(15_000)
    })

    test('a provider that never answered is tried 3 times: its address can be wrong', async () => {
        // eslint-disable-next-line require-yield
        const { agent, calls } = agentWith(function* () {
            throw offline()
        })
        const events = await runTurn(agent)
        expect(events.find((e) => e.type === 'AgentError')).toBeDefined()
        expect(calls()).toBe(3)
    })

    test('with no internet a first call waits too, and says so', async () => {
        online = false
        const { agent, calls } = agentWith(function* (call: number) {
            if (call <= 6) throw offline()
            yield { type: 'text', text: 'back' }
        })
        const events = await runTurn(agent)
        expect(calls()).toBe(7)
        expect(events.find((e) => e.type === 'AgentError')).toBeUndefined()
        expect(events.find((e) => e.type === 'AgentRetry')).toMatchObject({
            reason: 'No internet connection',
            network: 'offline',
        })
    })

    test('a local model server that stopped is tried 3 times', async () => {
        const { agent, calls } = agentWith(function* (call: number) {
            if (call === 1) return yield { type: 'text', text: 'first' }
            throw offline()
        })
        await runTurn(agent)
        ;(agent as any).modelOptions = { modelFacts: { customBaseUrl: true } }
        await runTurn(agent)
        expect(calls()).toBe(4)
    })

    test('a half answer is taken back, and an answer that keeps dropping stops', async () => {
        const { agent, calls } = agentWith(function* (call: number) {
            yield { type: 'text', text: 'half' }
            if (call === 1 || call > 2) throw offline()
        })
        const events = await runTurn(agent)
        const at = (type: string) => events.findIndex((e) => e.type === type)
        expect(at('AnswerRestart')).toBeGreaterThan(at('StreamChunk'))
        expect(events.filter((e) => e.type === 'AnswerRestart')).toHaveLength(1)
        expect(agent.messages.at(-1)!.content).toBe('half')

        const dropped = await runTurn(agent)
        expect(calls()).toBe(5)
        expect(dropped.find((e) => e.type === 'AgentError').failure.kind).toBe('network')
    })

    test('after the limit the turn goes on from its prompt, with no new message', async () => {
        const seen: any[][] = []
        const { agent } = agentWith(function* (call: number) {
            seen.push(agent.messages.filter((m) => !m.isUI).map((m) => [m.role, m.content]))
            if (call <= 3) throw offline()
            yield { type: 'text', text: 'done' }
        })
        const events = await runTurn(agent)
        expect(events.find((e) => e.type === 'AgentError').error).toContain(
            'Cannot reach LLM Provider.'
        )
        for await (const _ of runAgentLoop(agent)) {
            // Intentionally empty: only the messages of the run matter here
        }
        expect(seen.at(-1)!.filter(([role]) => role !== 'system')).toEqual([['user', 'hello']])
        expect(agent.messages.at(-1)!.content).toBe('done')
    })

    test('stops when the wait is over', async () => {
        const { agent, calls } = agentWith(function* (call: number) {
            if (call === 1) return yield { type: 'text', text: 'first' }
            throw offline()
        })
        await runTurn(agent)
        agent.networkWaitMs = 0
        const events = await runTurn(agent)
        expect(events.find((e) => e.type === 'AgentError')).toBeDefined()
        expect(calls()).toBe(2)
    })

    test('Esc stops the wait', async () => {
        globalThis.setTimeout = realSetTimeout
        // eslint-disable-next-line require-yield
        const { agent, calls } = agentWith(function* () {
            throw offline()
        })
        const startedAt = performance.now()
        const events = await runTurn(agent, (event) => {
            if (event.type === 'AgentRetry') agent.abort()
        })
        expect(events.some((e) => e.type === 'AgentInterrupt')).toBe(true)
        expect(calls()).toBe(1)
        expect(performance.now() - startedAt).toBeLessThan(1500)
    })

    test('another error is thrown at once', async () => {
        let calls = 0
        const failed = withNetworkWait({
            attempt: async () => {
                calls++
                throw new Error('invalid api key')
            },
            isNetworkFailure,
            llm: {},
            hasInternet: async () => true,
            answerBegan: () => false,
            waitMs: 60_000,
            signal: new AbortController().signal,
            onWait: () => {},
        })
        await expect(failed).rejects.toThrow('invalid api key')
        expect(calls).toBe(1)
    })
})

describe('isNetworkFailure', () => {
    test('reads the message, the code and the causes', () => {
        const wrapped = new Error('Something went wrong', {
            cause: new Error('request failed', {
                cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
            }),
        })
        const failures = [
            offline(),
            new Error('Connection error.'),
            new Error('socket hang up'),
            new Error('read ECONNRESET'),
            new Error('Unable to connect. Is the computer able to access the url?'),
            wrapped,
        ]
        for (const failure of failures) expect(isNetworkFailure(failure)).toBe(true)
    })

    test('an answer of the provider is not a network failure', () => {
        const answered = Object.assign(new Error('upstream network error'), { status: 502 })
        for (const failure of [answered, new Error('rate limit'), new Error('timed out'), null]) {
            expect(isNetworkFailure(failure)).toBe(false)
        }
    })
})
