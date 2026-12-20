import { areColorsEqual, colorToSgr } from './color'

import type { Cell, CellStyle } from './types'

export const EMPTY_CELL: Readonly<Cell> = Object.freeze({
    char: ' ',
    width: 1,
})

export function createCell(char = ' ', style?: CellStyle): Cell {
    const width = getCharWidth(char)
    if (!style) {
        return { char, width }
    }

    return {
        char,
        width,
        fg: style.fg,
        bg: style.bg,
        bold: style.bold,
        dim: style.dim,
        italic: style.italic,
        underline: style.underline,
        inverse: style.inverse,
        strikethrough: style.strikethrough,
    }
}

export function cloneCell(cell: Cell): Cell {
    return {
        char: cell.char,
        width: cell.width,
        fg: cell.fg,
        bg: cell.bg,
        bold: cell.bold,
        dim: cell.dim,
        italic: cell.italic,
        underline: cell.underline,
        inverse: cell.inverse,
        strikethrough: cell.strikethrough,
    }
}

export function resetCell(target: Cell, char = ' ', style?: CellStyle): void {
    target.char = char
    target.width = getCharWidth(char)
    target.fg = style?.fg
    target.bg = style?.bg
    target.bold = style?.bold
    target.dim = style?.dim
    target.italic = style?.italic
    target.underline = style?.underline
    target.inverse = style?.inverse
    target.strikethrough = style?.strikethrough
}

export function copyCell(dest: Cell, src: Cell): void {
    dest.char = src.char
    dest.width = src.width
    dest.fg = src.fg
    dest.bg = src.bg
    dest.bold = src.bold
    dest.dim = src.dim
    dest.italic = src.italic
    dest.underline = src.underline
    dest.inverse = src.inverse
    dest.strikethrough = src.strikethrough
}

export function areCellsEqual(a: Cell, b: Cell): boolean {
    if (a === b) return true
    if (a.char !== b.char) return false
    if ((a.width ?? 1) !== (b.width ?? 1)) return false

    if (!areColorsEqual(a.fg, b.fg)) return false
    if (!areColorsEqual(a.bg, b.bg)) return false

    if (Boolean(a.bold) !== Boolean(b.bold)) return false
    if (Boolean(a.dim) !== Boolean(b.dim)) return false
    if (Boolean(a.italic) !== Boolean(b.italic)) return false
    if (Boolean(a.underline) !== Boolean(b.underline)) return false
    if (Boolean(a.inverse) !== Boolean(b.inverse)) return false
    if (Boolean(a.strikethrough) !== Boolean(b.strikethrough)) return false

    return true
}

export function areStylesEqual(a: CellStyle, b: CellStyle): boolean {
    if (a === b) return true
    if (!areColorsEqual(a.fg, b.fg)) return false
    if (!areColorsEqual(a.bg, b.bg)) return false

    if (Boolean(a.bold) !== Boolean(b.bold)) return false
    if (Boolean(a.dim) !== Boolean(b.dim)) return false
    if (Boolean(a.italic) !== Boolean(b.italic)) return false
    if (Boolean(a.underline) !== Boolean(b.underline)) return false
    if (Boolean(a.inverse) !== Boolean(b.inverse)) return false
    if (Boolean(a.strikethrough) !== Boolean(b.strikethrough)) return false

    return true
}

export function extractStyle(cell: Cell): CellStyle {
    return {
        fg: cell.fg,
        bg: cell.bg,
        bold: cell.bold,
        dim: cell.dim,
        italic: cell.italic,
        underline: cell.underline,
        inverse: cell.inverse,
        strikethrough: cell.strikethrough,
    }
}

export function hasActiveStyle(style: CellStyle): boolean {
    return Boolean(
        style.fg !== undefined ||
        style.bg !== undefined ||
        style.bold ||
        style.dim ||
        style.italic ||
        style.underline ||
        style.inverse ||
        style.strikethrough
    )
}

function getStyleCodes(style: CellStyle): string[] {
    const codes: string[] = []
    if (style.bold) codes.push('1')
    if (style.dim) codes.push('2')
    if (style.italic) codes.push('3')
    if (style.underline) codes.push('4')
    if (style.inverse) codes.push('7')
    if (style.strikethrough) codes.push('9')
    if (style.fg !== undefined) codes.push(colorToSgr(style.fg, false))
    if (style.bg !== undefined) codes.push(colorToSgr(style.bg, true))
    return codes
}

export function computeSgrTransition(from: CellStyle, to: CellStyle): string {
    if (areStylesEqual(from, to)) {
        return ''
    }

    const toActive = hasActiveStyle(to)
    const fromActive = hasActiveStyle(from)

    // Transitioning from active styles to completely clean/default style
    if (!toActive) {
        return fromActive ? '\x1b[0m' : ''
    }

    // Direct reset + enable candidate
    const fullToCodes = getStyleCodes(to)
    const resetSeq = fullToCodes.length > 0 ? `\x1b[0;${fullToCodes.join(';')}m` : '\x1b[0m'

    if (!fromActive) {
        return `\x1b[${fullToCodes.join(';')}m`
    }

    // Delta candidate: only emit modifications
    const deltaCodes: string[] = []

    const needsClearIntensity = (from.bold && !to.bold) || (from.dim && !to.dim)

    if (needsClearIntensity) {
        deltaCodes.push('22')
        if (to.bold) deltaCodes.push('1')
        if (to.dim) deltaCodes.push('2')
    } else {
        if (!from.bold && to.bold) deltaCodes.push('1')
        if (!from.dim && to.dim) deltaCodes.push('2')
    }

    if (from.italic && !to.italic) deltaCodes.push('23')
    if (!from.italic && to.italic) deltaCodes.push('3')

    if (from.underline && !to.underline) deltaCodes.push('24')
    if (!from.underline && to.underline) deltaCodes.push('4')

    if (from.inverse && !to.inverse) deltaCodes.push('27')
    if (!from.inverse && to.inverse) deltaCodes.push('7')

    if (from.strikethrough && !to.strikethrough) deltaCodes.push('29')
    if (!from.strikethrough && to.strikethrough) deltaCodes.push('9')

    if (!areColorsEqual(from.fg, to.fg)) {
        deltaCodes.push(colorToSgr(to.fg, false))
    }

    if (!areColorsEqual(from.bg, to.bg)) {
        deltaCodes.push(colorToSgr(to.bg, true))
    }

    if (deltaCodes.length === 0) {
        return ''
    }

    const deltaSeq = `\x1b[${deltaCodes.join(';')}m`

    // Pick strictly minimal sequence
    return deltaSeq.length <= resetSeq.length ? deltaSeq : resetSeq
}

export function getCharWidth(char: string): number {
    if (!char) return 0
    const code = char.codePointAt(0)
    if (code === undefined) return 0

    // A tab that was not expanded earlier is drawn as one space
    if (code === 0x09) return 1

    // Control characters
    if (code < 32 || (code >= 0x7f && code < 0xa0)) {
        return 0
    }

    // Standard ASCII
    if (code >= 32 && code <= 0x7e) {
        return 1
    }

    // Zero-width characters & combining marks
    if (
        (code >= 0x0300 && code <= 0x036f) ||
        (code >= 0x1ab0 && code <= 0x1aff) ||
        (code >= 0x1dc0 && code <= 0x1dff) ||
        (code >= 0x200b && code <= 0x200f) ||
        (code >= 0x2028 && code <= 0x202e) ||
        (code >= 0x2060 && code <= 0x206f) ||
        (code >= 0x20d0 && code <= 0x20ff) ||
        (code >= 0xfe00 && code <= 0xfe0f) ||
        (code >= 0xfe20 && code <= 0xfe2f) ||
        code === 0xfeff ||
        (code >= 0xe0100 && code <= 0xe01ef)
    ) {
        return 0
    }

    // Wide characters: CJK, fullwidth, emojis
    if (
        (code >= 0x1100 && code <= 0x115f) ||
        code === 0x2329 ||
        code === 0x232a ||
        (code >= 0x2e80 && code <= 0x303e) ||
        (code >= 0x3040 && code <= 0xa4cf) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe10 && code <= 0xfe19) ||
        (code >= 0xfe30 && code <= 0xfe6f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6) ||
        (code >= 0x1f300 && code <= 0x1f9ff) ||
        (code >= 0x1fa00 && code <= 0x1faff) ||
        (code >= 0x20000 && code <= 0x3ffff) ||
        isWideEmoji(code)
    ) {
        return 2
    }

    return 1
}

/** Emoji below U+1F300 that terminals draw two columns wide (Unicode East Asian Width W) */
const WIDE_EMOJI_RANGES: [number, number][] = [
    [0x231a, 0x231b],
    [0x23e9, 0x23ec],
    [0x23f0, 0x23f0],
    [0x23f3, 0x23f3],
    [0x25fd, 0x25fe],
    [0x2614, 0x2615],
    [0x2648, 0x2653],
    [0x267f, 0x267f],
    [0x2693, 0x2693],
    [0x26a1, 0x26a1],
    [0x26aa, 0x26ab],
    [0x26bd, 0x26be],
    [0x26c4, 0x26c5],
    [0x26ce, 0x26ce],
    [0x26d4, 0x26d4],
    [0x26ea, 0x26ea],
    [0x26f2, 0x26f3],
    [0x26f5, 0x26f5],
    [0x26fa, 0x26fa],
    [0x26fd, 0x26fd],
    [0x2705, 0x2705],
    [0x270a, 0x270b],
    [0x2728, 0x2728],
    [0x274c, 0x274c],
    [0x274e, 0x274e],
    [0x2753, 0x2755],
    [0x2757, 0x2757],
    [0x2795, 0x2797],
    [0x27b0, 0x27b0],
    [0x27bf, 0x27bf],
    [0x2b1b, 0x2b1c],
    [0x2b50, 0x2b50],
    [0x2b55, 0x2b55],
    [0x1f004, 0x1f004],
    [0x1f0cf, 0x1f0cf],
    [0x1f18e, 0x1f18e],
    [0x1f191, 0x1f19a],
    [0x1f200, 0x1f2ff],
]

function isWideEmoji(code: number): boolean {
    if (code < 0x231a || code > 0x1f2ff) return false
    for (const [lo, hi] of WIDE_EMOJI_RANGES) {
        if (code < lo) return false
        if (code <= hi) return true
    }
    return false
}

const ASCII_PRINTABLE = /^[\x20-\x7e]*$/

const graphemeSegmenter: Intl.Segmenter | null =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null

/**
 * How the terminal counts columns for text that is more than one plain character. Terminals
 * do not agree on this, so DifferentialScreen measures it at start (see width-probe.ts).
 */
export interface WidthProfile {
    /**
     * Every code point takes cells of its own: combining marks, joiners and selectors too.
     * The ConPTY that older Windows terminals ship works this way.
     */
    perCodePoint: boolean
    /** Columns of a narrow symbol that U+FE0F turns into an emoji */
    vs16Width: 1 | 2
    /** An emoji sequence joined with U+200D takes 2 columns, not the columns of its parts */
    zwjJoined: boolean
    /** Columns of a spacing vowel sign (Unicode category Mc), as in Devanagari */
    spacingMarkWidth: 0 | 1
    /** Letters joined by a virama each keep their own columns */
    conjunctSum: boolean
}

export const DEFAULT_WIDTH_PROFILE: Readonly<WidthProfile> = Object.freeze({
    perCodePoint: false,
    vs16Width: 2,
    zwjJoined: true,
    spacingMarkWidth: 0,
    conjunctSum: false,
})

let widthProfile: WidthProfile = { ...DEFAULT_WIDTH_PROFILE }

export function getWidthProfile(): Readonly<WidthProfile> {
    return widthProfile
}

/** Sets the terminal's column rules. Returns true when they changed (cached layouts are then stale). */
export function setWidthProfile(next: Partial<WidthProfile>): boolean {
    const merged = { ...widthProfile, ...next }
    const changed = (Object.keys(merged) as (keyof WidthProfile)[]).some(
        (key) => merged[key] !== widthProfile[key]
    )
    widthProfile = merged
    return changed
}

const SPACING_MARK = /\p{Mc}/u
const NON_SPACING_MARK = /[\p{Mn}\p{Me}\p{Cf}]/u

/**
 * The text as terminal cells' worth of clusters: one string per user-perceived character, so a
 * ZWJ emoji, a flag or a letter with combining marks stays in one cell. Printable ASCII skips
 * the segmenter. On a terminal that gives each code point its own cells, the clusters are the
 * code points.
 */
export function graphemeClusters(text: string): Iterable<string> {
    if (ASCII_PRINTABLE.test(text)) return text
    if (widthProfile.perCodePoint || !graphemeSegmenter) return Array.from(text)
    return Array.from(graphemeSegmenter.segment(text), (part) => part.segment)
}

/**
 * Code points that only change how their neighbours look: variation selectors, the emoji
 * joiner and non-joiner, skin tones, enclosing marks, tag characters. A terminal that gives
 * each code point its own cells cannot draw them, and the window behind it counts them in
 * another way again, so on such a terminal they are left out (see perCodePointChar).
 */
export function isEmojiModifier(code: number): boolean {
    return (
        code === 0x200c ||
        code === 0x200d ||
        (code >= 0xfe00 && code <= 0xfe0f) ||
        (code >= 0x20d0 && code <= 0x20ff) ||
        (code >= 0x1f3fb && code <= 0x1f3ff) ||
        (code >= 0xe0020 && code <= 0xe007f) ||
        (code >= 0xe0100 && code <= 0xe01ef)
    )
}

/**
 * What to draw for one code point on a terminal that gives each code point its own cells:
 * '' for a modifier (left out), a plain letter for half of a flag, else the character.
 */
export function perCodePointChar(char: string): string {
    const code = char.codePointAt(0)!
    if (code < 0x200c) return char
    if (isEmojiModifier(code)) return ''
    if (code >= 0x1f1e6 && code <= 0x1f1ff) return String.fromCharCode(65 + code - 0x1f1e6)
    return char
}

/** Columns of one code point on a terminal that gives each code point its own cells */
function codePointCells(code: number): number {
    if (code === 0x09) return 1
    if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0
    if (isEmojiModifier(code)) return 0
    // Half of a flag is drawn as its letter
    if (code >= 0x1f1e6 && code <= 0x1f1ff) return 1
    return Math.max(1, getCharWidth(String.fromCodePoint(code)))
}

/** Columns one grapheme cluster takes in the terminal */
export function getClusterWidth(cluster: string): number {
    const code = cluster.codePointAt(0)
    if (code === undefined) return 0
    const single = cluster.length <= (code > 0xffff ? 2 : 1)

    if (widthProfile.perCodePoint) {
        if (single) return codePointCells(code)
        let cells = 0
        for (const char of cluster) cells += codePointCells(char.codePointAt(0)!)
        return cells
    }

    const first = getCharWidth(String.fromCodePoint(code))
    if (single) return first
    // Emoji presentation selector, or a pair of regional indicators (a flag)
    if (cluster.includes('\ufe0f') && !cluster.includes('\u200d')) {
        return first === 2 ? 2 : widthProfile.vs16Width
    }
    if (code >= 0x1f1e6 && code <= 0x1f1ff) return 2
    if (cluster.includes('\u200d') && (first === 2 || cluster.includes('\ufe0f'))) {
        if (widthProfile.zwjJoined) return 2
        let cells = 0
        for (const char of cluster) cells += getCharWidth(char)
        return Math.max(first, cells)
    }
    if (!widthProfile.spacingMarkWidth && !widthProfile.conjunctSum) return first

    // Indic text on a terminal that adds up the parts of a cluster
    let cells = first
    let isFirst = true
    for (const char of cluster) {
        if (isFirst) {
            isFirst = false
            continue
        }
        if (SPACING_MARK.test(char)) cells += widthProfile.spacingMarkWidth
        else if (NON_SPACING_MARK.test(char)) continue
        else if (widthProfile.conjunctSum) {
            const cp = char.codePointAt(0)!
            if (cp >= 0x0900 && cp <= 0x0dff) cells += getCharWidth(char)
        }
    }
    return cells
}

/** Columns `text` takes in the terminal */
export function stringWidth(text: string): number {
    if (ASCII_PRINTABLE.test(text)) return text.length
    let width = 0
    for (const cluster of graphemeClusters(text)) width += getClusterWidth(cluster)
    return width
}

/** The longest start of `text` that fits in `maxWidth` columns, never splitting a character */
export function sliceToWidth(text: string, maxWidth: number): string {
    if (maxWidth <= 0) return ''
    if (ASCII_PRINTABLE.test(text)) return text.length > maxWidth ? text.slice(0, maxWidth) : text
    let width = 0
    let end = 0
    for (const cluster of graphemeClusters(text)) {
        const w = getClusterWidth(cluster)
        if (width + w > maxWidth) break
        width += w
        end += cluster.length
    }
    return end === text.length ? text : text.slice(0, end)
}

/**
 * True when every terminal draws this cell in exactly the columns December counts: one plain
 * character of width 1 from a script that needs no shaping. After any other cell the diff
 * sets the cursor position again, so a terminal that counts differently cannot shift the row.
 */
export function isStableCell(cell: Cell): boolean {
    const char = cell.char
    if (char.length !== 1 || (cell.width ?? 1) !== 1) return char.length === 0
    const code = char.charCodeAt(0)
    if (code < 0x0300) return code !== 0xad
    // Greek, Cyrillic, Armenian
    if (code >= 0x0370 && code <= 0x058f) return true
    // Dashes, quotes, bullets, ellipsis
    if (code >= 0x2010 && code <= 0x2027) return true
    if (code >= 0x2030 && code <= 0x205e) return true
    // Arrows, maths, technical signs, box drawing, blocks, shapes, dingbats, braille
    if (code >= 0x2190 && code <= 0x28ff) return true
    return false
}

/** Zero-width format characters with no drawing of their own. Terminals disagree on their width. */
const INVISIBLE_FORMAT = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
/** Escape sequences: CSI, OSC (ended by BEL or ST), charset selection, and two-character escapes */
const ESCAPE_SEQUENCE =
    // eslint-disable-next-line no-control-regex
    /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\^_`a-z{|}~=>78]?/g
// eslint-disable-next-line no-control-regex
const OTHER_CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g
const COMBINING_ACCENT = /[\u0300-\u036f]/
const NEEDS_CLEANING =
    // eslint-disable-next-line no-control-regex
    /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/

/**
 * Text that is safe to put in cells: escape sequences and control characters are removed (a
 * raw one would move the terminal's cursor or change its colors), and each tab becomes spaces
 * up to the next tab stop of its line. Line breaks stay. Clean text is returned as it is.
 */
export function sanitizeText(text: string, tabWidth = 4): string {
    // A letter and its accent as one code point, where Unicode has one: every terminal then
    // counts the pair as one column
    if (text && COMBINING_ACCENT.test(text)) text = text.normalize('NFC')
    if (!text || !NEEDS_CLEANING.test(text)) return text
    let out = text
    if (out.includes('\x1b')) out = out.replace(ESCAPE_SEQUENCE, '')
    out = out.replace(OTHER_CONTROL, '').replace(INVISIBLE_FORMAT, '')
    if (!out.includes('\t')) return out

    let result = ''
    let lineStart = 0
    let from = 0
    for (let i = 0; i < out.length; i++) {
        const ch = out.charCodeAt(i)
        if (ch === 0x0a) {
            result += out.slice(from, i + 1)
            from = i + 1
            lineStart = result.length
        } else if (ch === 0x09) {
            result += out.slice(from, i)
            from = i + 1
            const column = stringWidth(result.slice(lineStart))
            result += ' '.repeat(tabWidth - (column % tabWidth))
        }
    }
    return result + out.slice(from)
}
