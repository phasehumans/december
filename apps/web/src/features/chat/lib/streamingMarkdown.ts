/**
 * The reply while it streams: markdown cut off in the middle of a mark. Without this a reply
 * shows "**word" as raw stars for a moment and then snaps to bold, or a lone "-" on its own
 * line turns the line above into a heading until the list item comes.
 */

const FENCE = /^\s*(```|~~~)/gm
/** a last line with only the start of a list item, a heading or a quote */
const OPEN_MARKER_LINE = /\n[ \t]*(?:[-*+]|#{1,6}|\d{1,9}[.)]|>)[ \t]*$/

/** the text with an unclosed bold or inline code closed, and a lone marker line held back */
export const tidyStreamingMarkdown = (text: string): string => {
    // inside an open code fence the rest is code: nothing to close
    if ((text.match(FENCE)?.length ?? 0) % 2 === 1) return text

    let out = text.replace(OPEN_MARKER_LINE, '')

    // only the last paragraph can hold a mark that is still open
    const tail = out.slice(out.lastIndexOf('\n\n') + 1)

    // a mark with nothing after it yet is held back, not drawn empty
    if ((tail.match(/`/g)?.length ?? 0) % 2 === 1) {
        return out.endsWith('`') ? out.slice(0, -1) : `${out}\``
    }
    if ((tail.replace(/`[^`]*`/g, '').match(/\*\*/g)?.length ?? 0) % 2 === 1) {
        // a closing ** after a space would not close: it goes right after the last word
        out = out.endsWith('**') ? out.slice(0, -2) : `${out.trimEnd()}**`
    }
    return out
}
