import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_MAX_BYTES = 10_000
export const DEFAULT_MAX_LINES = 200
/** one line never takes more than this from the budget (a minified bundle, a JSON reply) */
export const MAX_LINE_CHARS = 2_000

export interface TruncationResult {
    originalLength: number
    originalBytes: number
    truncated: boolean
    text: string
    spillPath?: string
}

const byteLength = (text: string) => Buffer.byteLength(text, 'utf8')

/** a line cut to MAX_LINE_CHARS, with a note that says how much was cut */
export function capLine(line: string, maxChars = MAX_LINE_CHARS): string {
    if (line.length <= maxChars) return line
    return `${line.slice(0, maxChars)} ... [${line.length - maxChars} more characters on this line]`
}

/** the longest start of `text` that fits in `maxBytes`, cut on a character border */
function sliceToBytes(text: string, maxBytes: number): string {
    if (byteLength(text) <= maxBytes) return text
    let end = Math.min(text.length, maxBytes)
    while (end > 0 && byteLength(text.slice(0, end)) > maxBytes) {
        end = Math.floor(end * 0.9)
    }
    return text.slice(0, end)
}

/** writes the full text to a temp file and returns its path, or undefined when it cannot */
function spill(text: string): string | undefined {
    try {
        const spillPath = path.join(
            os.tmpdir(),
            `december-output-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
        )
        fs.writeFileSync(spillPath, text, 'utf8')
        return spillPath
    } catch {
        // Intentionally swallowed: spill file creation fallback handled
        return undefined
    }
}

/**
 * Keeps the start and the end of long output. The cut is by lines AND by bytes: half of
 * each budget goes to the start, half to the end, and one long line is capped first. The
 * result is never larger than the input. The full text goes to a temp file that the
 * marker names, so the model can read the middle when it needs it.
 */
export function truncateOutput(
    text: string,
    maxBytes = DEFAULT_MAX_BYTES,
    maxLines = DEFAULT_MAX_LINES
): TruncationResult {
    const bytes = byteLength(text)
    const lines = text.split('\n')

    const untouched: TruncationResult = {
        originalLength: lines.length,
        originalBytes: bytes,
        truncated: false,
        text,
    }
    if (bytes <= maxBytes && lines.length <= maxLines) return untouched

    const capped = lines.map((line) => capLine(line))

    const headLineBudget = Math.max(1, Math.floor(maxLines / 2))
    const tailLineBudget = Math.max(0, maxLines - headLineBudget)
    const headByteBudget = Math.floor(maxBytes / 2)
    const tailByteBudget = maxBytes - headByteBudget

    const head: string[] = []
    let headBytes = 0
    let next = 0
    while (next < capped.length && head.length < headLineBudget) {
        const size = byteLength(capped[next]!) + 1
        if (headBytes + size > headByteBudget) break
        head.push(capped[next]!)
        headBytes += size
        next++
    }
    // one line that is larger than the whole budget still shows its start
    let slicedFirstLine = false
    if (head.length === 0 && capped.length > 0) {
        head.push(sliceToBytes(capped[0]!, Math.max(1, headByteBudget)))
        next = 1
        slicedFirstLine = true
    }

    const tail: string[] = []
    let tailBytes = 0
    let last = capped.length - 1
    while (last >= next && tail.length < tailLineBudget) {
        const size = byteLength(capped[last]!) + 1
        if (tailBytes + size > tailByteBudget) break
        tail.unshift(capped[last]!)
        tailBytes += size
        last--
    }

    const omittedLines = last - next + 1
    if (omittedLines <= 0 && !slicedFirstLine) {
        // every line fits once the long ones are capped
        const joined = capped.join('\n')
        if (joined.length >= text.length) return untouched
        const spilled = spill(text)
        const notice = spilled
            ? `\n<... long lines were cut. Full output spilled to ${spilled}. ...>`
            : ''
        return { ...untouched, truncated: true, text: joined + notice, spillPath: spilled }
    }

    const spillPath = spill(text)

    const keptBytes = byteLength(head.join('\n')) + byteLength(tail.join('\n'))
    const kb = (Math.max(0, bytes - keptBytes) / 1024).toFixed(1)
    const spillNotice = spillPath ? ` Full output spilled to ${spillPath}.` : ''
    const what = omittedLines > 0 ? `${omittedLines} lines (${kb}KB)` : `${kb}KB`
    const marker = `\n<... ${what} truncated.${spillNotice} ...>\n`
    const result = head.join('\n') + marker + tail.join('\n')

    // a cut that saves nothing is not worth a marker and a temp file
    if (byteLength(result) >= bytes) {
        if (spillPath) {
            try {
                fs.unlinkSync(spillPath)
            } catch {
                // Intentionally swallowed: the temp file is cleaned by the OS
            }
        }
        return untouched
    }

    return {
        originalLength: lines.length,
        originalBytes: bytes,
        truncated: true,
        text: result,
        spillPath,
    }
}
