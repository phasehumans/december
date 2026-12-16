import { safeParseJson } from '@december/shared'

import { toCanonicalMessages } from './canonical.ts'

import type { Message } from '../types.ts'
import type { AnthropicNormalizeOptions, CanonicalMessage } from './types.ts'
import type Anthropic from '@anthropic-ai/sdk'

const THINKING_BLOCK_TYPES = new Set(['thinking', 'redacted_thinking'])

/** the saved blocks of an answer from Anthropic, ready to send again, or null */
function replayAnthropicBlocks(
    msg: CanonicalMessage,
    options?: AnthropicNormalizeOptions
): Anthropic.ContentBlockParam[] | null {
    const saved = msg.providerBlocks
    if (!saved || saved.provider !== 'anthropic' || saved.blocks.length === 0) return null
    const blocks = saved.blocks
        .filter((block): block is Record<string, unknown> =>
            Boolean(block && typeof block === 'object')
        )
        .filter(
            (block) =>
                options?.thinkingEnabled !== false || !THINKING_BLOCK_TYPES.has(String(block.type))
        )
        .map((block) => {
            // a copy: the caller marks the last block of a message for the cache
            const { cache_control: _cache, ...rest } = structuredClone(block)
            return rest as unknown as Anthropic.ContentBlockParam
        })
    return blocks.length > 0 ? blocks : null
}

/** a tool result's text, or its text and images as blocks when the tool returned images */
function anthropicToolResultContent(
    msg: CanonicalMessage
): string | Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> {
    const text = msg.content || ''
    if (!msg.images || msg.images.length === 0) return text
    const blocks: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = []
    if (text) blocks.push({ type: 'text', text })
    for (const image of msg.images) {
        blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: image.mediaType, data: image.data },
        })
    }
    return blocks
}

export function normalizeForAnthropic(
    messages: (Message | CanonicalMessage | any)[],
    options?: AnthropicNormalizeOptions
): Anthropic.MessageParam[] {
    const canonical = toCanonicalMessages(messages)
    const antMessages: Anthropic.MessageParam[] = []
    const resolvedSystemPrompt = options?.systemPrompt

    let i = 0
    while (i < canonical.length) {
        const msg = canonical[i]!

        if (msg.role === 'system') {
            // Omit root system prompt if already supplied or at start
            if (msg.content === resolvedSystemPrompt || (i === 0 && !resolvedSystemPrompt)) {
                i++
                continue
            }
            // Mid-conversation system prompt (e.g. compaction summary) -> map to user message
            const prev = antMessages[antMessages.length - 1]
            if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
                prev.content.push({ type: 'text', text: msg.content || '' })
            } else {
                antMessages.push({
                    role: 'user',
                    content: [{ type: 'text', text: msg.content || '' }],
                })
            }
            i++
            continue
        }

        if (msg.role === 'assistant') {
            // an answer Claude wrote: its blocks go back exactly as they came (thinking
            // blocks with their signatures, in their order). a model with no thinking
            // gets them without the thinking blocks
            const replay = replayAnthropicBlocks(msg, options)
            if (replay) {
                antMessages.push({ role: 'assistant', content: replay })
                i++
                continue
            }

            const contentBlocks: Anthropic.ContentBlockParam[] = []

            // Thinking block handling:
            // When thinking is disabled for the target model (e.g. Claude 3.5 Sonnet),
            // strip thinking blocks to prevent 400 Bad Request errors.
            // When thinking is enabled/supported, pass thinking block with optional signature.
            if (options?.thinkingEnabled !== false && msg.thinking?.text) {
                const thoughtBlock: any = {
                    type: 'thinking',
                    thinking: msg.thinking.text,
                }
                if (msg.thinking.signature) {
                    thoughtBlock.signature = msg.thinking.signature
                }
                contentBlocks.push(thoughtBlock)
            } else if (options?.preserveThinkingAsText && msg.thinking?.text) {
                contentBlocks.push({
                    type: 'text',
                    text: `<thought>\n${msg.thinking.text}\n</thought>`,
                })
            }

            if (msg.content && msg.content.length > 0) {
                contentBlocks.push({ type: 'text', text: msg.content })
            }

            if (msg.toolCalls && msg.toolCalls.length > 0) {
                for (const tc of msg.toolCalls) {
                    const inputObj =
                        typeof tc.input === 'object' && tc.input !== null
                            ? tc.input
                            : safeParseJson(tc.input) || {}

                    contentBlocks.push({
                        type: 'tool_use',
                        id: tc.id,
                        name: tc.name,
                        input: inputObj,
                    })
                }
            }

            if (contentBlocks.length === 0) {
                contentBlocks.push({ type: 'text', text: '(empty response)' })
            }

            antMessages.push({
                role: 'assistant',
                content: contentBlocks,
            })
            i++
            continue
        }

        if (msg.role === 'tool') {
            // Collect all contiguous tool results
            const toolResultBlocks: Anthropic.ToolResultBlockParam[] = []
            while (i < canonical.length && canonical[i]!.role === 'tool') {
                const tr = canonical[i]!
                toolResultBlocks.push({
                    type: 'tool_result',
                    tool_use_id: tr.toolCallId || 'unknown_tool_use_id',
                    content: anthropicToolResultContent(tr),
                    // only set for a failed call: an absent flag keeps old requests the same
                    ...(tr.meta?.isError ? { is_error: true } : {}),
                })
                i++
            }

            antMessages.push({
                role: 'user',
                content: toolResultBlocks,
            })
            continue
        }

        // Standard user message
        const userText = msg.content || ''
        const prev = antMessages[antMessages.length - 1]
        if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
            prev.content.push({ type: 'text', text: userText })
        } else {
            antMessages.push({
                role: 'user',
                content: [{ type: 'text', text: userText }],
            })
        }
        i++
    }

    return antMessages
}
