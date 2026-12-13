import { safeParseJson } from '@december/shared'

import { toCanonicalMessages } from './canonical.ts'

import type { Message } from '../types.ts'
import type { CanonicalMessage, GeminiNormalizeOptions } from './types.ts'
import type { Content, Part } from '@google/genai'

export function normalizeForGemini(
    messages: (Message | CanonicalMessage | any)[],
    options?: GeminiNormalizeOptions
): Content[] {
    const canonical = toCanonicalMessages(messages)
    const geminiMessages: Content[] = []
    const resolvedSystemPrompt = options?.systemPrompt

    let i = 0
    while (i < canonical.length) {
        const msg = canonical[i]!

        if (msg.role === 'system') {
            // Omit root system prompt (Gemini passes system instructions separately)
            if (msg.content === resolvedSystemPrompt || (i === 0 && !resolvedSystemPrompt)) {
                i++
                continue
            }
            // Mid-conversation summary -> append as user part
            const last = geminiMessages[geminiMessages.length - 1]
            if (last && last.role === 'user') {
                if (!last.parts) last.parts = []
                if (msg.content) last.parts.push({ text: msg.content })
            } else {
                geminiMessages.push({
                    role: 'user',
                    parts: msg.content ? [{ text: msg.content }] : [{ text: 'System note' }],
                })
            }
            i++
            continue
        }

        if (msg.role === 'assistant') {
            const parts: Part[] = []

            if (msg.content && msg.content.trim().length > 0) {
                parts.push({ text: msg.content })
            }

            if (msg.toolCalls && msg.toolCalls.length > 0) {
                for (const tc of msg.toolCalls) {
                    const argsObj =
                        typeof tc.input === 'object' && tc.input !== null
                            ? tc.input
                            : safeParseJson(tc.input) || {}

                    const part: any = {
                        functionCall: {
                            name: tc.name,
                            args: argsObj,
                        },
                    }
                    const thoughtSig =
                        tc.thoughtSignature ||
                        (tc as any).thought_signature ||
                        (msg as any).thoughtSignature ||
                        (msg as any).thinkingSignature ||
                        (msg.thinking && typeof msg.thinking === 'object'
                            ? msg.thinking.signature
                            : undefined)
                    if (thoughtSig) {
                        part.thoughtSignature = thoughtSig
                        part.thought_signature = thoughtSig
                    }

                    parts.push(part)
                }
            }

            if (parts.length === 0) {
                parts.push({ text: '(empty response)' })
            }

            const last = geminiMessages[geminiMessages.length - 1]
            if (last && last.role === 'model') {
                if (!last.parts) last.parts = []
                last.parts.push(...parts)
            } else {
                geminiMessages.push({
                    role: 'model',
                    parts,
                })
            }
            i++
            continue
        }

        if (msg.role === 'tool') {
            // Collect contiguous tool results into functionResponse parts inside a user turn
            const toolParts: Part[] = []
            // images of the results go after all the function responses of the turn
            const imageParts: Part[] = []
            while (i < canonical.length && canonical[i]!.role === 'tool') {
                const tr = canonical[i]!
                const toolName = tr.toolName || 'unknown'
                toolParts.push({
                    functionResponse: {
                        name: toolName,
                        response: { result: tr.content || '' },
                    },
                } as any)
                for (const image of tr.images || []) {
                    imageParts.push({ inlineData: { mimeType: image.mediaType, data: image.data } })
                }
                i++
            }
            toolParts.push(...imageParts)

            const last = geminiMessages[geminiMessages.length - 1]
            if (last && last.role === 'user') {
                if (!last.parts) last.parts = []
                last.parts.push(...toolParts)
            } else {
                geminiMessages.push({
                    role: 'user',
                    parts: toolParts,
                })
            }
            continue
        }

        // Standard user message
        const userText = msg.content || ''
        const last = geminiMessages[geminiMessages.length - 1]
        if (last && last.role === 'user') {
            if (userText.trim().length > 0) {
                if (!last.parts) last.parts = []
                last.parts.push({ text: userText })
            }
        } else {
            geminiMessages.push({
                role: 'user',
                parts: userText.trim().length > 0 ? [{ text: userText }] : [{ text: ' ' }],
            })
        }
        i++
    }

    return geminiMessages
}
