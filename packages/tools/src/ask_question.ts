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

export const AskQuestionTool: Tool<AskQuestionInput> = {
    name: 'ask_question',
    description: `Use this tool to ask the user one or more multiple-choice questions. Execution is blocked until the user responds.`,
    inputSchema: askQuestionSchema,
    execute: async (input, context) => {
        if (context.operations.ui?.askQuestion) {
            // the chat card of this call answers with the call's id
            return await context.operations.ui.askQuestion(
                input.questions,
                context.toolCallId ? { questionId: context.toolCallId } : undefined
            )
        }

        return 'Error: Interactive menus are only supported in the TUI.'
    },
}
