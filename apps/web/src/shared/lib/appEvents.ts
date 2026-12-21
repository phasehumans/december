/**
 * Window events that let one part of the app ask another part to do something,
 * without passing callbacks through every screen.
 */

/** opens the search modal (the /resume command) */
export const OPEN_SEARCH_EVENT = 'december:open-search'

/** opens the inbox beside the sidebar (the search modal) */
export const OPEN_INBOX_EVENT = 'december:open-inbox'

/** opens the keyboard shortcuts list, the same as Ctrl / (the search modal) */
export const OPEN_SHORTCUTS_EVENT = 'december:open-shortcuts'

/** starts a new session, the same as "New" in the sidebar (the /new command) */
export const NEW_SESSION_REQUEST_EVENT = 'december:request-new-session'

/** starts or stops the microphone of the prompt box (the /voice command) */
export const TOGGLE_VOICE_EVENT = 'december:toggle-voice'

/** opens a session again, or another one, with its messages loaded (/rewind, /fork) */
export const OPEN_SESSION_EVENT = 'december:open-session'

/**
 * The server started a run for the open session with no prompt from this tab ("Continue"
 * at a spend limit). The detail is `{ sessionId }`. The chat of that session shows the run
 * and cancels the event, so the sender knows that the run is followed.
 */
export const FOLLOW_RUN_EVENT = 'december:follow-run'

export interface FollowRunDetail {
    sessionId?: string
    /**
     * S2-A: the kept events of the run after this number show first. Left out, the chat
     * starts from the newest saved reply it has
     */
    replayAfter?: number
}
