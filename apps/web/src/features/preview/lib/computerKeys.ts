/**
 * MB4-B: the keys a phone sends to the computer. A phone has no real keyboard, so the key row
 * and the phone's own keyboard send X11 keysyms through noVNC (`RFB.sendKey`)
 */

/** X11 keysyms of the key row */
export const XK = {
    BackSpace: 0xff08,
    Tab: 0xff09,
    Return: 0xff0d,
    Escape: 0xff1b,
    Left: 0xff51,
    Up: 0xff52,
    Right: 0xff53,
    Down: 0xff54,
} as const

/**
 * the keysym of one typed character: Latin-1 is its own code, every other character is
 * 0x01000000 + its Unicode code point (the X11 rule noVNC's keysymdef falls back to)
 */
export const keysymOfChar = (char: string): number | null => {
    if (char === '\n' || char === '\r') return XK.Return
    if (char === '\t') return XK.Tab
    const code = char.codePointAt(0)
    if (code === undefined || code < 0x20 || (code >= 0x7f && code < 0xa0)) return null
    return code <= 0xff ? code : 0x01000000 + code
}

/**
 * what the phone's keyboard did to the hidden field: the characters it took away from the end
 * (Backspace, or an autocorrect that rewrote the word) and the text it put there
 */
export const diffTyped = (before: string, after: string) => {
    let same = 0
    const most = Math.min(before.length, after.length)
    while (same < most && before[same] === after[same]) same += 1
    return {
        // counted in characters, not UTF-16 units: one Backspace takes one emoji
        backspaces: Array.from(before.slice(same)).length,
        text: after.slice(same),
    }
}
