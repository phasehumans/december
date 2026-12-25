/**
 * The saved output of a shell (W10, #664). A replay is written to an empty terminal, so it
 * must start where a terminal has read nothing yet: not inside an escape sequence, whose rest
 * would show as text, and not in the middle of a character.
 */

// how far past the limit a line break is looked for. a full-screen program writes none: its
// output is cut at the first whole character or sequence instead
const LINE_BREAK_REACH = 8_000

/* eslint-disable no-control-regex -- escape sequences are made of control characters */

// one whole escape sequence: CSI, a string (OSC, DCS and the like) with its end, or a short one
const SEQUENCE =
    /\u001b(?:\[[0-?]*[ -/]*[@-~]|[\]PX^_][^\u0007\u0018\u001a\u001b]*(?:[\u0007\u0018\u001a]|\u001b\\)|[ -/]+[0-~]|[0-OQ-WYZ\\`-~])/y
// the same, where the text ends before the sequence does
const OPEN_SEQUENCE =
    /\u001b(?:\[[0-?]*[ -/]*|[\]PX^_][^\u0007\u0018\u001a\u001b]*\u001b?|[ -/]*)$/y

/** the index after the character or sequence at `at`, null when the text ends inside it */
const endOfUnit = (text: string, at: number): number | null => {
    if (text[at] !== '\u001b') return at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1)
    SEQUENCE.lastIndex = at
    if (SEQUENCE.test(text)) return SEQUENCE.lastIndex
    OPEN_SEQUENCE.lastIndex = at
    return OPEN_SEQUENCE.test(text) ? null : at + 1
}

/**
 * The newest output, at most `limit` long. `text` starts at a clean place (the start of the
 * shell, or an earlier cut), so reading it from there says where every sequence starts.
 */
export const cutScrollback = (text: string, limit: number): string => {
    const from = text.length - limit
    if (from <= 0) return text
    let firstClean: number | null = null
    let at = 0
    while (at < text.length) {
        if (at >= from) {
            if (text[at - 1] === '\n') return text.slice(at)
            firstClean ??= at
            if (at - from > LINE_BREAK_REACH) break
        }
        const end = endOfUnit(text, at)
        if (end === null) {
            // one sequence longer than the limit, still open: its start stays, so the terminal
            // reads the rest as that sequence and not as text
            if (at < from) return text.slice(at, at + 2) + text.slice(from + 2)
            break
        }
        at = end
    }
    return text.slice(firstClean ?? text.length)
}

/**
 * The saved output without a sequence that its end cuts off. Output that is read later, over
 * a new connection to the shell, is added after it: a terminal would read the start of that
 * output as the rest of the sequence.
 */
export const withoutOpenEnd = (text: string): string => {
    let at = 0
    while (at < text.length) {
        const end = endOfUnit(text, at)
        if (end === null) return text.slice(0, at)
        at = end
    }
    return text
}

// questions a program asks its terminal: the cursor place and status, the device, a mode, the
// keyboard flags, a colour, a setting
const QUERIES =
    /\u001b(?:\[(?:[?>=]?[\d;]*c|\??[\d;]*n|\??[\d;]*\$p|\?u)|\](?:4;\d+|1[0-2])(?:;\?)+(?:\u0007|\u001b\\)|P\$q[^\u001b]*\u001b\\)/g

/**
 * The output for a replay, without the questions in it. They were answered when they came;
 * a terminal that reads them again types a second answer (`^[[12;1R`) into the shell.
 */
export const withoutQueries = (text: string): string => text.replace(QUERIES, '')
