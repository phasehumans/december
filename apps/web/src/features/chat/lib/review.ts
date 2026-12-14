/**
 * A review from the Changes tab (review LA5EHhuK4r44iezhV4JbJT, RV): line comments and a
 * note, sent to December as one prompt. The prompt text is what the agent reads; the
 * comments also go with the message as a `review` block, so the chat shows them as a card.
 */

/** one comment: a file, its lines (none for a whole file) and the text */
export interface ReviewComment {
    path: string
    /** new-file lines; old-file lines when the comment is on deleted lines */
    startLine?: number
    endLine?: number
    side?: 'old' | 'new'
    /** the code the comment is about, as the diff showed it */
    quote?: string
    text: string
}

export interface ReviewPayload {
    comments: ReviewComment[]
    note?: string
}

/** at most this many comments go in one review (the server keeps no more) */
export const MAX_REVIEW_COMMENTS = 50

/** "src/a.ts:47", "src/a.ts:46-48", or the path alone for a whole-file comment */
export const reviewPlace = (comment: Pick<ReviewComment, 'path' | 'startLine' | 'endLine'>) => {
    const { path, startLine, endLine } = comment
    if (!startLine) return path
    return endLine && endLine !== startLine
        ? `${path}:${startLine}-${endLine}`
        : `${path}:${startLine}`
}

/** "Line 47", "Lines 46-48", "Whole file" (BX5) */
export const reviewLineLabel = (comment: Pick<ReviewComment, 'startLine' | 'endLine'>) => {
    const { startLine, endLine } = comment
    if (!startLine) return 'Whole file'
    return endLine && endLine !== startLine ? `Lines ${startLine}-${endLine}` : `Line ${startLine}`
}

/** the empty comment box (CB3-B): "Comment on line 47", "Comment on lines 46-48", "Comment on this file" */
export const commentPlaceholder = (comment: Pick<ReviewComment, 'startLine' | 'endLine'>) => {
    const { startLine, endLine } = comment
    if (!startLine) return 'Comment on this file'
    return endLine && endLine !== startLine
        ? `Comment on lines ${startLine}-${endLine}`
        : `Comment on line ${startLine}`
}

const QUOTE_LINES_MAX = 12

/** the prompt December reads: each comment with its place and quoted code, then the note */
export const formatReviewPrompt = (review: ReviewPayload): string => {
    const { comments, note } = review
    const count = `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`
    const parts = [`Review of your changes (${count})`]
    for (const comment of comments) {
        const lines = [reviewPlace(comment)]
        if (comment.side === 'old') lines[0] += ' (deleted lines)'
        if (comment.quote) {
            const quoted = comment.quote.split('\n')
            for (const line of quoted.slice(0, QUOTE_LINES_MAX)) lines.push(`> ${line}`)
            if (quoted.length > QUOTE_LINES_MAX) lines.push('> …')
        }
        lines.push(comment.text.trim())
        parts.push(lines.join('\n'))
    }
    if (note?.trim()) parts.push(note.trim())
    return parts.join('\n\n')
}

/** the review on a message read from the server: its `review` block, checked */
export const reviewOfBlocks = (blocks: unknown): ReviewPayload | null => {
    if (!Array.isArray(blocks)) return null
    const block = blocks.find(
        (item): item is { type: 'review'; comments: unknown; note?: unknown } =>
            Boolean(item) &&
            typeof item === 'object' &&
            (item as { type?: unknown }).type === 'review'
    )
    if (!block || !Array.isArray(block.comments)) return null
    const comments = block.comments.filter(
        (comment): comment is ReviewComment =>
            Boolean(comment) &&
            typeof (comment as ReviewComment).path === 'string' &&
            typeof (comment as ReviewComment).text === 'string'
    )
    if (comments.length === 0) return null
    return {
        comments,
        ...(typeof block.note === 'string' && block.note ? { note: block.note } : {}),
    }
}

const SEND_REVIEW_EVENT = 'december:send-review'

interface SendReviewDetail {
    sessionId: string
    review: ReviewPayload
}

/**
 * Asks the chat of the open session to send a review, the way the prompt box sends a
 * message (now, to the running agent, or queued). True when a chat took it.
 */
export const requestReviewSend = (sessionId: string, review: ReviewPayload): boolean => {
    if (typeof window === 'undefined') return false
    const event = new CustomEvent<SendReviewDetail>(SEND_REVIEW_EVENT, {
        detail: { sessionId, review },
        cancelable: true,
    })
    // the chat calls preventDefault when it sends the review
    return !window.dispatchEvent(event)
}

/** the chat side: calls `send` for a review of `sessionId`. Returns the unsubscribe */
export const onReviewSendRequest = (
    sessionId: string | null | undefined,
    send: (review: ReviewPayload) => void
) => {
    if (typeof window === 'undefined' || !sessionId) return () => {}
    const listener = (event: Event) => {
        const detail = (event as CustomEvent<SendReviewDetail>).detail
        if (!detail || detail.sessionId !== sessionId) return
        event.preventDefault()
        send(detail.review)
    }
    window.addEventListener(SEND_REVIEW_EVENT, listener)
    return () => window.removeEventListener(SEND_REVIEW_EVENT, listener)
}

/**
 * Scrolls the chat to the last review card that holds this comment and marks it for a
 * moment ("View in chat" on a sent comment in Changes, CM4-B). Phones switch to the Chat
 * tab first, so the card is looked for a moment later.
 */
export const showReviewInChat = (text: string) => {
    if (typeof document === 'undefined') return
    window.setTimeout(() => {
        const cards = Array.from(
            document.querySelectorAll<HTMLElement>('[data-testid="review-card"]')
        )
        // a folded card does not show its comments: the last card is the review sent last
        const card =
            [...cards].reverse().find((item) => item.textContent?.includes(text)) ?? cards.at(-1)
        if (!card) return
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
        card.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
        if (still || typeof card.animate !== 'function') return
        card.animate(
            [{ boxShadow: '0 0 0 1px #8E8D8C' }, { boxShadow: '0 0 0 1px rgba(142,141,140,0)' }],
            { duration: 1600, easing: 'ease-out' }
        )
    }, 160)
}
