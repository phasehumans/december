import { newestSentence as newestThoughtSentence, THOUGHT_HEADING } from '@december/shared/thought'

import { sanitizeText, stringWidth } from '../renderer/cell'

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

/** The newest complete sentence of a thought, for the loader (L1-B, C1), in terminal columns */
export const newestSentence = (raw: string, settled = false): string =>
    newestThoughtSentence(sanitizeText(raw), settled, stringWidth)
