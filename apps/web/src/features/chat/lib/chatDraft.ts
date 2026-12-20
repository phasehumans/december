import { create } from 'zustand'

/**
 * the text typed in the open session's prompt box. it lives outside the workspace screen, so a
 * key press re-renders the box only: it was workspace state, and every key re-rendered the chat,
 * the computer, the terminal and the editor. "Ask the agent" and the Editor's "Add to chat"
 * write it through setDraft; the workspace clears it when it closes.
 */
interface ChatDraftState {
    draft: string
    setDraft: (draft: string) => void
}

export const useChatDraft = create<ChatDraftState>((set) => ({
    draft: '',
    setDraft: (draft) => set({ draft }),
}))
