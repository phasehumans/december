/**
 * The parts of the Responses API that the ChatGPT sign-in path (codex.ts) and the OpenAI API
 * path (openai-responses.ts) share: the input items of a history, the tools, and the chunks
 * of a stream event.
 */
import { cleanToolImages } from '@december/shared'

import { toolImagesCaption } from '../normalizer/openai.ts'

import type { Message, ProviderStreamChunk, ProviderTool } from '../types.ts'

export interface ResponsesInputOptions {
    /** the root system prompt: it goes in `instructions`, so its copy in the history is left out */
    systemPrompt?: string
    /** the items of one assistant message when the caller builds them itself; null for the default */
    assistantItems?: (msg: Message) => any[] | null
    /** every other system message stays, as a system message (default: only a compaction summary stays) */
    keepSystemMessages?: boolean
}

/** the history as input items: messages, function calls and function call outputs */
export function buildResponsesInput(
    messages: Message[],
    options: ResponsesInputOptions = {}
): any[] {
    const { systemPrompt, assistantItems, keepSystemMessages } = options
    const input: any[] = []
    // images of tool results go in one user message after the turn's function outputs
    let toolImages: any[] = []
    const flushToolImages = () => {
        if (toolImages.length === 0) return
        input.push({ type: 'message', role: 'user', content: toolImages })
        toolImages = []
    }
    for (const msg of messages) {
        if (msg.role !== 'tool') flushToolImages()
        if (msg.role === 'tool') {
            const callId = msg.toolCallId || 'call_default'
            input.push({
                type: 'function_call_output',
                call_id: callId,
                output: msg.content,
            })
            const images = cleanToolImages(msg.images)
            if (images.length > 0) {
                toolImages.push(
                    { type: 'input_text', text: toolImagesCaption(msg.toolName, callId) },
                    ...images.map((image) => ({
                        type: 'input_image',
                        image_url: `data:${image.mediaType};base64,${image.data}`,
                    }))
                )
            }
        } else if (msg.role === 'assistant') {
            const own = assistantItems?.(msg)
            if (own) {
                input.push(...own)
                continue
            }
            if (msg.toolCalls && msg.toolCalls.length > 0) {
                for (const tc of msg.toolCalls) {
                    input.push({
                        type: 'function_call',
                        call_id: tc.id,
                        name: tc.name,
                        arguments: tc.input || '',
                    })
                }
            }
            if (msg.content) {
                input.push({
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: msg.content }],
                })
            }
        } else if (msg.role === 'system') {
            if (msg.content === systemPrompt) {
                continue // Omit duplicate root system prompt
            }
            if (msg.content.includes('[COMPACTED HISTORY SUMMARY]')) {
                input.push({
                    type: 'message',
                    role: 'user',
                    content: [{ type: 'input_text', text: msg.content }],
                })
            } else if (keepSystemMessages) {
                input.push({
                    type: 'message',
                    role: 'system',
                    content: [{ type: 'input_text', text: msg.content }],
                })
            }
        } else {
            input.push({
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: msg.content }],
            })
        }
    }
    flushToolImages()
    return input
}

/** the tools as function tools of the Responses API (the name sits beside the type) */
export function responsesFunctionTools(tools?: ProviderTool[]): any[] | undefined {
    if (!tools || tools.length === 0) return undefined
    return tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description || '',
        parameters: t.inputSchema || { type: 'object', properties: {} },
    }))
}

export interface ResponsesToolCall {
    id: string
    name: string
    input: string
    completed: boolean
}

/** the function calls of one answer while it streams, by output index */
export type ResponsesToolCalls = Map<number | string, ResponsesToolCall>

/** the usage of a finished response; cached input tokens are part of the input tokens */
export function responsesUsageChunk(usage: any): ProviderStreamChunk {
    return {
        type: 'usage',
        promptTokens: usage.input_tokens || 0,
        completionTokens: usage.output_tokens || 0,
        ...(usage.input_tokens_details?.cached_tokens
            ? { cacheReadInputTokens: usage.input_tokens_details.cached_tokens }
            : {}),
    }
}

/** the chunks of one stream event: text, thinking, function calls and usage */
export function* responsesEventChunks(
    event: any,
    toolCalls: ResponsesToolCalls
): Generator<ProviderStreamChunk, void, unknown> {
    if (event.type === 'response.output_text.delta' && event.delta) {
        yield { type: 'text', text: event.delta }
    } else if (
        (event.type === 'response.reasoning_text.delta' ||
            event.type === 'response.reasoning_summary_text.delta') &&
        event.delta
    ) {
        yield { type: 'thinking_delta', text: event.delta }
    } else if (
        event.type === 'response.output_item.added' &&
        event.item?.type === 'function_call'
    ) {
        const slotKey = event.output_index ?? event.item.id ?? 'default'
        toolCalls.set(slotKey, {
            id: event.item.call_id || event.item.id || 'call_default',
            name: event.item.name || '',
            input: event.item.arguments || '',
            completed: false,
        })
    } else if (event.type === 'response.function_call_arguments.delta') {
        const slotKey = event.output_index ?? 'default'
        const tc = toolCalls.get(slotKey)
        if (tc && event.delta) {
            tc.input += event.delta
            yield {
                type: 'tool_call_delta',
                id: tc.id,
                name: tc.name,
                inputDelta: event.delta,
            }
        }
    } else if (
        event.type === 'response.function_call_arguments.done' ||
        (event.type === 'response.output_item.done' && event.item?.type === 'function_call')
    ) {
        const slotKey = event.output_index ?? event.item?.id ?? 'default'
        const tc = toolCalls.get(slotKey)
        if (tc && !tc.completed) {
            tc.completed = true
            yield {
                type: 'tool_call',
                toolCall: {
                    id: tc.id,
                    name: tc.name,
                    input: tc.input,
                },
            }
        }
    } else if (event.type === 'response.completed') {
        const usage = event.response?.usage
        if (usage) {
            yield responsesUsageChunk(usage)
        }
    }
}
