import { openAIReasoningEffort, requestReasoningEffort } from './openai.ts'
import {
    buildResponsesInput,
    responsesEventChunks,
    responsesFunctionTools,
} from './responses-shared.ts'

import type { ResponsesToolCalls } from './responses-shared.ts'
import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

export const CODEX_DEFAULT_ENDPOINT = 'https://chatgpt.com/backend-api'

/** the model of a request that names none */
export const CODEX_FALLBACK_MODEL = 'gpt-5.6-sol'

export function extractChatGPTAccountId(token: string): string | undefined {
    try {
        const parts = token.split('.')
        const payloadPart = parts[1]
        if (parts.length === 3 && payloadPart) {
            const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf-8'))
            return payload['https://api.openai.com/auth']?.chatgpt_account_id
        }
    } catch {
        // Intentionally swallowed: token is not a valid base64url JWT
    }
    return undefined
}

export interface CodexProviderOptions {
    endpoint?: string
    accountId?: string
    headers?: Record<string, string>
    fetchFn?: typeof fetch
}

export function codexResponsesProvider(
    token?: string,
    options?: CodexProviderOptions
): LLMProvider {
    const rawEndpoint = options?.endpoint || CODEX_DEFAULT_ENDPOINT
    const endpoint = rawEndpoint.replace(/\/+$/, '')
    const targetUrl = endpoint.endsWith('/codex/responses')
        ? endpoint
        : endpoint.endsWith('/codex')
          ? `${endpoint}/responses`
          : `${endpoint}/codex/responses`

    const bearerToken =
        token ||
        process.env.OPENAI_OAUTH_TOKEN ||
        process.env.CODEX_TOKEN ||
        process.env.OPENAI_CODEX_TOKEN ||
        'dummy-token'

    const accountId = options?.accountId || extractChatGPTAccountId(bearerToken)
    const fetchFn = options?.fetchFn || fetch

    return {
        id: 'codex',
        async *stream(
            messages: Message[],
            tools?: ProviderTool[],
            systemPrompt?: string,
            modelOptions?: Record<string, any>,
            signal?: AbortSignal
        ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
            // the picked id goes out as it is: the plan's answer says if it can run it
            const resolvedModel: string = modelOptions?.model || CODEX_FALLBACK_MODEL
            const resolvedSystemPrompt =
                systemPrompt || (messages[0]?.role === 'system' ? messages[0].content : undefined)

            const input = buildResponsesInput(messages, { systemPrompt: resolvedSystemPrompt })

            const requestBody: any = {
                model: resolvedModel,
                store: false,
                stream: true,
                instructions: resolvedSystemPrompt || 'You are a helpful assistant.',
                input,
            }

            const functionTools = responsesFunctionTools(tools)
            if (functionTools) {
                requestBody.tools = functionTools
            }

            // the picked level goes out as it is. With the model's own levels known, xhigh and
            // max go too; without them the effort is one of low, medium and high
            const effort = Array.isArray(modelOptions?.reasoningLevels)
                ? requestReasoningEffort({
                      thinkingLevel: modelOptions?.thinkingLevel,
                      reasoningLevels: modelOptions.reasoningLevels,
                  })
                : openAIReasoningEffort(modelOptions?.thinkingLevel)
            if (effort) {
                requestBody.reasoning = { effort, summary: 'auto' }
            }

            const headers: Record<string, string> = {
                Authorization: `Bearer ${bearerToken}`,
                'OpenAI-Beta': 'responses=experimental',
                accept: 'text/event-stream',
                'content-type': 'application/json',
                originator: 'december',
                'User-Agent': 'december-cli/0.3.22',
                ...(options?.headers || {}),
            }

            if (accountId) {
                headers['chatgpt-account-id'] = accountId
            }

            const response = await fetchFn(targetUrl, {
                method: 'POST',
                headers,
                body: JSON.stringify(requestBody),
                signal,
            })

            if (!response.ok) {
                const errorText = await response.text().catch(() => '')
                let errorMessage = `Codex request failed with status ${response.status}: ${response.statusText}`
                try {
                    const errorJson = JSON.parse(errorText)
                    if (errorJson.error?.message) {
                        errorMessage = errorJson.error.message
                        if (errorJson.error.plan_type) {
                            errorMessage += ` (plan: ${errorJson.error.plan_type})`
                        }
                        if (errorJson.error.resets_in_seconds) {
                            const hours = Math.ceil(errorJson.error.resets_in_seconds / 3600)
                            errorMessage += ` - resets in approx ${hours}h`
                        }
                    } else if (errorJson.detail) {
                        errorMessage = errorJson.detail
                    }
                } catch {
                    // Intentionally swallowed: fallback to formatted raw error message
                }
                throw new Error(errorMessage)
            }

            if (!response.body) {
                throw new Error('Codex response has no body')
            }

            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            let buffer = ''

            const activeToolCalls: ResponsesToolCalls = new Map()

            try {
                while (true) {
                    const { done, value } = await reader.read()
                    if (done) break

                    buffer += decoder.decode(value, { stream: true })
                    const lines = buffer.split('\n')
                    buffer = lines.pop() || ''

                    for (const line of lines) {
                        const trimmed = line.trim()
                        if (!trimmed.startsWith('data:')) continue

                        const dataStr = trimmed.slice(5).trim()
                        if (dataStr === '[DONE]') return

                        let event: any
                        try {
                            event = JSON.parse(dataStr)
                        } catch {
                            // Intentionally swallowed: ignore unparseable SSE line
                            continue
                        }

                        if (!event || !event.type) continue

                        yield* responsesEventChunks(event, activeToolCalls)
                    }
                }
            } finally {
                reader.releaseLock()
            }
        },
    }
}

export class CodexProvider implements LLMProvider {
    public id = 'codex'
    private provider: LLMProvider

    constructor(token?: string, options?: CodexProviderOptions) {
        this.provider = codexResponsesProvider(token, options)
    }

    stream(
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
        return this.provider.stream(messages, tools, systemPrompt, modelOptions, signal)
    }
}
