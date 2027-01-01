import { describe, expect, it } from 'bun:test'

import { Agent } from '../../src/agent'
import { getAdaptiveThinkingLevel, runAgentLoop } from '../../src/agent-loop'
import { MockLLM } from '../mock-provider'

const prompt = [{ role: 'user' as const, content: 'refactor the parser' }]

/** one run: the status texts, the TurnStart status and the level sent to the model */
const runAt = async (thinkingLevel: any, model = 'claude-sonnet-5-5') => {
    const llm = new MockLLM()
    llm.pushResponse([{ type: 'text', text: 'done' }])
    const agent = new Agent({
        llm,
        tools: [],
        operations: {} as any,
        modelOptions: { model },
        thinkingLevel,
    })
    const events: any[] = []
    for await (const event of runAgentLoop(agent, 'refactor the parser')) events.push(event)
    return {
        turnStatus: events.find((e) => e.type === 'TurnStart')?.initialStatus,
        firstStatus: events.find((e) => e.type === 'AgentStatus' && e.message)?.message,
        sentLevel: llm.calls[0]?.modelOptions?.thinkingLevel,
    }
}

describe('getAdaptiveThinkingLevel: the level of a turn', () => {
    it('keeps each pickable level as it is', () => {
        for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
            expect(getAdaptiveThinkingLevel(prompt, level)).toBe(level as any)
        }
    })

    it('reads the old cli speeds as levels: fast is low, deep is high', () => {
        expect(getAdaptiveThinkingLevel(prompt, 'fast')).toBe('low')
        expect(getAdaptiveThinkingLevel(prompt, 'deep')).toBe('high')
    })

    it('runs at low when no level is given or the level is not a level', () => {
        for (const level of [undefined, '', 'turbo', 'minimal', 'MEDIUM']) {
            expect(getAdaptiveThinkingLevel(prompt, level)).toBe('low')
        }
    })

    it('keeps off as off', () => {
        expect(getAdaptiveThinkingLevel(prompt, 'off')).toBe('off')
    })

    it('runs a message that starts with "/" at the level the user picked', () => {
        for (const level of ['low', 'high', 'max'] as const) {
            expect(getAdaptiveThinkingLevel([{ role: 'user', content: '/review' }], level)).toBe(
                level
            )
        }
    })
})

describe('the status text of a turn, by level', () => {
    for (const level of ['medium', 'high', 'xhigh', 'max']) {
        it(`reads "Thinking..." at ${level}`, async () => {
            const { turnStatus, firstStatus, sentLevel } = await runAt(level)
            expect(turnStatus).toBe('Thinking...')
            expect(firstStatus).toBe('Thinking...')
            expect(sentLevel).toBe(level)
        })
    }

    for (const level of ['low', 'off']) {
        it(`reads "Working..." at ${level}`, async () => {
            const { turnStatus, firstStatus, sentLevel } = await runAt(level)
            expect(turnStatus).toBe('Working...')
            expect(firstStatus).toBe('Working...')
            expect(sentLevel).toBe(level)
        })
    }

    it('reads "Thinking..." at the old deep (high) and "Working..." at the old fast (low)', async () => {
        const deep = await runAt('deep')
        expect(deep.turnStatus).toBe('Thinking...')
        expect(deep.sentLevel).toBe('high')
        const fast = await runAt('fast')
        expect(fast.turnStatus).toBe('Working...')
        expect(fast.sentLevel).toBe('low')
    })

    it('reads "Working..." and sends off on a model with no reasoning, even at max', async () => {
        const { turnStatus, firstStatus, sentLevel } = await runAt('max', 'claude-3-5-sonnet')
        expect(turnStatus).toBe('Working...')
        expect(firstStatus).toBe('Working...')
        expect(sentLevel).toBe('off')
    })

    it('sends each level to Opus, Sonnet and Haiku 5.5 as it is', async () => {
        for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
            for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
                expect((await runAt(level, model)).sentLevel).toBe(level)
            }
        }
    })
})
