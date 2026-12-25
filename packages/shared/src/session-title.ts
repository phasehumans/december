/**
 * Session titles that need no model: the title cut from the first prompt and the clean-up
 * of a typed or model-written title. The terminal and the cloud share them, so a session
 * gets the same first title in both.
 */

export const MAX_SESSION_TITLE_LENGTH = 80
const PROMPT_TITLE_LENGTH = 50

/** replaces ascii control characters (newlines, tabs, escapes) with spaces */
export function replaceControlChars(raw: string): string {
    let out = ''
    for (const ch of raw) {
        const code = ch.charCodeAt(0)
        out += code < 32 || code === 127 ? ' ' : ch
    }
    return out
}

/** the plain text of a prompt: no attached files, piped input, tags or code blocks */
export function stripTitleMarkup(raw: string): string {
    return (
        replaceControlChars(raw)
            // what @file, @git and @problems add to a prompt
            .replace(/<(context_file|git_context|problems_context)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
            .replace(/<piped_stdin>[\s\S]*?<\/piped_stdin>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
    )
}

function truncateAtWord(text: string, max: number): string {
    if (text.length <= max) return text
    const cut = text.slice(0, max)
    const lastSpace = cut.lastIndexOf(' ')
    const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut
    return `${base.replace(/[\s,.;:!?-]+$/, '')}...`
}

/**
 * cleans a title that a person typed (for /rename or the /resume picker).
 * returns an empty string when nothing usable is left.
 */
export function normalizeSessionTitle(raw: string): string {
    const cleaned = replaceControlChars(raw || '')
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned.length > MAX_SESSION_TITLE_LENGTH
        ? truncateAtWord(cleaned, MAX_SESSION_TITLE_LENGTH)
        : cleaned
}

/**
 * instant, offline title from the first prompt. used until the llm title
 * arrives, and kept when the llm call fails.
 */
export function deriveTitleFromPrompt(prompt: string): string {
    const text = stripTitleMarkup(prompt || '')
    if (!text) return ''
    return truncateAtWord(text, PROMPT_TITLE_LENGTH)
}
