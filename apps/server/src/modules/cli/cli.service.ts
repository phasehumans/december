import { DEFAULT_WALLET_MODEL, creditModelRecords, readUsageTokens } from '@december/shared'

import { AppError } from '../../shared/appError'
import { usageService } from '../usage/usage.service'

import { cliDispatcher } from './cli.dispatcher'
import { parseOpenAiChatRequest, readCreditsFailure } from './cli.utils'

import type { CreditModelList, VerifyWalletBalance, ProxyChatCompletions } from './cli.types'

const verifyWalletBalance = async (data: VerifyWalletBalance) => {
    const { userId } = data
    return usageService.hasMinimumBalance({ userId })
}

const proxyChatCompletions = async (data: ProxyChatCompletions) => {
    const { userId, body, res } = data
    const requestedModel = body.model || DEFAULT_WALLET_MODEL

    const { provider, model } = cliDispatcher.resolveServerProvider(requestedModel)
    const { systemPrompt, messages, tools, modelOptions } = parseOpenAiChatRequest(body)
    modelOptions.model = model

    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')

    const responseId = `chatcmpl-${Date.now()}-${Math.random().toString(36).substring(7)}`
    const timestamp = Math.floor(Date.now() / 1000)
    const toolCallIndexMap = new Map<string, number>()
    let hasToolCalls = false
    let usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null =
        null
    // Anthropic counts the prompt cache apart from the prompt tokens, at its own rates
    let cacheWriteTokens = 0
    let cacheReadTokens = 0

    const getToolCallIndex = (id: string): number => {
        if (!toolCallIndexMap.has(id)) {
            toolCallIndexMap.set(id, toolCallIndexMap.size)
        }
        return toolCallIndexMap.get(id)!
    }

    try {
        const stream = provider.stream(messages, tools, systemPrompt, modelOptions)

        for await (const chunk of stream) {
            if (chunk.type === 'text') {
                const sse = {
                    id: responseId,
                    object: 'chat.completion.chunk',
                    created: timestamp,
                    model: requestedModel,
                    choices: [
                        {
                            index: 0,
                            delta: { content: chunk.text },
                            finish_reason: null,
                        },
                    ],
                }
                res.write(`data: ${JSON.stringify(sse)}\n\n`)
            } else if (chunk.type === 'thinking_delta') {
                const sse = {
                    id: responseId,
                    object: 'chat.completion.chunk',
                    created: timestamp,
                    model: requestedModel,
                    choices: [
                        {
                            index: 0,
                            delta: { reasoning_content: chunk.text },
                            finish_reason: null,
                        },
                    ],
                }
                res.write(`data: ${JSON.stringify(sse)}\n\n`)
            } else if (chunk.type === 'tool_call_delta') {
                hasToolCalls = true
                const toolIndex = getToolCallIndex(chunk.id)
                const sse = {
                    id: responseId,
                    object: 'chat.completion.chunk',
                    created: timestamp,
                    model: requestedModel,
                    choices: [
                        {
                            index: 0,
                            delta: {
                                tool_calls: [
                                    {
                                        index: toolIndex,
                                        id: chunk.id,
                                        type: 'function',
                                        function: {
                                            ...(chunk.name ? { name: chunk.name } : {}),
                                            arguments: chunk.inputDelta,
                                        },
                                    },
                                ],
                            },
                            finish_reason: null,
                        },
                    ],
                }
                res.write(`data: ${JSON.stringify(sse)}\n\n`)
            } else if (chunk.type === 'tool_call') {
                hasToolCalls = true
                const tc = chunk.toolCall
                const toolIndex = getToolCallIndex(tc.id)
                const sse = {
                    id: responseId,
                    object: 'chat.completion.chunk',
                    created: timestamp,
                    model: requestedModel,
                    choices: [
                        {
                            index: 0,
                            delta: {
                                tool_calls: [
                                    {
                                        index: toolIndex,
                                        id: tc.id,
                                        type: 'function',
                                        function: {
                                            name: tc.name,
                                            arguments: tc.input,
                                        },
                                    },
                                ],
                            },
                            finish_reason: null,
                        },
                    ],
                }
                res.write(`data: ${JSON.stringify(sse)}\n\n`)
            } else if (chunk.type === 'usage') {
                const tokens = readUsageTokens(chunk)
                cacheWriteTokens = tokens.cacheWriteTokens
                cacheReadTokens = tokens.cacheReadTokens
                const promptTokens = tokens.inputTokens + cacheWriteTokens + cacheReadTokens
                usage = {
                    prompt_tokens: promptTokens,
                    completion_tokens: chunk.completionTokens,
                    total_tokens: promptTokens + chunk.completionTokens,
                }
            }
        }

        const finishChunk = {
            id: responseId,
            object: 'chat.completion.chunk',
            created: timestamp,
            model: requestedModel,
            choices: [
                {
                    index: 0,
                    delta: {},
                    finish_reason: hasToolCalls ? 'tool_calls' : 'stop',
                },
            ],
            usage: usage || undefined,
        }
        res.write(`data: ${JSON.stringify(finishChunk)}\n\n`)
        res.write('data: [DONE]\n\n')
    } catch (streamErr: any) {
        console.error('[Proxy Stream Error]:', streamErr)
        // the terminal gets the real status and the provider's own sentence, so it can say
        // what happened (busy, rate limit, too long, model not found)
        const failure = readCreditsFailure({
            error: streamErr,
            model: model || requestedModel,
        })
        if (!res.headersSent) {
            throw new AppError(failure.message, failure.status, failure.code)
        } else {
            const errorSse = {
                error: {
                    message: failure.message,
                    type: failure.code,
                    code: String(failure.status),
                },
            }
            res.write(`data: ${JSON.stringify(errorSse)}\n\n`)
        }
    } finally {
        if (!res.writableEnded) {
            res.end()
        }

        if (usage) {
            usageService
                .recordUsageEvent({
                    userId,
                    model: model || requestedModel,
                    inputTokens: (usage.prompt_tokens || 0) - cacheWriteTokens - cacheReadTokens,
                    outputTokens: usage.completion_tokens || 0,
                    totalTokens: usage.total_tokens || 0,
                    cacheWriteTokens,
                    cacheReadTokens,
                    externalRequestId: `proxy-${Date.now()}-${Math.random().toString(36).substring(7)}`,
                    metadata: {
                        requestedModel,
                        routedModel: model,
                    },
                })
                .catch((e) => console.error('[Proxy Usage Record Error]:', e))
        }
    }
}

/**
 * The models December credits run, as model records: the default first, each with its real
 * reasoning levels. The terminal reads this list so a new credits model shows without a
 * new release of the terminal.
 */
const listCreditModels = async (): Promise<CreditModelList> => {
    return { defaultModel: DEFAULT_WALLET_MODEL, models: creditModelRecords() }
}

export const cliService = {
    verifyWalletBalance,
    proxyChatCompletions,
    listCreditModels,
}
