import { safeParseJson } from '@december/shared'

import { toCanonicalMessages } from './canonical.ts'

import type { Message } from '../types.ts'
import type { CanonicalMessage, OpenAINormalizeOptions } from './types.ts'
import type OpenAI from 'openai'

/** a tool call id the openai apis take: a wrapped id is opened, other characters and length cut */
export function sanitizeOpenAIToolCallId(
    id: string | undefined,
    idMap: Map<string, string>
): string {
    if (!id) return 'call_unknown'
    if (idMap.has(id)) return idMap.get(id)!

    let sanitized = id.trim()
    if (sanitized.startsWith('{') && sanitized.endsWith('}')) {
        const parsed = safeParseJson(sanitized)
        if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
            sanitized = parsed.id.trim()
        }
    }

    sanitized = sanitized.replace(/[^a-zA-Z0-9_-]/g, '_')
    if (sanitized.length > 64) {
        sanitized = sanitized.slice(0, 64)
    }
    if (!sanitized) {
        sanitized = 'call_unknown'
    }

    idMap.set(id, sanitized)
    return sanitized
}

/** the images of a tool result as chat completions image parts (data urls) */
function openAIImageParts(msg: CanonicalMessage): OpenAI.Chat.ChatCompletionContentPartImage[] {
    return (msg.images || []).map((image) => ({
        type: 'image_url',
        image_url: { url: `data:${image.mediaType};base64,${image.data}` },
    }))
}

/** the line before the images of a tool result, sent as a user message */
export function toolImagesCaption(toolName: string | undefined, toolCallId: string): string {
    return `Images from the ${toolName || 'tool'} result (${toolCallId}):`
}

export function normalizeForOpenAI(
    messages: (Message | CanonicalMessage | any)[],
    options?: OpenAINormalizeOptions
): OpenAI.Chat.ChatCompletionMessageParam[] {
    const canonical = toCanonicalMessages(messages)
    const oaiMessages: OpenAI.Chat.ChatCompletionMessageParam[] = []
    const resolvedModel = (options?.model || 'gpt-4o').toLowerCase()
    const idMap = new Map<string, string>()

    // Determine tool and reasoning support
    const supportsTools =
        options?.supportsTools !== undefined
            ? options.supportsTools
            : !resolvedModel.includes('deepseek-reasoner') && !resolvedModel.includes('deepseek-r1')

    const supportsReasoning =
        options?.supportsReasoning !== undefined
            ? options.supportsReasoning
            : resolvedModel.includes('deepseek-reasoner') ||
              resolvedModel.includes('deepseek-r1') ||
              resolvedModel.includes('o1') ||
              resolvedModel.includes('o3')

    const effectiveSystemPrompt =
        options?.systemPrompt ||
        (canonical[0]?.role === 'system' ? canonical[0].content : undefined)

    if (effectiveSystemPrompt) {
        oaiMessages.push({ role: 'system', content: effectiveSystemPrompt })
    }

    let i = 0
    while (i < canonical.length) {
        const msg = canonical[i]!

        if (msg.role === 'system') {
            if (msg.content === effectiveSystemPrompt && i === 0) {
                i++
                continue
            }
            if (msg.content?.includes('[COMPACTED HISTORY SUMMARY]')) {
                oaiMessages.push({
                    role: 'user',
                    content: msg.content,
                })
            } else {
                oaiMessages.push({
                    role: 'system',
                    content: msg.content || '',
                })
            }
            i++
            continue
        }

        if (msg.role === 'assistant') {
            if (!supportsTools && msg.toolCalls && msg.toolCalls.length > 0) {
                // Synthesize tool calls into assistant text for models without tool support (like DeepSeek Reasoner)
                let text = msg.content || ''
                for (const tc of msg.toolCalls) {
                    const argStr =
                        typeof tc.input === 'string' ? tc.input : JSON.stringify(tc.input)
                    text += `\n[Tool Call: ${tc.name}(${argStr})]`
                }
                const asstMsg: any = {
                    role: 'assistant',
                    content: text.trim(),
                }
                if (supportsReasoning && msg.thinking?.text) {
                    asstMsg.reasoning_content = msg.thinking.text
                }
                oaiMessages.push(asstMsg)
            } else {
                const asstMsg: any = {
                    role: 'assistant',
                    content: msg.content !== undefined ? msg.content : '',
                }

                if (supportsReasoning && msg.thinking?.text) {
                    asstMsg.reasoning_content = msg.thinking.text
                }

                if (msg.toolCalls && msg.toolCalls.length > 0) {
                    asstMsg.tool_calls = msg.toolCalls.map((tc) => ({
                        id: sanitizeOpenAIToolCallId(tc.id, idMap),
                        type: 'function',
                        function: {
                            name: tc.name,
                            arguments:
                                typeof tc.input === 'string'
                                    ? tc.input
                                    : JSON.stringify(tc.input || {}),
                        },
                    }))
                }

                oaiMessages.push(asstMsg)
            }
            i++
            continue
        }

        if (msg.role === 'tool') {
            if (!supportsTools) {
                // Synthesize tool results into user text for models without tool support
                let combinedResultText = ''
                const imageParts: OpenAI.Chat.ChatCompletionContentPartImage[] = []
                while (i < canonical.length && canonical[i]!.role === 'tool') {
                    const tr = canonical[i]!
                    combinedResultText += `\n[Tool Result for ${tr.toolName || tr.toolCallId}]: ${tr.content || ''}`
                    imageParts.push(...openAIImageParts(tr))
                    i++
                }
                oaiMessages.push({
                    role: 'user',
                    content:
                        imageParts.length > 0
                            ? [{ type: 'text', text: combinedResultText.trim() }, ...imageParts]
                            : combinedResultText.trim(),
                })
                continue
            }

            // a tool message takes text only: the images of the results follow the last
            // tool message of the turn as one user message (tool messages must stay together)
            const imageContent: OpenAI.Chat.ChatCompletionContentPart[] = []
            while (i < canonical.length && canonical[i]!.role === 'tool') {
                const tr = canonical[i]!
                const toolCallId = sanitizeOpenAIToolCallId(tr.toolCallId, idMap)
                oaiMessages.push({
                    role: 'tool',
                    tool_call_id: toolCallId,
                    content: tr.content || '',
                })
                const parts = openAIImageParts(tr)
                if (parts.length > 0) {
                    imageContent.push(
                        { type: 'text', text: toolImagesCaption(tr.toolName, toolCallId) },
                        ...parts
                    )
                }
                i++
            }
            if (imageContent.length > 0) {
                oaiMessages.push({ role: 'user', content: imageContent })
            }
            continue
        }

        // Standard user message
        oaiMessages.push({
            role: 'user',
            content: msg.content || '',
        })
        i++
    }

    return oaiMessages
}
