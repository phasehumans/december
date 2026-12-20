import type { WidthProfile } from './cell'

/**
 * Terminals do not agree on the columns of joined emoji, combining marks and Indic text, and
 * a layer between the app and the window (tmux, the Windows ConPTY) can count differently
 * from both. So the app asks: it writes each sample at column 1 and requests the cursor
 * position (DSR 6). The layer that places the app's text answers with the column it reached.
 */
const SAMPLES = [
    // Plain letters: the answer must be 2, or the replies are not what was asked for
    'ab',
    // A letter and a combining accent
    'e\u0301',
    // A narrow symbol with the emoji selector
    '\u26a0\ufe0f',
    // Three emoji joined with U+200D
    '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}',
    // Devanagari consonant and spacing vowel sign
    '\u0915\u093f',
    // Devanagari consonant, virama, consonant
    '\u0915\u094d\u0915',
] as const

export const WIDTH_PROBE_REPLIES = SAMPLES.length

/** Draws each sample on the top row and asks where the cursor is. The row is left empty. */
export function widthProbeSequence(): string {
    let out = ''
    for (const sample of SAMPLES) out += `\x1b[1;1H\x1b[2K${sample}\x1b[6n`
    return `${out}\x1b[1;1H\x1b[2K`
}

/** A complete cursor position report: ESC [ row ; column R */
// eslint-disable-next-line no-control-regex
const REPLY = /\x1b\[(\d+);(\d+)R/g
/** The start of a report cut off at the end of an input chunk */
// eslint-disable-next-line no-control-regex
const PARTIAL_REPLY = /\x1b\[\d*;?\d*$/

/** Takes cursor reports out of an input chunk. `rest` is what is left for the key handler. */
export function takeCursorReports(
    data: string,
    wanted: number
): { columns: number[]; rest: string; carry: string } {
    const columns: number[] = []
    let rest = data.replace(REPLY, (match, _row: string, col: string) => {
        if (columns.length >= wanted) return match
        columns.push(Number(col) - 1)
        return ''
    })
    let carry = ''
    if (columns.length < wanted) {
        const partial = PARTIAL_REPLY.exec(rest)
        if (partial) {
            carry = partial[0]
            rest = rest.slice(0, partial.index)
        }
    }
    return { columns, rest, carry }
}

/** The column rules that the measured sample widths show, or null when the replies make no sense */
export function profileFromColumns(columns: number[]): WidthProfile | null {
    if (columns.length < SAMPLES.length) return null
    const [plain, accent, selector, joined, vowel, conjunct] = columns as [
        number,
        number,
        number,
        number,
        number,
        number,
    ]
    if (plain !== 2) return null
    const perCodePoint = accent >= 2
    return {
        perCodePoint,
        vs16Width: selector >= 2 ? 2 : 1,
        zwjJoined: joined <= 2,
        spacingMarkWidth: !perCodePoint && vowel >= 2 ? 1 : 0,
        conjunctSum: !perCodePoint && conjunct >= 2,
    }
}
