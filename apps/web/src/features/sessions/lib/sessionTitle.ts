/** a session's new title in one cached list: an array, `{ sessions }` or pages of those */
export const withSessionTitle = (old: any, sessionId: string, title: string): any => {
    const rename = (session: any) =>
        session && session.id === sessionId ? { ...session, title } : session
    if (!old) return old
    if (Array.isArray(old)) return old.map(rename)
    if (Array.isArray(old.sessions)) return { ...old, sessions: old.sessions.map(rename) }
    if (Array.isArray(old.pages)) {
        return {
            ...old,
            pages: old.pages.map((page: any) =>
                page && Array.isArray(page.sessions)
                    ? { ...page, sessions: page.sessions.map(rename) }
                    : page
            ),
        }
    }
    return old
}

/** the `SessionTitle` event of the worker: it named the session after a run */
export const readSessionTitleEvent = (event: unknown, sessionId: string): string | null => {
    const value = event as { type?: unknown; sessionId?: unknown; title?: unknown } | null
    if (value?.type !== 'SessionTitle' || value.sessionId !== sessionId) return null
    const title = typeof value.title === 'string' ? value.title.trim() : ''
    return title || null
}
