import { openaiProvider } from './openai.ts'

import type { LLMProvider, Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

export const COPILOT_DEFAULT_ENDPOINT = 'https://api.individual.githubcopilot.com'

export const COPILOT_EDITOR_VERSION = 'vscode/1.106.0'
export const COPILOT_PLUGIN_VERSION = 'copilot-chat/0.35.0'
export const COPILOT_USER_AGENT = 'GitHubCopilotChat/0.35.0'
export const COPILOT_CLIENT_HEADERS: Record<string, string> = {
    'Editor-Version': COPILOT_EDITOR_VERSION,
    'Editor-Plugin-Version': COPILOT_PLUGIN_VERSION,
    'Copilot-Integration-Id': 'vscode-chat',
    'User-Agent': COPILOT_USER_AGENT,
}

/** the model of a request that names none */
export const COPILOT_FALLBACK_MODEL = 'gpt-4o'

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
        'Editor-Version': options?.editorVersion || COPILOT_EDITOR_VERSION,
        'Editor-Plugin-Version': options?.pluginVersion || COPILOT_PLUGIN_VERSION,
        'Copilot-Integration-Id': options?.integrationId || 'vscode-chat',
        'User-Agent': options?.pluginVersion
            ? `GithubCopilot/${options.pluginVersion}`
            : COPILOT_USER_AGENT,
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

            // the picked id goes out as it is: copilot's own list says what the plan runs
            const mappedOptions = {
                ...modelOptions,
                model: modelOptions?.model || COPILOT_FALLBACK_MODEL,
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
