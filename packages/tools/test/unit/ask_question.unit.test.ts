import { describe, expect, test, mock } from 'bun:test'

import { AskQuestionTool } from '../../src/ask_question'
import { createMockContext } from '../mock-context'

describe('AskQuestionTool (Unit)', () => {
    test('should ask question successfully when ui operations are available', async () => {
        const context = createMockContext()
        context.operations.ui.askQuestion = mock(async () => 'Option A')

        const result = await AskQuestionTool.execute(
            { questions: [{ question: 'Q1', options: ['A', 'B'] }] },
            context
        )

        expect(context.operations.ui.askQuestion).toHaveBeenCalledWith(
            [{ question: 'Q1', options: ['A', 'B'] }],
            undefined
        )
        expect(result).toBe('Option A')
    })

    test('passes the id of the call, so the chat card answers this question', async () => {
        const context = { ...createMockContext(), toolCallId: 'call-7' }
        context.operations.ui.askQuestion = mock(async () => 'B')

        await AskQuestionTool.execute(
            { questions: [{ question: 'Q1', options: ['A', 'B'] }] },
            context
        )

        expect(context.operations.ui.askQuestion).toHaveBeenCalledWith(
            [{ question: 'Q1', options: ['A', 'B'] }],
            { questionId: 'call-7' }
        )
    })

    // #706: the terminal gives the answers as an object, and the model reads only text
    test('the answers of the terminal become text', async () => {
        const context = createMockContext()
        context.operations.ui.askQuestion = mock(async () => ({
            'Which database?': 'SQLite',
            'Which platforms?': ['Web', 'CLI'],
        })) as any
        const result = await AskQuestionTool.execute(
            {
                questions: [
                    { question: 'Which database?', options: ['SQLite', 'Redis'] },
                    {
                        question: 'Which platforms?',
                        options: ['Web', 'CLI', 'Server'],
                        is_multi_select: true,
                    },
                ],
            },
            context
        )
        expect(result).toBe(
            'Question: Which database?\nAnswer: SQLite\n\nQuestion: Which platforms?\nAnswer: Web, CLI'
        )
    })

    test('a menu closed with no answer says so', async () => {
        const context = createMockContext()
        for (const none of [{}, '', undefined]) {
            context.operations.ui.askQuestion = mock(async () => none) as any
            const result = await AskQuestionTool.execute(
                { questions: [{ question: 'Q1', options: ['A'] }] },
                context
            )
            expect(result).toStartWith('The user closed the question without an answer.')
        }
    })

    test('a call with no question is an error, and missing options are no crash', async () => {
        const context = createMockContext()
        const ask = mock(async () => 'typed')
        context.operations.ui.askQuestion = ask
        expect(await AskQuestionTool.execute({ questions: [] }, context)).toStartWith('Error:')
        expect(await AskQuestionTool.execute({} as any, context)).toStartWith('Error:')
        expect(ask).not.toHaveBeenCalled()

        await AskQuestionTool.execute({ questions: [{ question: 'Name?' }] } as any, context)
        expect(ask).toHaveBeenCalledWith([{ question: 'Name?', options: [] }], undefined)
    })

    test('two calls in one step run one after the other', () => {
        expect(AskQuestionTool.executionMode).toBe('sequential')
    })

    test('should return error string if interactive ui is unsupported in environment', async () => {
        const context = createMockContext()
        delete context.operations.ui.askQuestion

        const result = await AskQuestionTool.execute(
            { questions: [{ question: 'Q1', options: ['A', 'B'] }] },
            context
        )

        expect(result).toBe('Error: Interactive menus are only supported in the TUI.')
    })
})
