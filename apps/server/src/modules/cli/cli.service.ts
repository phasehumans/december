import { DEFAULT_WALLET_MODEL, creditModelRecords, readUsageTokens } from '@december/shared'

import { AppError } from '../../shared/appError'
import { usageService } from '../usage/usage.service'

import { cliDispatcher } from './cli.dispatcher'
import { parseOpenAiChatRequest, readCliSession, readCreditsFailure } from './cli.utils'

import type { CreditModelList, VerifyWalletBalance, ProxyChatCompletions } from './cli.types'

/** the model says that it works more often than the terminal needs to know */
const HEARTBEAT_EVERY_MS = 5_000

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
    // every usage chunk is charged: the answer, and web searches with their own model and
    // fee, which come just before it (one call could hold both)
    const charges: Array<{
        model: string
        kind?: string
        tokens: ReturnType<typeof readUsageTokens>
    }> = []
    const cliSession = readCliSession(body)
    let lastHeartbeatAt = -Infinity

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
            } else if (chunk.type === 'heartbeat') {
                // a silent thought (#705): an empty delta, which every OpenAI client ignores,
                // with a mark that December's own client reads
                const now = performance.now()
                if (now - lastHeartbeatAt < HEARTBEAT_EVERY_MS) continue
                lastHeartbeatAt = now
                const sse = {
                    id: responseId,
                    object: 'chat.completion.chunk',
                    created: timestamp,
                    model: requestedModel,
                    choices: [{ index: 0, delta: {}, finish_reason: null }],
                    december_heartbeat: true,
                }
                res.write(`data: ${JSON.stringify(sse)}\n\n`)
            } else if (chunk.type === 'usage') {
                const tokens = readUsageTokens(chunk)
                charges.push({
                    model: chunk.model || model || requestedModel,
                    kind: chunk.kind,
                    tokens,
                })
                // the terminal's usage line is the answer's own: its context size
                if (chunk.kind !== 'search') {
                    const promptTokens =
                        tokens.inputTokens + tokens.cacheWriteTokens + tokens.cacheReadTokens
                    usage = {
                        prompt_tokens: promptTokens,
                        completion_tokens: tokens.outputTokens,
                        total_tokens: promptTokens + tokens.outputTokens,
                    }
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

        charges.forEach(({ model: chargedModel, kind, tokens }, index) => {
            const promptTokens =
                tokens.inputTokens + tokens.cacheWriteTokens + tokens.cacheReadTokens
            usageService
                .recordUsageEvent({
                    userId,
                    model: chargedModel,
                    inputTokens: tokens.inputTokens,
                    outputTokens: tokens.outputTokens,
                    totalTokens: promptTokens + tokens.outputTokens,
                    cacheWriteTokens: tokens.cacheWriteTokens,
                    cacheReadTokens: tokens.cacheReadTokens,
                    webSearches: tokens.webSearches,
                    // one id per usage chunk of this response: never charged twice
                    externalRequestId: `proxy-${responseId}-${index}`,
                    metadata: {
                        requestedModel,
                        routedModel: model,
                        ...(kind ? { kind } : {}),
                        ...(tokens.webSearches ? { webSearches: tokens.webSearches } : {}),
                        ...(cliSession ? { cliSessionId: cliSession.id } : {}),
                        ...(cliSession?.title ? { cliSessionTitle: cliSession.title } : {}),
                    },
                })
                .catch((e) => console.error('[Proxy Usage Record Error]:', e))
        })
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
