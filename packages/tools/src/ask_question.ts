import { Tool } from '@december/shared'
import { Type, Static } from '@sinclair/typebox'

const askQuestionSchema = Type.Object({
    questions: Type.Array(
        Type.Object({
            question: Type.String(),
            options: Type.Array(Type.String()),
            is_multi_select: Type.Optional(Type.Boolean()),
        })
    ),
})

export type AskQuestionInput = Static<typeof askQuestionSchema>

const NO_ANSWER =
    'The user closed the question without an answer. Do not ask it again. Go on with the choice you think is best and name it in your final message, or stop if you cannot go on without the answer.'

/**
 * The model reads text. The terminal gives the answers by question, the cloud gives text.
 * No answers at all means that the user closed the menu.
 */
const formatAnswers = (answers: unknown): string => {
    if (typeof answers === 'string') return answers.trim() || NO_ANSWER
    const entries = Object.entries((answers ?? {}) as Record<string, string | string[]>)
    if (entries.length === 0) return NO_ANSWER
    return entries
        .map(([question, answer]) => {
            const text = Array.isArray(answer) ? answer.join(', ') : answer
            return `Question: ${question}\nAnswer: ${text}`
        })
        .join('\n\n')
}

export const AskQuestionTool: Tool<AskQuestionInput> = {
    name: 'ask_question',
    description: `Use this tool to ask the user one or more multiple-choice questions. Execution is blocked until the user responds.`,
    inputSchema: askQuestionSchema,
    // the user sees one menu at a time: a second one opened next to it would replace it
    executionMode: 'sequential',
    execute: async (input, context) => {
        if (context.operations.ui?.askQuestion) {
            const asked = Array.isArray(input.questions) ? input.questions : []
            const questions = asked
                .filter((q) => typeof q?.question === 'string' && q.question.trim())
                // with no options the user types the answer
                .map((q) => ({ ...q, options: Array.isArray(q.options) ? q.options : [] }))
            if (questions.length === 0) return 'Error: "questions" needs at least one question.'

            // the chat card of this call answers with the call's id
            const answers = await context.operations.ui.askQuestion(
                questions,
                context.toolCallId ? { questionId: context.toolCallId } : undefined
            )
            return formatAnswers(answers)
        }

        return 'Error: Interactive menus are only supported in the TUI.'
    },
}
