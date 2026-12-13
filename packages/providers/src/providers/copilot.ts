import { openaiProvider } from './openai.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

export const COPILOT_DEFAULT_ENDPOINT = 'https://api.individual.githubcopilot.com'

export function resolveCopilotModel(model?: string): string {
    let name = (model || '').toLowerCase().trim()
    if (name.startsWith('copilot/')) {
        name = name.slice('copilot/'.length)
    }
    if (!name) {
        return 'gpt-4o'
    }
    if (name.includes('claude-3.7') || name.includes('claude-3-7')) {
        return 'claude-3.7-sonnet'
    }
    if (name.includes('claude-3.5') || name.includes('claude-3-5')) {
        return 'claude-3.5-sonnet'
    }
    if (name.includes('o3-mini') || name.includes('o3')) {
        return 'o3-mini'
    }
    if (name.includes('mini')) {
        return 'gpt-4o-mini'
    }
    if (name.includes('gemini-2') || name.includes('gemini-2.0')) {
        return 'gemini-2.0-flash'
    }
    if (name.includes('o1')) {
        return 'o1'
    }
    if (name.startsWith('gpt-4')) {
        return name
    }
    return name || 'gpt-4o'
}

export interface CopilotProviderOptions {
    endpoint?: string
    headers?: Record<string, string>
    editorVersion?: string
    pluginVersion?: string
    integrationId?: string
    customClient?: any
    getToken?: () => Promise<string | undefined>
}

export function copilotProvider(token?: string, options?: CopilotProviderOptions): LLMProvider {
    const endpoint = options?.endpoint || COPILOT_DEFAULT_ENDPOINT
    let currentToken =
        token || process.env.COPILOT_TOKEN || process.env.GITHUB_COPILOT_TOKEN || 'dummy-key'

    const copilotHeaders: Record<string, string> = {
        'Editor-Version': options?.editorVersion || 'vscode/1.95.0',
        'Editor-Plugin-Version': options?.pluginVersion || 'copilot/1.240.0',
        'Copilot-Integration-Id': options?.integrationId || 'vscode-chat',
        'User-Agent': `GithubCopilot/${options?.pluginVersion || '1.240.0'}`,
        Accept: 'application/json',
        ...(options?.headers || {}),
    }

    let underlying = openaiProvider(endpoint, currentToken, copilotHeaders, options?.customClient)

    return {
        id: 'copilot',
        async *stream(
            messages: Message[],
            tools?: ProviderTool[],
            systemPrompt?: string,
            modelOptions?: Record<string, any>,
            signal?: AbortSignal
        ): AsyncGenerator<ProviderStreamChunk, void, unknown> {
            if (options?.getToken) {
                try {
                    const freshToken = await options.getToken()
                    if (freshToken && freshToken !== currentToken) {
                        currentToken = freshToken
                        underlying = openaiProvider(
                            endpoint,
                            currentToken,
                            copilotHeaders,
                            options?.customClient
                        )
                    }
                } catch {
                    // Intentionally swallowed: fallback to currentToken if dynamic refresh fails
                }
            }

            const mappedOptions = {
                ...modelOptions,
                model: resolveCopilotModel(modelOptions?.model),
            }

            // copilot takes images only with this header (a request with a screenshot)
            const provider = messages.some((m) => m.images && m.images.length > 0)
                ? openaiProvider(
                      endpoint,
                      currentToken,
                      { ...copilotHeaders, 'Copilot-Vision-Request': 'true' },
                      options?.customClient
                  )
                : underlying

            yield* provider.stream(messages, tools, systemPrompt, mappedOptions, signal)
        },
    }
}

export class CopilotProvider implements LLMProvider {
    public id = 'copilot'
    private provider: LLMProvider

    constructor(token?: string, options?: CopilotProviderOptions) {
        this.provider = copilotProvider(token, options)
    }

    stream(
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ) {
        return this.provider.stream(messages, tools, systemPrompt, modelOptions, signal)
    }
}
