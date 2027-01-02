import type { Message } from '@/features/chat/types'
import type { BackendMessage } from '@/features/sessions/api/session'

import { reviewOfBlocks } from '@/features/chat/lib/review'
import { sentWithOfBlocks } from '@/features/chat/lib/sentWith'

export const mapBackendMessageToUIMessage = (message: BackendMessage): Message => {
    const base: Message = {
        ...mapBackendMessage(message),
        createdAt: message.createdAt,
        updatedAt: message.updatedAt,
        ...(typeof message.streamSeq === 'number' ? { streamSeq: message.streamSeq } : {}),
    }
    // a review from the Changes tab: the user message shows it as a card, not as steps
    const review = message.role === 'USER' ? reviewOfBlocks(message.blocks) : null
    const sentWith = message.role === 'USER' ? sentWithOfBlocks(message.blocks) : null
    const mapped: Message =
        review || sentWith
            ? {
                  ...base,
                  blocks: undefined,
                  ...(review ? { review } : {}),
                  ...(sentWith ? { sentWith } : {}),
              }
            : base
    // the files sent with the message (#634)
    return message.attachments?.length
        ? { ...mapped, attachments: message.attachments.map(({ id, name }) => ({ id, name })) }
        : mapped
}

const mapBackendMessage = (message: BackendMessage): Message => {
    const isAssistant = message.role !== 'USER' && message.role !== 'SYSTEM'
    let thoughts: string | undefined = undefined
    let plan: string | undefined = undefined
    let summary: string | undefined = undefined

    if (message.blocks && Array.isArray(message.blocks) && message.blocks.length > 0) {
        return {
            id: message.id,
            role:
                message.role === 'USER'
                    ? 'user'
                    : message.role === 'SYSTEM'
                      ? 'system'
                      : 'assistant',
            content: message.content,
            blocks: message.blocks,
            type: 'text',
            status: message.status ?? 'done',
        }
    }

    if (isAssistant && message.content) {
        if (message.content.includes('### Project Metadata')) {
            const index = message.content.indexOf('### Project Metadata')
            thoughts = message.content.slice(0, index).trim()
            plan = message.content.slice(index).trim()
            summary = ''
        } else {
            const parts = message.content.split('\n\n')
            if (parts.length > 1) {
                thoughts = parts[0]
                plan = parts.slice(1).join('\n\n')
                summary = '' // we don't use summary anymore
            } else {
                plan = message.content
                summary = ''
            }
        }
    }

    return {
        id: message.id,
        role: message.role === 'USER' ? 'user' : message.role === 'SYSTEM' ? 'system' : 'assistant',
        content: message.content,
        type: 'text',
        status: message.status ?? 'done',
        thoughts,
        plan,
        summary,
    }
}
