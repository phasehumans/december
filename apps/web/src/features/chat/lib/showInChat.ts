/** scrolls the chat to one of its rows and marks it for a moment */
export const landOnChatRow = (row: HTMLElement) => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    row.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
    if (still || typeof row.animate !== 'function') return
    row.animate(
        [{ boxShadow: '0 0 0 1px #8E8D8C' }, { boxShadow: '0 0 0 1px rgba(142,141,140,0)' }],
        { duration: 1600, easing: 'ease-out' }
    )
}

/** a phone shows its Chat tab first, so the row is looked for a moment later */
export const CHAT_SHOW_WAIT_MS = 160

/**
 * Scrolls the chat to a message of the user ("View in chat" on a change in the Editor).
 * `fromEnd` is its place among the user's messages, counted from the last one (0).
 */
export const showMessageInChat = (fromEnd: number) => {
    if (typeof document === 'undefined') return
    window.setTimeout(() => {
        // the attribute of ChatScrollRuler's USER_MESSAGE_ATTR
        const rows = document.querySelectorAll<HTMLElement>('[data-user-message]')
        const row = rows[rows.length - 1 - fromEnd]
        if (row) landOnChatRow(row)
    }, CHAT_SHOW_WAIT_MS)
}
