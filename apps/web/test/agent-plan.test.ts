import { describe, expect, test } from 'bun:test'

import type { Message } from '@/features/chat/types'

import {
    finishesPlan,
    latestPlan,
    planItemsFromInput,
    planProgress,
} from '@/features/chat/lib/agentPlan'

const planCall = (items: Array<[string, 'pending' | 'in_progress' | 'done']>, asString = false) => {
    const input = { items: items.map(([text, status]) => ({ text, status })) }
    return {
        type: 'command' as const,
        toolCallId: `t-${Math.random()}`,
        toolName: 'update_plan',
        toolInput: asString ? JSON.stringify(input) : input,
        status: 'success' as const,
    }
}

const assistant = (id: string, blocks: Message['blocks']): Message => ({
    id,
    role: 'assistant',
    content: '',
    blocks,
})
const user = (id: string): Message => ({ id, role: 'user', content: 'go' })

describe('agent plan from update_plan', () => {
    test('reads object and string inputs, drops empty steps', () => {
        expect(
            planItemsFromInput({ items: [{ text: ' a ', status: 'done' }, { text: '' }] })
        ).toEqual([{ text: 'a', status: 'done' }])
        expect(planItemsFromInput('{"items":[{"text":"b","status":"in_progress"}]}')).toEqual([
            { text: 'b', status: 'in_progress' },
        ])
        expect(planItemsFromInput('{"items":[')).toBeNull()
        expect(planItemsFromInput({ items: [] })).toBeNull()
        expect(planItemsFromInput({ items: [{ text: 'c', status: 'weird' }] })).toEqual([
            { text: 'c', status: 'pending' },
        ])
    })

    test('the latest plan wins, failed calls are skipped', () => {
        const messages = [
            assistant('a1', [
                planCall([
                    ['one', 'in_progress'],
                    ['two', 'pending'],
                ]),
            ]),
            assistant('a2', [
                planCall(
                    [
                        ['one', 'done'],
                        ['two', 'in_progress'],
                    ],
                    true
                ),
                { ...planCall([['broken', 'done']]), status: 'error' },
            ]),
        ]
        expect(latestPlan(messages)).toEqual([
            { text: 'one', status: 'done' },
            { text: 'two', status: 'in_progress' },
        ])
        expect(latestPlan([user('u')])).toBeNull()
    })

    test('progress names the current step', () => {
        const progress = planProgress([
            { text: 'one', status: 'done' },
            { text: 'two', status: 'pending' },
            { text: 'three', status: 'pending' },
        ])
        expect(progress?.done).toBe(1)
        expect(progress?.total).toBe(3)
        expect(progress?.current?.text).toBe('two')
        expect(progress?.allDone).toBe(false)
        expect(planProgress(null)).toBeNull()
    })

    test('only the turn that takes the plan to all done finishes it', () => {
        const messages = [
            user('u1'),
            assistant('a1', [
                planCall([
                    ['one', 'in_progress'],
                    ['two', 'pending'],
                ]),
            ]),
            user('u2'),
            assistant('a2', [
                planCall([
                    ['one', 'done'],
                    ['two', 'done'],
                ]),
            ]),
            user('u3'),
            assistant('a3', [
                planCall([
                    ['one', 'done'],
                    ['two', 'done'],
                ]),
            ]),
            user('u4'),
            assistant('a4', []),
        ]
        expect(finishesPlan(messages, 1)).toBe(false)
        expect(finishesPlan(messages, 3)).toBe(true)
        // sending the same finished plan again is not a new finish
        expect(finishesPlan(messages, 5)).toBe(false)
        expect(finishesPlan(messages, 7)).toBe(false)
        expect(finishesPlan(messages, 0)).toBe(false)
    })

    test('a plan made and finished in one turn finishes it', () => {
        const messages = [
            user('u1'),
            assistant('a1', [planCall([['one', 'in_progress']]), planCall([['one', 'done']])]),
        ]
        expect(finishesPlan(messages, 1)).toBe(true)
    })
})
