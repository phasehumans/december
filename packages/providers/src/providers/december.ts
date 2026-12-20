import { normalizeReasoningLevel } from '@december/shared'

import { openaiProvider } from './openai.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

/**
 * December credits in the terminal: the request goes to December's server, which runs the
 * picked Claude model on December's own key and charges the credits of the account.
 *
 * The picked model id goes out as it is. The picked reasoning level goes out unchanged in
 * `thinking_level` (the server reads it before `reasoning_effort`), so Extra high and Max
 * reach the model as they do in the cloud.
 */
export function decemberCreditsProvider(serverUrl: string, token: string): LLMProvider {
    const proxyUrl = `${serverUrl.replace(/\/+$/, '')}/api/v1/cli`
    const underlying = openaiProvider(proxyUrl, token)
    // the terminal session of the last call that named one: compaction and subagent calls
    // name none, and are charged to the same session on the Usage page (R8, G4-A)
    let session: { id: string; title?: string } | undefined
    return {
        id: 'december',
        async *stream(
            messages: Message[],
            tools?: ProviderTool[],
            systemPrompt?: string,
            modelOptions?: Record<string, any>,
            signal?: AbortSignal
        ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
            const level = normalizeReasoningLevel(modelOptions?.thinkingLevel)
            if (typeof modelOptions?.sessionId === 'string' && modelOptions.sessionId) {
                session = {
                    id: modelOptions.sessionId,
                    title:
                        typeof modelOptions.sessionTitle === 'string'
                            ? modelOptions.sessionTitle
                            : session?.id === modelOptions.sessionId
                              ? session.title
                              : undefined,
                }
            }
            const options = {
                ...modelOptions,
                extraBody: {
                    ...modelOptions?.extraBody,
                    ...(level && level !== 'off' ? { thinking_level: level } : {}),
                    ...(session
                        ? {
                              december_session: {
                                  id: session.id,
                                  ...(session.title ? { title: session.title } : {}),
                              },
                          }
                        : {}),
                },
            }
            yield* underlying.stream(messages, tools, systemPrompt, options, signal)
        },
    }
}
