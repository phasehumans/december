import type { BackendMessage } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { noticeTextOf } from '@/features/chat/lib/turnItems'
import { mapBackendMessageToUIMessage } from '@/features/chat/utils'

/**
 * The chat's notice rows: SYSTEM messages the server saves with one `notice` block ("You put
 * notes.pdf on the Desktop", "You restarted Chromium"). They come with the saved list, and
 * live as the agent event `{ type: 'ChatNotice', sessionId, message }`. "You used the
 * computer · 4 min" is saved for the agent only: the chat leaves it out (CU-A).
 */

/** the saved message a ChatNotice event of this session carries, or null */
export const chatNoticeOfEvent = (sessionId: string, raw: unknown): BackendMessage | null => {
    let event = raw as Record<string, any> | null
    if (typeof raw === 'string') {
        try {
            event = JSON.parse(raw)
        } catch {
            // Intentionally swallowed: an event that is not json is not a notice
            return null
        }
    }
    if (!event || typeof event !== 'object' || event.type !== 'ChatNotice') return null
    if (event.sessionId !== sessionId) return null
    const message = event.message
    if (!message || typeof message !== 'object' || typeof message.id !== 'string') return null
    return message as BackendMessage
}

/**
 * adds a notice row to the open session's chat, once: a row the chat has already (the saved
 * list, the same event twice, a route's answer) is left alone
 */
export const appendChatNotice = (sessionId: string, notice: BackendMessage): boolean => {
    const state = useAppStore.getState()
    if (state.activeProjectId !== sessionId) return false
    if (state.messages.some((message) => message.id === notice.id)) return false
    const message = mapBackendMessageToUIMessage(notice)
    if (!noticeTextOf(message)) return false
    state.setMessages((prev) =>
        prev.some((known) => known.id === message.id) ? prev : [...prev, message]
    )
    return true
}
