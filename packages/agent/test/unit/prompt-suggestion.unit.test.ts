import { describe, expect, test } from 'bun:test'

import {
    cleanPromptSuggestion,
    generatePromptSuggestion,
    hasClearNextStep,
    lastTurnOf,
} from '../../src/prompt-suggestion'
import { MockLLM } from '../mock-provider'

import type { AgentMessage } from '@december/shared'

const turn = (reply: string, extra: AgentMessage[] = []): AgentMessage[] => [
    { id: 'u0', role: 'user', content: 'an older prompt' },
    { id: 'a0', role: 'assistant', content: 'Want me to do the old thing?' },
    { id: 'u1', role: 'user', content: 'the login test fails on ci, can you check why' },
    ...extra,
    { id: 'a1', role: 'assistant', content: reply },
]

describe('prompt suggestion gate (A2-A)', () => {
    test('a reply that ends with an offer has a next step', () => {
        expect(hasClearNextStep(turn('Fixed it. Want me to run the full test suite?'))).toBe(true)
    })

    test('a plain answer has none', () => {
        expect(hasClearNextStep(turn('The token lives for 15 minutes.'))).toBe(false)
    })

    test('a ? inside a code block does not count', () => {
        const reply = 'Here it is.\n\n```ts\nconst a = ok ? 1 : 2\n```'
        expect(hasClearNextStep(turn(reply))).toBe(false)
    })

    test('a failed step in the turn counts', () => {
        const failed: AgentMessage = {
            id: 't1',
            role: 'tool',
            content: 'Command failed with exit code 1',
            toolCallId: 'c1',
        }
        expect(hasClearNextStep(turn('Two tests still fail.', [failed]))).toBe(true)
    })

    test('a turn that changed files counts, and its commands are kept', () => {
        const call = (id: string, name: string, input: object) => ({
            id,
            name,
            input: JSON.stringify(input),
        })
        const work: AgentMessage = {
            id: 'w1',
            role: 'assistant',
            content: '',
            toolCalls: [
                call('c1', 'edit_file', { path: 'a.ts' }),
                call('c2', 'bash', { command: 'bun test' }),
            ],
        }
        const messages = turn('Fixed the login test.', [work])
        expect(hasClearNextStep(messages)).toBe(true)
        expect(lastTurnOf(messages)?.commands).toEqual(['bun test'])
        // a turn that only read or ran something stays quiet
        const ran = { ...work, toolCalls: [call('c3', 'bash', { command: 'git log' })] }
        expect(hasClearNextStep(turn('Here is the log.', [ran]))).toBe(false)
    })

    test('only the last turn is read', () => {
        const t = lastTurnOf(turn('Done.'))
        expect(t?.prompt).toBe('the login test fails on ci, can you check why')
        expect(t?.reply).toBe('Done.')
        expect(t?.failed).toBe(false)
    })
})

describe('cleanPromptSuggestion', () => {
    test('keeps a short prompt, lowercase, no quotes or period', () => {
        expect(cleanPromptSuggestion('"Run the full test suite."')).toBe('run the full test suite')
        expect(cleanPromptSuggestion('Next message: yes, fix it')).toBe('yes, fix it')
    })

    test('NONE, slash commands and long text give nothing', () => {
        expect(cleanPromptSuggestion('NONE')).toBe('')
        expect(cleanPromptSuggestion('none.')).toBe('')
        expect(cleanPromptSuggestion('/compact')).toBe('')
        expect(cleanPromptSuggestion('x'.repeat(120))).toBe('')
        expect(cleanPromptSuggestion('')).toBe('')
    })
})

describe('generatePromptSuggestion', () => {
    test('asks the session model with thinking off and no tools (Q1-a)', async () => {
        const llm = new MockLLM()
        llm.pushResponse('Run the full test suite')
        const text = await generatePromptSuggestion({
            llm,
            messages: turn('Fixed. Want me to run the full test suite?'),
            modelOptions: { model: 'm', thinkingLevel: 'high' },
        })
        expect(text).toBe('run the full test suite')
        expect(llm.calls[0]?.modelOptions).toEqual({ model: 'm', thinkingLevel: 'off' })
        expect(llm.calls[0]?.tools).toBeUndefined()
    })

    test('makes no call when the turn has no next step', async () => {
        const llm = new MockLLM()
        const text = await generatePromptSuggestion({
            llm,
            messages: turn('The token lives for 15 minutes.'),
        })
        expect(text).toBe('')
        expect(llm.calls.length).toBe(0)
    })

    test('returns nothing when the model fails', async () => {
        const llm = new MockLLM()
        llm.pushResponse(new Error('offline'))
        const text = await generatePromptSuggestion({
            llm,
            messages: turn('Want me to run the tests?'),
        })
        expect(text).toBe('')
    })
})
