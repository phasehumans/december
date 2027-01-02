import { create } from 'zustand'

import { useAppStore } from '@/app/store'
import { hasMentions, NO_MENTIONS, type BoxMentions } from '@/features/chat/lib/promptMentions'

/**
 * the text typed in the open session's prompt box. it lives outside the workspace screen, so a
 * key press re-renders the box only: it was workspace state, and every key re-rendered the chat,
 * the computer, the terminal and the editor. "Ask the agent" and the Editor's "Add to chat"
 * write it through setDraft; the workspace clears it when it closes.
 */
interface ChatDraftState {
    draft: string
    setDraft: (draft: string) => void
    /** the session and secret chips that go with the text */
    mentions: BoxMentions
    setMentions: (mentions: BoxMentions) => void
}

export const useChatDraft = create<ChatDraftState>((set) => ({
    draft: '',
    setDraft: (draft) => set({ draft }),
    mentions: NO_MENTIONS,
    setMentions: (mentions) => set({ mentions }),
}))

// W4-A: unsent text is kept for each session in this browser, so a reload, a notification tap
// or another session does not lose it. sign out clears it with the rest of localStorage
const STORAGE_KEY = 'december:chat-drafts'
const MAX_DRAFTS = 20
const MAX_LENGTH = 20_000
const SAVE_DELAY_MS = 300

type SavedDraft = { id: string; text: string; mentions?: BoxMentions }

/** the saved chips, or none for a draft from before them or a broken one */
const savedMentions = (draft: SavedDraft | undefined): BoxMentions => {
    const { sessions, secrets } = draft?.mentions ?? NO_MENTIONS
    return Array.isArray(sessions) && Array.isArray(secrets) ? { sessions, secrets } : NO_MENTIONS
}

const readDrafts = (): SavedDraft[] => {
    try {
        const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
        if (!Array.isArray(value)) return []
        return value.filter(
            (item): item is SavedDraft =>
                typeof item?.id === 'string' && typeof item?.text === 'string'
        )
    } catch {
        // Intentionally swallowed: no storage or a broken value means no saved text
        return []
    }
}

const saveDraft = (id: string, text: string, mentions: BoxMentions) => {
    // the workspace also closes on sign out, after the storage was cleared
    if (!useAppStore.getState().isAuthenticated) return
    const others = readDrafts().filter((item) => item.id !== id)
    const draft: SavedDraft = {
        id,
        text: text.slice(0, MAX_LENGTH),
        ...(hasMentions(mentions) ? { mentions } : {}),
    }
    const next = text.trim() || draft.mentions ? [draft, ...others] : others
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(0, MAX_DRAFTS)))
    } catch {
        // Intentionally swallowed: storage is full or blocked; the text stays in the box
    }
}

/** the box holds this session's unsent text until the returned function closes it */
export const openChatDraft = (sessionId: string) => {
    const { draft, mentions } = useChatDraft.getState()
    // text typed and chips picked before a new session got its id stay
    const isStarted = Boolean(draft) || hasMentions(mentions)
    if (!isStarted) {
        const found = readDrafts().find((item) => item.id === sessionId)
        useChatDraft.setState({ draft: found?.text ?? '', mentions: savedMentions(found) })
    }

    let saved = isStarted ? { draft: '', mentions: NO_MENTIONS } : useChatDraft.getState()
    let timer: ReturnType<typeof setTimeout> | undefined
    const save = () => {
        clearTimeout(timer)
        const now = useChatDraft.getState()
        if (now.draft === saved.draft && now.mentions === saved.mentions) return
        saved = now
        saveDraft(sessionId, now.draft, now.mentions)
    }
    const unsubscribe = useChatDraft.subscribe(() => {
        clearTimeout(timer)
        timer = setTimeout(save, SAVE_DELAY_MS)
    })
    // a phone can end a page in the background with no other sign
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', save)

    return () => {
        unsubscribe()
        save()
        window.removeEventListener('pagehide', save)
        document.removeEventListener('visibilitychange', save)
        useChatDraft.setState({ draft: '', mentions: NO_MENTIONS })
    }
}
