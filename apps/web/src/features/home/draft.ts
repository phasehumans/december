/** the event that puts a refused prompt back in the Home box (R3-A) */
export const RESTORE_HOME_PROMPT_EVENT = 'december:restore-home-prompt'

export interface RestoredPrompt {
    /** the prompt as it was sent: its mentions are lines at the end (withMentions) */
    prompt: string
    /** the sessions of those lines, in their order */
    sessionIds: string[]
}

export const restoreHomePrompt = (prompt: string, sessionIds: string[] = []) => {
    if (typeof window === 'undefined') return
    const detail: RestoredPrompt = { prompt, sessionIds }
    window.dispatchEvent(new CustomEvent(RESTORE_HOME_PROMPT_EVENT, { detail }))
}

/** calls back when a refused prompt comes back. the returned function stops listening */
export const onRestoreHomePrompt = (handle: (restored: RestoredPrompt) => void) => {
    if (typeof window === 'undefined') return () => {}
    const listener = (event: Event) => {
        const detail = (event as CustomEvent<RestoredPrompt>).detail
        if (detail?.prompt) handle(detail)
    }
    window.addEventListener(RESTORE_HOME_PROMPT_EVENT, listener)
    return () => window.removeEventListener(RESTORE_HOME_PROMPT_EVENT, listener)
}
