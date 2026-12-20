import { readFailure } from '@december/providers'

import type { ReconciledCliMessage } from './cli.types'
import type { Message, ProviderTool } from '@december/providers'

/**
 * A failed model call on December credits, as the terminal gets it: the real http status
 * and the provider's own sentence. A failure of December's own key (bad key, no balance,
 * refused) is not the user's to fix, so it goes out as 502 and never as 401 or 402.
 */
export function readCreditsFailure(data: { error: unknown; model?: string }): {
    status: number
    code: string
    message: string
} {
    const { error, model } = data
    const failure = readFailure(error, { provider: 'anthropic', providerName: 'Anthropic', model })
    switch (failure.kind) {
        case 'bad_key':
        case 'forbidden':
        case 'no_balance':
            return {
                status: 502,
                code: 'december_key_failed',
                message:
                    'December could not run the model. This is a problem at December, not with your account.',
            }
        case 'rate_limit':
            return { status: 429, code: 'rate_limit_error', message: failure.said }
        case 'busy':
            return { status: 503, code: 'overloaded_error', message: failure.said }
        case 'timeout':
            return { status: 504, code: 'timeout', message: failure.said }
        case 'retired':
        case 'model_not_found':
        case 'off_plan':
        case 'not_chat':
            return { status: 404, code: 'model_not_found', message: failure.said }
        case 'too_long':
        case 'bad_request':
        case 'no_tools':
            return { status: 400, code: 'invalid_request_error', message: failure.said }
        default:
            return {
                status: failure.status && failure.status >= 400 ? failure.status : 500,
                code: 'server_error',
                message: failure.said || 'Error communicating with model provider',
            }
    }
}

export function generateCliSessionName(): string {
    return `cli-session-${Date.now()}`
}

/**
 * The terminal session a credits call belongs to (R8): the CLI sends its session id and
 * title, so the Usage page shows one row for the session, not one per call. Ids and titles
 * are cut to a safe size; anything else reads as no session.
 */
export const readCliSession = (body: any): { id: string; title?: string } | null => {
    const raw = body?.december_session
    const id = typeof raw?.id === 'string' ? raw.id.trim().slice(0, 100) : ''
    if (!id) return null
    const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 120) : ''
    return title ? { id, title } : { id }
}

export function parseOpenAiChatRequest(body: any): {
    systemPrompt?: string
    messages: Message[]
    tools?: ProviderTool[]
    modelOptions: Record<string, any>
} {
    const systemMsgs: string[] = []
    const messages: Message[] = []

    if (Array.isArray(body?.messages)) {
        for (const m of body.messages) {
            if (m.role === 'system') {
                if (typeof m.content === 'string') {
                    systemMsgs.push(m.content)
                }
            } else if (m.role === 'tool') {
                messages.push({
                    role: 'tool',
                    content:
                        typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
                    toolCallId: m.tool_call_id,
                })
            } else if (m.role === 'assistant') {
                const toolCalls = Array.isArray(m.tool_calls)
                    ? m.tool_calls.map((tc: any) => ({
                          id: tc.id,
                          name: tc.function?.name || '',
                          input:
                              typeof tc.function?.arguments === 'string'
                                  ? tc.function.arguments
                                  : JSON.stringify(tc.function?.arguments || {}),
                      }))
                    : undefined
                messages.push({
                    role: 'assistant',
                    content: m.content || '',
                    toolCalls,
                })
            } else {
                messages.push({
                    role: 'user',
                    content:
                        typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
                })
            }
        }
    }

    const tools: ProviderTool[] | undefined = Array.isArray(body?.tools)
        ? body.tools.map((t: any) => ({
              name: t.function?.name || t.name,
              description: t.function?.description || t.description,
              inputSchema: t.function?.parameters || t.inputSchema || {},
          }))
        : undefined

    const systemPrompt = systemMsgs.length > 0 ? systemMsgs.join('\n\n') : undefined

    const modelOptions: Record<string, any> = {
        model: body?.model,
        temperature: body?.temperature,
        max_tokens: body?.max_tokens,
        thinkingLevel: body?.thinking_level || body?.reasoning_effort,
    }

    return { systemPrompt, messages, tools, modelOptions }
}

export function reconcileCliMessages(messages?: any[]): ReconciledCliMessage[] {
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
        return []
    }

    const reconciled: ReconciledCliMessage[] = []
    let sequence = 0

    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]
        if (!msg) continue

        const role = (msg.role || '').toLowerCase()

        if (role === 'system') {
            reconciled.push({
                role: 'SYSTEM',
                content:
                    typeof msg.content === 'string'
                        ? msg.content
                        : JSON.stringify(msg.content ?? ''),
                sequence: sequence++,
            })
        } else if (role === 'user') {
            reconciled.push({
                role: 'USER',
                content:
                    typeof msg.content === 'string'
                        ? msg.content
                        : JSON.stringify(msg.content ?? ''),
                sequence: sequence++,
            })
        } else if (role === 'assistant') {
            let blocks: any[] = []

            if (Array.isArray(msg.blocks) && msg.blocks.length > 0) {
                blocks = msg.blocks
            } else {
                if (msg.thoughts) {
                    blocks.push({
                        type: 'thinking',
                        content: msg.thoughts,
                    })
                }

                if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
                    for (const tc of msg.toolCalls) {
                        const toolMsg = messages.find(
                            (m: any) =>
                                (m.role || '').toLowerCase() === 'tool' && m.toolCallId === tc.id
                        )
                        const output = toolMsg?.content || ''
                        const hasError =
                            Boolean(toolMsg?.isError) ||
                            Boolean(toolMsg?.error) ||
                            output.startsWith('Tool execution failed:') ||
                            output.startsWith('Error executing tool:') ||
                            output.startsWith('Tool execution blocked:')

                        let toolInput = tc.input
                        if (typeof toolInput === 'string') {
                            try {
                                toolInput = JSON.parse(toolInput)
                            } catch {
                                // Keep string as toolInput
                            }
                        }

                        blocks.push({
                            type: 'command',
                            toolCallId: tc.id,
                            toolName: tc.name,
                            toolInput,
                            status: hasError ? 'error' : 'success',
                            output,
                        })
                    }
                }

                if (msg.errorMessage) {
                    blocks.push({
                        type: 'error',
                        error: msg.errorMessage,
                    })
                } else if (msg.content && typeof msg.content === 'string' && msg.content.trim()) {
                    blocks.push({
                        type: 'text',
                        content: msg.content,
                    })
                }
            }

            reconciled.push({
                role: 'ASSISTANT',
                content: typeof msg.content === 'string' ? msg.content : '',
                blocks: blocks.length > 0 ? blocks : undefined,
                sequence: sequence++,
            })
        }
        // Standalone 'tool' messages are incorporated into the assistant message blocks above
    }

    return reconciled
}
