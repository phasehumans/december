import { getToolSummary } from '../utils/formatters'

import type { MessageItem } from '@december/tui'

/** a message row of `GET /sessions/:id/messages` (the server's Message table) */
export interface CloudMessageRow {
    id?: string
    role: 'USER' | 'ASSISTANT' | 'SYSTEM' | string
    content?: string | null
    status?: string | null
    sequence?: number
    blocks?: unknown
}

function toolMessage(block: any): MessageItem {
    const input = block.toolInput
    let inputText = ''
    try {
        inputText = typeof input === 'string' ? input : JSON.stringify(input ?? {})
    } catch {
        // Intentionally swallowed: the step row then shows the tool name only
    }
    const status: 'running' | 'success' | 'error' =
        block.status === 'running' || block.status === 'error' ? block.status : 'success'
    return {
        role: 'tool',
        toolCall: {
            id: String(block.toolCallId ?? ''),
            name: String(block.toolName ?? 'tool'),
            input,
            command: getToolSummary(String(block.toolName ?? ''), inputText),
            status,
            output: typeof block.output === 'string' ? block.output : '',
        },
    }
}

/**
 * Cloud chat rows to the chat's own messages, so the preview draws cloud sessions with
 * the same step rows as local ones (U2-A). Blocks the terminal has no row for (pictures,
 * notices, setup steps) are left out.
 */
export function convertCloudMessages(rows: CloudMessageRow[]): MessageItem[] {
    const out: MessageItem[] = []
    for (const row of rows) {
        const role = String(row.role).toUpperCase()
        if (role === 'USER') {
            if (row.content) out.push({ role: 'user', content: row.content })
            continue
        }
        if (role !== 'ASSISTANT') continue
        const blocks = Array.isArray(row.blocks) ? (row.blocks as any[]) : []
        if (blocks.length === 0) {
            if (row.content) out.push({ role: 'assistant', content: row.content })
            continue
        }
        for (const block of blocks) {
            if (!block || typeof block !== 'object') continue
            switch (block.type) {
                case 'thinking':
                    if (block.content)
                        out.push({ role: 'thinking', content: String(block.content) })
                    break
                case 'command':
                    out.push(toolMessage(block))
                    break
                case 'text':
                    if (block.content)
                        out.push({ role: 'assistant', content: String(block.content) })
                    break
                case 'error':
                    out.push({ role: 'error', content: String(block.error ?? 'Error') })
                    break
                case 'interrupt':
                    out.push({ role: 'task_notice', content: 'Stopped.', tone: 'muted' })
                    break
                default:
                    break
            }
        }
    }
    return out
}

/** ToolCallStart, StreamChunk...: the step a cloud agent is on, for its activity sentence */
export function cloudEventStep(event: any): MessageItem | null {
    if (!event || typeof event !== 'object') return null
    if (event.type === 'ToolCallStart' && event.toolCall) {
        return toolMessage({
            toolCallId: event.toolCall.id,
            toolName: event.toolCall.name,
            toolInput: event.toolCall.input ?? event.toolCall.arguments,
            status: 'running',
        })
    }
    if (event.type === 'ThinkingChunk') {
        return { role: 'thinking', content: String(event.content ?? ''), isStreaming: true }
    }
    if (event.type === 'StreamChunk') {
        return { role: 'assistant', content: String(event.content ?? ' '), isStreaming: true }
    }
    return null
}
