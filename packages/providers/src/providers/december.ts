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
            const options = {
                ...modelOptions,
                extraBody: {
                    ...modelOptions?.extraBody,
                    ...(level && level !== 'off' ? { thinking_level: level } : {}),
                },
            }
            yield* underlying.stream(messages, tools, systemPrompt, options, signal)
        },
    }
}
