import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach, mock } from 'bun:test'
import React from 'react'

import { InteractiveQuestionCard } from '../src/features/chat/components/InteractiveQuestionCard'
import { sessionAPI } from '../src/features/sessions/api/session'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')

describe('Web Interactive ask_question Component (Ticket #590 - Seam 3)', () => {
    afterEach(() => {
        cleanup()
    })

    test('renders question and selectable options with recommended badge', () => {
        const questions = [
            {
                question: 'Which database should the migration target?',
                options: ['(Recommended) PostgreSQL', 'SQLite', 'MySQL'],
                is_multi_select: false,
            },
        ]

        render(
            <InteractiveQuestionCard
                sessionId="sess-test-qa"
                questionId="qid-1"
                questions={questions}
            />
        )

        expect(screen.getByText('Which database should the migration target?')).not.toBeNull()
        expect(screen.getByText('PostgreSQL')).not.toBeNull()
        expect(screen.getByText('SQLite')).not.toBeNull()
        expect(screen.getByText('MySQL')).not.toBeNull()
        expect(screen.getByText('Recommended')).not.toBeNull()
    })

    test('submits single choice and triggers onAnswerSubmitted callback and api call', async () => {
        sessionAPI.submitQuestionAnswer = mock(async () => ({ success: true }))
        const onSubmitted = mock()

        const questions = [
            {
                question: 'Choose test runner',
                options: ['Vitest', 'Jest', 'Bun Test'],
                is_multi_select: false,
            },
        ]

        render(
            <InteractiveQuestionCard
                sessionId="sess-single"
                questionId="qid-single"
                questions={questions}
                onAnswerSubmitted={onSubmitted}
            />
        )

        const optionBtn = screen.getByRole('button', { name: /Vitest/i })
        fireEvent.click(optionBtn)

        await waitFor(() => {
            expect(sessionAPI.submitQuestionAnswer).toHaveBeenCalledWith({
                sessionId: 'sess-single',
                questionId: 'qid-single',
                answer: 'Vitest',
            })
            expect(onSubmitted).toHaveBeenCalledWith('Vitest')
            // answered: the options fold into one line with the answer
            expect(screen.queryByRole('button', { name: /Jest/i })).toBeNull()
            expect(screen.getByText('Vitest')).not.toBeNull()
        })
    })

    test('C2: a refused answer keeps the options and says so; the next try works', async () => {
        let refuse = true
        sessionAPI.submitQuestionAnswer = mock(async () => {
            if (refuse) throw new Error('Session is not waiting for an answer')
            return { success: true }
        })
        const onSubmitted = mock()
        render(
            <InteractiveQuestionCard
                sessionId="sess-refused"
                questionId="qid-refused"
                questions={[
                    {
                        question: 'Choose test runner',
                        options: ['Vitest', 'Jest'],
                        is_multi_select: false,
                    },
                ]}
                onAnswerSubmitted={onSubmitted}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: /Jest/i }))
        expect((await screen.findByRole('alert')).textContent).toBe(
            'Could not send the answer. Try again.'
        )
        // not answered: the options are there, on, and none is picked
        expect(onSubmitted).not.toHaveBeenCalled()
        const jest = screen.getByRole('button', { name: /Jest/i }) as HTMLButtonElement
        expect(jest.disabled).toBe(false)
        expect(jest.getAttribute('aria-pressed')).toBe('false')
        expect(screen.getByRole('button', { name: /Vitest/i })).not.toBeNull()

        refuse = false
        fireEvent.click(jest)
        await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith('Jest'))
        expect(screen.queryByRole('alert')).toBeNull()
        expect(screen.queryByRole('button', { name: /Vitest/i })).toBeNull()
    })

    test('C3: a long option wraps (no one-line cut)', () => {
        const long =
            'The page they asked for, but only when the link is on our own domain; in all other cases the dashboard'
        render(
            <InteractiveQuestionCard
                sessionId="sess-long"
                questionId="qid-long"
                questions={[{ question: 'Where?', options: [long], is_multi_select: false }]}
            />
        )
        expect(screen.getByText(long).className).not.toContain('truncate')
    })

    test('supports multi-select with submit button', async () => {
        sessionAPI.submitQuestionAnswer = mock(async () => ({ success: true }))
        const onSubmitted = mock()

        const questions = [
            {
                question: 'Select cloud providers to support:',
                options: ['AWS', 'GCP', 'Azure'],
                is_multi_select: true,
            },
        ]

        render(
            <InteractiveQuestionCard
                sessionId="sess-multi"
                questionId="qid-multi"
                questions={questions}
                onAnswerSubmitted={onSubmitted}
            />
        )

        // Select AWS and Azure
        fireEvent.click(screen.getByRole('button', { name: /AWS/i }))
        fireEvent.click(screen.getByRole('button', { name: /Azure/i }))

        const submitBtn = screen.getByRole('button', { name: /^Submit$/i })
        fireEvent.click(submitBtn)

        await waitFor(() => {
            expect(sessionAPI.submitQuestionAnswer).toHaveBeenCalledWith({
                sessionId: 'sess-multi',
                questionId: 'qid-multi',
                answer: ['AWS', 'Azure'],
            })
            expect(onSubmitted).toHaveBeenCalledWith(['AWS', 'Azure'])
        })
    })

    test('renders already answered state when initialAnswer is provided', () => {
        const questions = [
            {
                question: 'Which architecture pattern?',
                options: ['Microservices', 'Monolith'],
            },
        ]

        render(
            <InteractiveQuestionCard
                sessionId="sess-done"
                questionId="qid-done"
                questions={questions}
                initialAnswer="Monolith"
                disabled={true}
            />
        )

        expect(screen.getByText('Monolith')).not.toBeNull()
        expect(screen.queryByRole('button', { name: /Microservices/i })).toBeNull()
    })
})
