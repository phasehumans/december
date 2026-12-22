/** the event that puts a refused prompt back in the Home box (R3-A) */
export const RESTORE_HOME_PROMPT_EVENT = 'december:restore-home-prompt'

export const restoreHomePrompt = (text: string) => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(RESTORE_HOME_PROMPT_EVENT, { detail: text }))
}
