import { sanitizeText, stringWidth } from '../renderer/cell'

/** A heading on its own line: "**Check the session**" or "## Check the session" */
const THOUGHT_HEADING = /^(?:\*\*([^*]+)\*\*:?|#{1,6}\s+(.+))$/

/**
 * The paragraphs of a thought, in the model's own words (TX6). Only markdown marks go: bold
 * and heading signs. A heading becomes the start of the paragraph after it.
 */
export function thoughtParagraphs(raw: string): string[] {
    const out: string[] = []
    let heading = ''
    for (const line of raw.split(/\r?\n/)) {
        const text = line.trim()
        if (!text) continue
        const match = THOUGHT_HEADING.exec(text)
        if (match) {
            if (heading) out.push(heading)
            heading = (match[1] ?? match[2] ?? '').replace(/\*\*/g, '').trim()
            continue
        }
        const plain = text.replace(/\*\*/g, '').replace(/^#{1,6}\s+/, '')
        if (!plain) continue
        out.push(heading ? `${heading.replace(/[.:]+$/, '')}: ${plain}` : plain)
        heading = ''
    }
    if (heading) out.push(heading)
    return out
}

/** A sentence ends at a mark with a space after it, so "session.ts" stays whole (E1) */
const SENTENCE_END = /[.!?]+["'”’)\]]*(?=\s)|[。！？]+/g
/** A dot after one of these does not end a sentence */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|vs|etc|cf|approx|no)\.$/i
/** Shorter pieces ("Right.", "Hmm...") say nothing alone */
const MIN_SENTENCE_WIDTH = 8

/**
 * The newest complete sentence of a thought, for the loader (L1-B, C1). A line break also ends
 * a sentence, and a heading counts as one (E2). A dot at the very end of the text can be the
 * middle of a file name that still comes in, so it only counts when `settled` says that the
 * text has stopped. '' when no sentence is complete yet.
 */
export function newestSentence(raw: string, settled = false): string {
    const lines = sanitizeText(raw).split(/\r?\n/)
    let newest = ''
    let inCode = false
    const take = (piece: string) => {
        const text = piece.trim().replace(/[.:;,…。\s]+$/, '')
        if (stringWidth(text) >= MIN_SENTENCE_WIDTH) newest = text
    }
    lines.forEach((line, i) => {
        const trimmed = line.trim()
        if (trimmed.startsWith('```')) {
            inCode = !inCode
            return
        }
        if (inCode || !trimmed) return
        const open = i === lines.length - 1
        const heading = THOUGHT_HEADING.exec(trimmed)
        if (heading) {
            // "## Check the" can still grow; "**Check the session**" is closed
            if (heading[1] || !open || settled) take(heading[1] ?? heading[2] ?? '')
            return
        }
        // The end of the line stays: a space after the last dot ends the sentence
        const text = line
            .replace(/^\s*(?:[*•-]\s+|\d+[.)]\s+|#{1,6}\s+)/, '')
            .replace(/\*\*|`/g, '')
        let from = 0
        for (const end of text.matchAll(SENTENCE_END)) {
            const to = end.index + end[0].length
            if (ABBREVIATION.test(text.slice(from, to))) continue
            take(text.slice(from, to))
            from = to
        }
        const rest = text.slice(from)
        if (!open || (settled && /[.!?]["'”’)\]]*$/.test(rest))) take(rest)
    })
    return newest
}
