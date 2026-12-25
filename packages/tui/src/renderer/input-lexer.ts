/**
 * Splits a raw stdin chunk into individual key events and ANSI escape sequences.
 * This ensures multi-sequence bursts from high-speed trackpad gestures, mouse wheels,
 * or fast key combinations are not dropped or corrupted.
 */
export function splitInputSequences(raw: string): string[] {
    if (!raw || raw.length === 0) {
        return []
    }

    // Fast path: pure text without any escape characters
    if (!raw.includes('\x1b')) {
        // If there are control characters mixed with normal text, split control characters
        const sequences: string[] = []
        let textBuf = ''

        for (let i = 0; i < raw.length; i++) {
            const code = raw.charCodeAt(i)
            // Separate Ctrl+C (\x03), Return (\r, \n), Tab (\t), Backspace (\x7f, \b)
            if (code < 32 || code === 127) {
                if (textBuf.length > 0) {
                    sequences.push(textBuf)
                    textBuf = ''
                }
                sequences.push(raw[i]!)
            } else {
                textBuf += raw[i]
            }
        }

        if (textBuf.length > 0) {
            sequences.push(textBuf)
        }

        return sequences
    }

    const sequences: string[] = []
    let i = 0

    while (i < raw.length) {
        if (raw[i] === '\x1b') {
            // Check if there is a following sequence
            if (i + 1 >= raw.length) {
                sequences.push('\x1b')
                i += 1
                continue
            }

            const next = raw[i + 1]

            // 1. CSI sequence: \x1b[...
            if (next === '[') {
                // Bracketed paste: \x1b[200~ <pasted text> \x1b[201~
                if (raw.slice(i, i + 6) === '\x1b[200~') {
                    const pasteEnd = raw.indexOf('\x1b[201~', i + 6)
                    if (pasteEnd !== -1) {
                        sequences.push(raw.slice(i, pasteEnd + 6))
                        i = pasteEnd + 6
                        continue
                    }
                }

                // SGR Mouse: \x1b[<digits;digits;digits[Mm]
                if (raw[i + 2] === '<') {
                    let endIdx = i + 3
                    while (endIdx < raw.length && raw[endIdx] !== 'M' && raw[endIdx] !== 'm') {
                        endIdx++
                    }
                    if (endIdx < raw.length) {
                        sequences.push(raw.slice(i, endIdx + 1))
                        i = endIdx + 1
                        continue
                    }
                }

                // Standard CSI: \x1b[ [0-9;:?]* [A-Za-z~]
                let endIdx = i + 2
                while (
                    endIdx < raw.length &&
                    ((raw.charCodeAt(endIdx) >= 48 && raw.charCodeAt(endIdx) <= 57) || // 0-9
                        raw[endIdx] === ';' ||
                        raw[endIdx] === ':' ||
                        raw[endIdx] === '?')
                ) {
                    endIdx++
                }

                if (endIdx < raw.length) {
                    const finalChar = raw[endIdx]!
                    if (
                        (finalChar >= 'A' && finalChar <= 'Z') ||
                        (finalChar >= 'a' && finalChar <= 'z') ||
                        finalChar === '~'
                    ) {
                        sequences.push(raw.slice(i, endIdx + 1))
                        i = endIdx + 1
                        continue
                    }
                }

                // Fallback for incomplete or standalone CSI
                sequences.push(raw.slice(i, Math.min(raw.length, i + 2)))
                i = Math.min(raw.length, i + 2)
                continue
            }

            // 2. SS3 sequence: \x1bO[A-Za-z]
            if (next === 'O' && i + 2 < raw.length) {
                sequences.push(raw.slice(i, i + 3))
                i += 3
                continue
            }

            // 3. Escape + single key: \x1b.
            sequences.push(raw.slice(i, i + 2))
            i += 2
            continue
        }

        // Non-escape character: collect text or single control char
        const code = raw.charCodeAt(i)
        if (code < 32 || code === 127) {
            sequences.push(raw[i]!)
            i += 1
        } else {
            let nextEsc = raw.indexOf('\x1b', i)
            if (nextEsc === -1) nextEsc = raw.length

            // Find if there's any control character before next escape
            let endText = nextEsc
            for (let c = i; c < nextEsc; c++) {
                const charCode = raw.charCodeAt(c)
                if (charCode < 32 || charCode === 127) {
                    endText = c
                    break
                }
            }

            sequences.push(raw.slice(i, endText))
            i = endText
        }
    }

    return sequences
}

/** One report of the mouse in the SGR form: `\x1b[<code;column;row` and `M`, or `m` for a release */
interface MouseReport {
    kind: 'press' | 'drag' | 'release' | 'wheel'
    /** 0 left, 1 middle, 2 right, 3 none. For a wheel: 0 up, 1 down, 2 left, 3 right. */
    button: number
    /** The screen cell under the pointer, counted from 0 */
    x: number
    y: number
    shift: boolean
    alt: boolean
    ctrl: boolean
}

/** Reads one SGR mouse sequence, or returns null when `seq` is not one */
export function parseMouseReport(seq: string): MouseReport | null {
    // eslint-disable-next-line no-control-regex
    const match = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(seq)
    if (!match) return null
    const code = Number(match[1])
    const report = {
        // Buttons past the first three (back, forward) are not the left button
        button: (code & 3) + (code & 128 ? 8 : 0),
        x: Math.max(0, Number(match[2]) - 1),
        y: Math.max(0, Number(match[3]) - 1),
        shift: (code & 4) !== 0,
        alt: (code & 8) !== 0,
        ctrl: (code & 16) !== 0,
    }
    if (code & 64) return { kind: 'wheel', ...report }
    if (match[4] === 'm') return { kind: 'release', ...report }
    return { kind: code & 32 ? 'drag' : 'press', ...report }
}

/**
 * The kitty keyboard protocol (#622). With flag 1 ("disambiguate escape codes") pushed, the
 * terminal sends modified keys as CSI u: `\x1b[<code>;<modifiers>u`. The app handles keys
 * by their legacy bytes, so these are turned back into them here. Modified Enter keeps its
 * CSI u form: the newline keys and send now (ctrl+shift+enter) use it.
 */
export const KITTY_KEYBOARD_PUSH = '\x1b[>1u'
export const KITTY_KEYBOARD_QUERY = '\x1b[?u'
export const KITTY_KEYBOARD_POP = '\x1b[<u'

const KITTY_SHIFT = 1
const KITTY_ALT = 2
const KITTY_CTRL = 4
/** caps lock (64) and num lock (128) do not change what a key means */
const KITTY_LOCKS = 64 | 128
/** the keypad Enter key, from the protocol's private use area */
const KITTY_KP_ENTER = 57414

/** The flags in the terminal's answer to KITTY_KEYBOARD_QUERY (`\x1b[?<flags>u`), or null */
export function parseKeyboardModeReply(seq: string): number | null {
    // eslint-disable-next-line no-control-regex
    const match = /^\x1b\[\?(\d+)u$/.exec(seq)
    return match ? Number(match[1]) : null
}

/** The legacy bytes of a ctrl+key, or null when the key has none */
function ctrlByte(code: number): string | null {
    if (code === 32) return '\x00' // ctrl+space
    const lower = code >= 65 && code <= 90 ? code + 32 : code
    if (lower >= 97 && lower <= 122) return String.fromCharCode(lower - 96)
    // ctrl+[ \ ] ^ _ and ctrl+/ (sent as ctrl+_ by legacy terminals)
    if (code >= 91 && code <= 95) return String.fromCharCode(code - 64)
    if (code === 47) return '\x1f'
    return null
}

/**
 * Turns one kitty CSI u key (and the CSI u form some terminals use for shift+tab) into the
 * legacy bytes. Any other sequence comes back as it was. Returns an empty string for a key
 * that has no legacy form, so it is ignored, not typed.
 */
export function normalizeKittyKey(seq: string): string {
    // eslint-disable-next-line no-control-regex
    const match = /^\x1b\[(\d+)(?::\d*)*(?:;(\d+)(?::\d+)?)?u$/.exec(seq)
    if (!match) return seq
    let code = Number(match[1])
    const mods = Math.max(0, Number(match[2] ?? '1') - 1) & ~KITTY_LOCKS
    const shift = (mods & KITTY_SHIFT) !== 0
    const alt = (mods & KITTY_ALT) !== 0
    const ctrl = (mods & KITTY_CTRL) !== 0
    // super, hyper and meta are not keys the app knows
    if (mods & ~(KITTY_SHIFT | KITTY_ALT | KITTY_CTRL)) return ''
    if (code === KITTY_KP_ENTER) code = 13

    if (code === 13) {
        // Enter: plain stays \r; a modified Enter keeps the CSI u form the app handles
        return mods === 0 ? '\r' : `\x1b[13;${mods + 1}u`
    }
    if (code === 27) return alt ? '\x1b\x1b' : '\x1b'
    if (code === 9) return shift ? '\x1b[Z' : alt ? '\x1b\t' : '\t'
    if (code === 127) {
        if (ctrl) return '\x08'
        return alt ? '\x1b\x7f' : '\x7f'
    }
    // Text keys (and private use keys, such as other keypad keys)
    if (code < 32 || code >= 57344) return ''

    let out: string
    if (ctrl) {
        const byte = ctrlByte(code)
        if (byte === null) return ''
        out = byte
    } else {
        const ch = String.fromCodePoint(code)
        out = shift ? ch.toUpperCase() : ch
    }
    return alt ? `\x1b${out}` : out
}
