import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach, beforeEach } from 'bun:test'
import React from 'react'

import { useAppStore } from '../src/app/store'
import { PlanChecklistPanel } from '../src/features/preview/components/PlanChecklistPanel'

import type { Message } from '../src/features/chat/types'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup } = await import('@testing-library/react')

const planMessage = (
    id: string,
    items: Array<[string, 'pending' | 'in_progress' | 'done']>
): Message => ({
    id,
    role: 'assistant',
    content: '',
    blocks: [
        {
            type: 'command',
            toolCallId: `call-${id}`,
            toolName: 'update_plan',
            toolInput: { items: items.map(([text, status]) => ({ text, status })) },
            status: 'success',
        },
    ],
})

// the Plan tab: the agent's update_plan checklist, no fixed phases
describe('Plan tab', () => {
    beforeEach(() => {
        useAppStore.setState({ messages: [] })
    })

    afterEach(() => {
        cleanup()
    })

    test('shows "No plan yet" when the agent made no plan', () => {
        render(<PlanChecklistPanel />)
        expect(screen.getByText('No plan yet')).not.toBeNull()
        expect(screen.queryByText('Plan')).toBeNull()
    })

    test('shows the latest update_plan list with its progress', () => {
        useAppStore.setState({
            messages: [
                planMessage('m1', [
                    ['Add limiter to POST /auth/login', 'in_progress'],
                    ['Run the auth tests', 'pending'],
                ]),
                { id: 'u2', role: 'user', content: 'also check the types' },
                planMessage('m2', [
                    ['Add limiter to POST /auth/login', 'done'],
                    ['Fix the typecheck', 'in_progress'],
                    ['Run the auth tests', 'pending'],
                ]),
            ],
        })
        const { container } = render(<PlanChecklistPanel />)

        expect(screen.getByText('Plan')).not.toBeNull()
        expect(screen.getByText('1 of 3')).not.toBeNull()
        const rows = Array.from(container.querySelectorAll('li'))
        expect(rows.map((row) => row.textContent)).toEqual([
            'Add limiter to POST /auth/login',
            'Fix the typecheck',
            'Run the auth tests',
        ])
        expect(rows.map((row) => row.getAttribute('data-state'))).toEqual([
            'done',
            'current',
            'pending',
        ])
    })

    test('a finished plan has no current step', () => {
        useAppStore.setState({
            messages: [
                planMessage('m1', [
                    ['Add limiter', 'done'],
                    ['Run the tests', 'done'],
                ]),
            ],
        })
        const { container } = render(<PlanChecklistPanel />)
        expect(screen.getByText('2 of 2')).not.toBeNull()
        const states = Array.from(container.querySelectorAll('li')).map((row) =>
            row.getAttribute('data-state')
        )
        expect(states).toEqual(['done', 'done'])
    })

    test('the first open step is current when none is in progress', () => {
        useAppStore.setState({
            messages: [
                planMessage('m1', [
                    ['Read the route', 'done'],
                    ['Add limiter', 'pending'],
                    ['Run the tests', 'pending'],
                ]),
            ],
        })
        const { container } = render(<PlanChecklistPanel />)
        const states = Array.from(container.querySelectorAll('li')).map((row) =>
            row.getAttribute('data-state')
        )
        expect(states).toEqual(['done', 'current', 'pending'])
    })
})
