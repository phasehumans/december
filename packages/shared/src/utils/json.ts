export function safeParseJson(text: any): any {
    if (typeof text === 'object' && text !== null) {
        return text
    }
    if (!text || typeof text !== 'string' || text.trim() === '') {
        return {}
    }

    let cleanText = text.trim()

    // remove markdown code blocks if present
    if (cleanText.startsWith('```')) {
        const lines = cleanText.split('\n')
        // remove the first line (e.g. ```json)
        lines.shift()
        // remove the last line if it's just ```
        if (lines.length > 0 && lines[lines.length - 1]?.trim() === '```') {
            lines.pop()
        }
        cleanText = lines.join('\n').trim()
    }

    try {
        return JSON.parse(cleanText)
    } catch (err: any) {
        // attempt basic fixes for common llm hallucinations:
        // 1. missing closing brace
        if (cleanText.startsWith('{') && !cleanText.endsWith('}')) {
            try {
                return JSON.parse(cleanText + '}')
            } catch {
                // Intentionally swallowed: fallback handled
            }
        }
        // 2. extra trailing comma
        if (cleanText.endsWith(',}') || cleanText.endsWith(', }') || cleanText.match(/,\s*\}/)) {
            try {
                return JSON.parse(cleanText.replace(/,\s*\}/g, '}'))
            } catch {
                // Intentionally swallowed: fallback handled
            }
        }

        const errMsg = err?.message || String(err)
        const isUnterminated =
            errMsg.toLowerCase().includes('unterminated string') ||
            errMsg.toLowerCase().includes('unexpected end of json') ||
            errMsg.toLowerCase().includes('end of data') ||
            errMsg.toLowerCase().includes('unexpected end of input')

        if (isUnterminated) {
            throw new Error(
                `Failed to parse JSON tool arguments: ${errMsg}\nReason: Tool arguments JSON was truncated mid-generation (unterminated string/JSON), likely because the response exceeded the maximum output token limit. Please avoid massive single-argument payloads: for modifying existing files use 'edit_file' or 'edit_diff' with targeted diffs, and for large new files write them in smaller modular sections.\nRaw text: ${text}`,
                { cause: err }
            )
        }

        throw new Error(`Failed to parse JSON tool arguments: ${errMsg}\nRaw text: ${text}`, {
            cause: err,
        })
    }
}

/** the key a tool input that is not whole JSON is kept under, so the history stays valid */
export const INVALID_TOOL_INPUT_KEY = 'INVALID_JSON'

/** a tool input as an object; text that does not parse is kept under INVALID_TOOL_INPUT_KEY */
export function parseToolInput(raw: unknown): Record<string, unknown> {
    try {
        const parsed = safeParseJson(raw)
        if (parsed && typeof parsed === 'object') return parsed
    } catch {
        // Intentionally swallowed: the raw text is kept below, and the tool does not run
    }
    return { [INVALID_TOOL_INPUT_KEY]: raw }
}

/** true for an input that parseToolInput could not read */
export function isInvalidToolInput(input: unknown): boolean {
    let value = input
    if (typeof value === 'string') {
        if (!value.includes(INVALID_TOOL_INPUT_KEY)) return false
        value = parseToolInput(value)
    }
    if (!value || typeof value !== 'object') return false
    const keys = Object.keys(value)
    return keys.length === 1 && keys[0] === INVALID_TOOL_INPUT_KEY
}
