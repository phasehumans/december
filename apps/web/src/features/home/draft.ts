/**
 * Keeps the Home prompt text when a slash command opens another page
 * (for example /mcp), so the text is still in the box when the user comes back.
 */
let draft: string | null = null

export const saveHomeDraft = (text: string) => {
    draft = text.trim() ? text : null
}

export const takeHomeDraft = (): string | null => {
    const value = draft
    draft = null
    return value
}

/** the event that puts a refused prompt back in the Home box (R3-A) */
export const RESTORE_HOME_PROMPT_EVENT = 'december:restore-home-prompt'

export const restoreHomePrompt = (text: string) => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(RESTORE_HOME_PROMPT_EVENT, { detail: text }))
}
