import {
    openaiProvider,
    anthropicProvider,
    geminiProvider,
    openrouterProvider,
    copilotProvider,
    antigravityProvider,
    codexResponsesProvider,
    getDynamicEndpoint,
    watsonxProvider,
    ollamaProvider,
    decemberCreditsProvider,
    bedrockProvider,
    azureProvider,
    cloudflareProvider,
    vertexProvider,
    customProvider,
} from '@december/providers'

import { resolveSubscriptionToken } from '../auth/subscriptions/subscription-manager'

import { getDecemberServerUrl } from './december-credits'

import type { SubscriptionTokenBundle } from '../auth/subscriptions/types'

export interface InstantiateProviderOptions {
    authMethod?: 'byok' | 'december' | 'env' | 'subscription'
    subscription?: SubscriptionTokenBundle
    headers?: Record<string, string>
    baseURL?: string
}

function withProviderId(provider: any, id: string): any {
    return typeof provider === 'object' && provider !== null ? { ...provider, id } : provider
}

export function instantiateProvider(
    provider: string,
    apiKey: string,
    options?: InstantiateProviderOptions
): any {
    const normalized = (provider || '').toLowerCase().trim()
    switch (normalized) {
        case 'copilot':
        case 'github_copilot':
        case 'github': {
            const endpoint = options?.baseURL || options?.subscription?.endpoint
            const subscription = options?.subscription
            const getToken = subscription
                ? async () => {
                      try {
                          const refreshed = await resolveSubscriptionToken('copilot', subscription)
                          if (refreshed?.accessToken) {
                              subscription.accessToken = refreshed.accessToken
                              subscription.expiresAt = refreshed.expiresAt
                              subscription.endpoint = refreshed.endpoint
                              return refreshed.accessToken
                          }
                      } catch {
                          // Intentionally swallowed: fallback to current token if dynamic refresh fails
                      }
                      return subscription.accessToken
                  }
                : undefined

            return copilotProvider(apiKey, {
                endpoint,
                headers: options?.headers,
                getToken,
            })
        }
        case 'codex':
        case 'chatgpt': {
            if (options?.authMethod === 'subscription' || options?.subscription) {
                const endpoint = options?.baseURL || options?.subscription?.endpoint
                const accountId = options?.subscription?.extra?.accountId
                return codexResponsesProvider(apiKey, {
                    endpoint,
                    accountId,
                    headers: options?.headers,
                })
            }
            if (options?.baseURL || options?.headers) {
                return openaiProvider(options?.baseURL, apiKey, options?.headers)
            }
            return openaiProvider(undefined, apiKey)
        }
        case 'openai': {
            if (options?.baseURL || options?.headers) {
                return openaiProvider(options?.baseURL, apiKey, options?.headers)
            }
            return openaiProvider(undefined, apiKey)
        }
        case 'antigravity': {
            const subscription = options?.subscription
            const getToken = subscription
                ? async () => {
                      try {
                          const refreshed = await resolveSubscriptionToken('gemini', subscription)
                          if (refreshed?.accessToken) {
                              subscription.accessToken = refreshed.accessToken
                              subscription.expiresAt = refreshed.expiresAt
                              subscription.endpoint = refreshed.endpoint
                              return refreshed.accessToken
                          }
                      } catch {
                          // Intentionally swallowed: fallback to current token if dynamic refresh fails
                      }
                      return subscription.accessToken
                  }
                : undefined

            return antigravityProvider(apiKey, {
                endpoint: options?.baseURL,
                headers: options?.headers,
                getToken,
            })
        }
        case 'claude':
        case 'anthropic': {
            if (options?.authMethod === 'subscription' || options?.subscription) {
                const endpoint = options?.baseURL || options?.subscription?.endpoint
                return anthropicProvider(endpoint, apiKey, {
                    ...options?.headers,
                    'anthropic-beta': 'claude-code-20250219,oauth-2024-06-20',
                })
            }
            if (options?.baseURL || options?.headers) {
                return anthropicProvider(options?.baseURL, apiKey, options?.headers)
            }
            return anthropicProvider(undefined, apiKey)
        }
        case 'gemini':
        case 'google': {
            if (options?.authMethod === 'subscription' || options?.subscription) {
                const endpoint = options?.baseURL || options?.subscription?.endpoint
                const subscription = options?.subscription
                const getToken = subscription
                    ? async () => {
                          try {
                              const refreshed = await resolveSubscriptionToken(
                                  'gemini',
                                  subscription
                              )
                              if (refreshed?.accessToken) {
                                  subscription.accessToken = refreshed.accessToken
                                  subscription.expiresAt = refreshed.expiresAt
                                  subscription.endpoint = refreshed.endpoint
                                  return refreshed.accessToken
                              }
                          } catch {
                              // Intentionally swallowed: fallback to current token if dynamic refresh fails
                          }
                          return subscription.accessToken
                      }
                    : undefined

                return antigravityProvider(apiKey, {
                    endpoint,
                    headers: options?.headers,
                    getToken,
                })
            }
            return geminiProvider(apiKey)
        }
        case 'openrouter':
            return openrouterProvider(apiKey)
        case 'kimi':
            return withProviderId(anthropicProvider('https://api.kimi.com/coding', apiKey), 'kimi')
        case 'minimax-coding-plan':
        case 'minimax-cn-coding-plan':
            return withProviderId(
                anthropicProvider(
                    normalized === 'minimax-cn-coding-plan'
                        ? 'https://api.minimax.cn/anthropic'
                        : 'https://api.minimax.io/anthropic',
                    apiKey
                ),
                'minimax-coding-plan'
            )
        case 'bedrock':
        case 'amazon-bedrock':
            return bedrockProvider(apiKey)
        case 'azure':
            return azureProvider(apiKey)
        case 'cloudflare':
        case 'cloudflare-workers-ai':
        case 'cloudflare-ai-gateway':
            return cloudflareProvider(apiKey)
        case 'vertex':
        case 'google-vertex':
            return vertexProvider(apiKey)
        case 'custom':
            return customProvider(apiKey, { guarded: false })
        case 'thinkingmachines':
        case 'tinker':
        case 'inkling':
            return withProviderId(
                anthropicProvider(
                    'https://tinker.thinkingmachines.dev/services/tinker-prod/anthropic/api',
                    apiKey,
                    { 'anthropic-beta': 'oauth-2024-11-18' }
                ),
                'thinkingmachines'
            )
        case 'watsonx':
            return watsonxProvider(apiKey, options?.baseURL)
        case 'ollama':
            return ollamaProvider(options?.baseURL, apiKey)
        case 'amazon-q':
        case 'amazonq':
        case 'aws':
        case 'codewhisperer': {
            const endpoint =
                options?.baseURL ||
                options?.subscription?.endpoint ||
                'https://q.us-east-1.amazonaws.com'
            return withProviderId(
                openaiProvider(endpoint, apiKey, {
                    ...options?.headers,
                    Authorization: `Bearer ${apiKey}`,
                }),
                'amazon-q'
            )
        }
        default: {
            const dynamicEndpoint = getDynamicEndpoint(normalized)
            if (dynamicEndpoint) {
                const headers =
                    dynamicEndpoint.defaultHeaders || options?.headers
                        ? { ...dynamicEndpoint.defaultHeaders, ...options?.headers }
                        : undefined
                const baseURL = options?.baseURL || dynamicEndpoint.baseURL
                const resolvedApiKey =
                    apiKey ||
                    (dynamicEndpoint.envVar ? process.env[dynamicEndpoint.envVar] : undefined)

                return withProviderId(
                    headers !== undefined
                        ? openaiProvider(baseURL, resolvedApiKey, headers)
                        : openaiProvider(baseURL, resolvedApiKey),
                    normalized
                )
            }

            // December credits: December's server runs the picked Claude model
            return decemberCreditsProvider(getDecemberServerUrl(), apiKey)
        }
    }
}
