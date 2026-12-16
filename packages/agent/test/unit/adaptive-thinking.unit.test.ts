import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import {
    getAdaptiveThinkingLevel,
    isSimpleConversationalTurn,
    runAgentLoop,
} from '../../src/agent-loop'

import type { LLMProvider } from '@december/providers'
import type { AgentMessage } from '@december/shared'

describe('Adaptive Thinking Level Classifier (Unit)', () => {
    it('returns off when messages are empty or contain no user message', () => {
        expect(getAdaptiveThinkingLevel([])).toBe('off')
        expect(
            getAdaptiveThinkingLevel([
                { role: 'system', content: 'You are an agent.' },
                { role: 'assistant', content: 'Ready.' },
            ])
        ).toBe('off')
    })

    it('ignores isUI user messages and processes actual user content', () => {
        const messages: AgentMessage[] = [
            { role: 'user', content: 'please refactor the entire authentication service' },
            { role: 'user', content: 'UI message', isUI: true },
        ]
        expect(getAdaptiveThinkingLevel(messages)).toBe('low')
    })

    it('returns off for slash commands', () => {
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: '/help' }])).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: '/commit' }])).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: '/settings' }])).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: '/model gpt-4' }])).toBe('off')
    })

    it('defaults to low (the old fast) for prompts without auto-escalating on refactor, debug, or length keywords', () => {
        const heavyQueries = [
            'please refactor the auth middleware to support oauth2 and jwt',
            'debug the memory leak in the websocket connection handler',
            'architect a new distributed caching layer with redis cluster',
            'rewrite the sql query generator with full type safety',
            'migrate from prisma to drizzle orm across all services',
            'fix tests in packages/providers that are failing on macos',
            'fix error ECONNRESET when streaming responses',
        ]

        for (const query of heavyQueries) {
            expect(getAdaptiveThinkingLevel([{ role: 'user', content: query }])).toBe('low')
        }

        const longPrompt = 'a'.repeat(500)
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: longPrompt }])).toBe('low')
    })

    it('honors explicitly configured reasoning levels', () => {
        const prompt = 'fix tests in packages/agent'
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'deep')).toBe('high')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'high')).toBe('high')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'fast')).toBe('low')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'off')).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'auto')).toBe('low')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: prompt }], 'medium')).toBe(
            'medium'
        )
    })

    it('M1: with no level set, a model with levels runs at medium, not at the lowest', () => {
        const messages: AgentMessage[] = [{ role: 'user', content: 'fix the failing test' }]
        for (const model of [
            'claude-opus-5-5',
            'claude-sonnet-5-5',
            'gpt-5.5',
            'gpt-5.2-codex',
            'gemini-2.5-pro',
        ]) {
            expect(getAdaptiveThinkingLevel(messages, undefined, model)).toBe('medium')
            // "auto" is no level either
            expect(getAdaptiveThinkingLevel(messages, 'auto', model)).toBe('medium')
        }
        // a model with no levels gets no reasoning setting
        expect(getAdaptiveThinkingLevel(messages, undefined, 'gpt-4o')).toBe('low')
        expect(getAdaptiveThinkingLevel(messages, undefined, undefined)).toBe('low')
    })

    it('M1: the level the user picked wins over the default of the model', () => {
        const messages: AgentMessage[] = [{ role: 'user', content: 'fix the failing test' }]
        expect(getAdaptiveThinkingLevel(messages, 'fast', 'claude-opus-5-5')).toBe('low')
        expect(getAdaptiveThinkingLevel(messages, 'deep', 'claude-opus-5-5')).toBe('high')
        expect(getAdaptiveThinkingLevel(messages, 'off', 'claude-opus-5-5')).toBe('off')
        expect(getAdaptiveThinkingLevel(messages, 'max', 'claude-opus-5-5')).toBe('max')
        // a slash command still needs no reasoning
        expect(
            getAdaptiveThinkingLevel([{ role: 'user', content: '/help' }], undefined, 'gpt-5.5')
        ).toBe('off')
    })

    it('identifies simple conversational greetings for dynamic tool masking', () => {
        const greetings = [
            'hi',
            'hello',
            'hey',
            'thanks',
            'thank you',
            'yes',
            'no',
            'ok',
            'okay',
            'bye',
            'ping',
            'help',
        ]
        for (const greeting of greetings) {
            expect(isSimpleConversationalTurn([{ role: 'user', content: greeting }])).toBe(true)
        }

        expect(isSimpleConversationalTurn([{ role: 'user', content: 'what can you do' }])).toBe(
            true
        )
        expect(isSimpleConversationalTurn([{ role: 'user', content: 'who are you' }])).toBe(true)
        expect(isSimpleConversationalTurn([{ role: 'user', content: 'read package.json' }])).toBe(
            false
        )
        expect(
            isSimpleConversationalTurn([
                { role: 'user', content: 'fix tests in packages/providers' },
            ])
        ).toBe(false)
    })

    it('handles non-string user message content safely', () => {
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: null as any }])).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: undefined as any }])).toBe('off')
        expect(getAdaptiveThinkingLevel([{ role: 'user', content: '   ' }])).toBe('off')
    })
})

describe('Thinking level within one user turn (Unit)', () => {
    it('keeps the level chosen at the start of the turn for every model call', async () => {
        const levels: string[] = []
        let call = 0
        const llm: LLMProvider = {
            id: 'mock',
            stream: async function* (_messages, _tools, _system, modelOptions) {
                levels.push(modelOptions?.thinkingLevel)
                call++
                if (call === 1) {
                    yield { type: 'tool_call', toolCall: { id: 'c1', name: 'note', input: '{}' } }
                } else {
                    yield { type: 'text', text: 'done' }
                }
            },
        }
        const agent = new Agent({
            llm,
            tools: [
                {
                    name: 'note',
                    description: 'note',
                    inputSchema: {},
                    // A steering message that alone would turn thinking off
                    execute: async () => {
                        agent.steer({ role: 'user', content: '/status' })
                        return 'ok'
                    },
                },
            ],
            operations: {} as any,
            thinkingLevel: 'deep',
        })

        for await (const _event of runAgentLoop(agent, 'refactor the parser')) {
            // drain events
        }

        expect(levels).toEqual(['high', 'high'])
    })
})
