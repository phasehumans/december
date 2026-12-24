import { isStopCheckMessage } from '@december/agent'

import { taskNotificationSummaries } from '../task-notifications'

import { getToolSummary } from './formatters'

import type { MessageItem } from '@december/tui'

export function convertAgentMessagesToDifferentialMessages(messages: any[]): MessageItem[] {
    const result: MessageItem[] = []
    if (!messages || !Array.isArray(messages)) return result

    for (const msg of messages) {
        if (!msg || msg.role === 'system') continue

        if (
            msg.role === 'user' &&
            typeof msg.content === 'string' &&
            msg.content.startsWith('<task-notification>')
        ) {
            // background task notes are context for the model, not prompts the user typed.
            // One message can hold the notes of several tasks that ended close together
            const summaries = taskNotificationSummaries(msg.content)
            if (summaries.length === 0) summaries.push('Background task finished.')
            for (const summary of summaries) {
                result.push({ role: 'task_notice', content: summary, tone: 'muted' })
            }
            continue
        }

        // a stop check of December wrote it (#699), not the user
        if (msg.role === 'user' && isStopCheckMessage(msg.content)) continue

        if (msg.role === 'user') {
            let userText = msg.displayText || msg.content || ''
            if (
                !msg.displayText &&
                typeof userText === 'string' &&
                userText.startsWith('[Skill Invocation: /')
            ) {
                const match = userText.match(/^\[Skill Invocation: (\/[^\]]+)\]/)
                if (match) {
                    userText = match[1]
                }
            }
            result.push({
                role: 'user',
                content: typeof userText === 'string' ? userText : JSON.stringify(userText),
            })
        } else if (msg.role === 'assistant') {
            if (msg.thinking) {
                result.push({
                    role: 'thinking',
                    content: msg.thinking,
                    isStreaming: false,
                })
            }

            if (msg.toolCalls && Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
                for (const tc of msg.toolCalls) {
                    const toolMsg = messages.find(
                        (m: any) => m && m.role === 'tool' && m.toolCallId === tc.id
                    )
                    const inputStr =
                        typeof tc.input === 'string' ? tc.input : JSON.stringify(tc.input || {})
                    const hasError =
                        toolMsg &&
                        (toolMsg.isError === true ||
                            toolMsg.content?.startsWith('Error executing tool:') ||
                            toolMsg.content?.startsWith('Tool execution blocked:') ||
                            (toolMsg.content?.startsWith('Tool ') &&
                                toolMsg.content?.endsWith(' not found.')))
                    result.push({
                        role: 'tool',
                        toolCall: {
                            id: tc.id,
                            name: tc.name,
                            input: tc.input,
                            command: getToolSummary(tc.name, inputStr),
                            status: hasError ? 'error' : 'success',
                            output: toolMsg?.content || '',
                        },
                    })
                }
            }

            if (msg.errorMessage) {
                result.push({
                    role: 'error',
                    content: msg.errorMessage,
                })
            } else if (msg.content) {
                const text =
                    typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content)
                result.push({
                    role: 'assistant',
                    // #622: an answer send now cut off shows as it did live
                    content: msg.interrupted ? `${text}\n\nInterrupted` : text,
                })
            }
        }
    }

    return result
}
