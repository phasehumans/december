export type FormattedTuiError = {
    message: string
    cause?: string
    hint?: string
}

const cleanMessage = (m: string) => (m || '').replace(/^(?:\*\*Error:\*\*|Error:)\s*/i, '').trim()
const cleanCause = (c?: string) =>
    c?.replace(/^(?:\*\*Details:\*\*|\*\*Cause:\*\*|Details:|Cause:)\s*/i, '').trim() || undefined
const cleanHint = (h?: string) =>
    h?.replace(/^(?:\*\*Action:\*\*|\*\*Hint:\*\*|Action:|Hint:|Tip:)\s*/i, '').trim() || undefined

/**
 * The parts of an error row: the message, what the provider said, and the next step.
 *
 * The words are written in one place (describeFailure in @december/shared) and arrive here
 * as separate parts. This function reads no sentence back and adds no words of its own: an
 * error with no parts (an old saved session, an error that is not a provider answer) shows
 * its first line as the message and the other lines under it.
 */
export function parseTuiError(message: string, cause?: string, hint?: string): FormattedTuiError {
    const clean = cleanMessage(message)
    if (cause || hint || !clean.includes('\n')) {
        return { message: clean, cause: cleanCause(cause), hint: cleanHint(hint) }
    }
    const lines = clean
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    return {
        message: lines[0] || clean,
        cause: cleanCause(lines.slice(1).join('\n')),
        hint: undefined,
    }
}
