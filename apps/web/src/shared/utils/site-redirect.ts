// The site's home page (trydecember.com) sends a visitor with the december_logged_in cookie
// here as /?from=site (22 Dec 2026). The cookie can outlive the session (a sign-out on
// another device, a session ended on the server). Then the app finds no session, and the
// visitor goes back to the site, not to /signup: the app clears the cookie first, so the site
// shows its page and does not send the visitor here again.

let cameFromSite = false

/**
 * Reads ?from=site on the app's root and takes it out of the address. Call it once, before
 * the router starts.
 */
export const takeSiteRedirectMark = (): void => {
    if (typeof window === 'undefined') return
    try {
        const url = new URL(window.location.href)
        if (url.pathname !== '/' || url.searchParams.get('from') !== 'site') return
        cameFromSite = true
        url.searchParams.delete('from')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    } catch {
        // Intentionally swallowed: a bad address only keeps the mark out; the app works as usual
    }
}

/** True when this visit came from the site's signed-in redirect */
export const cameFromSiteRedirect = (): boolean => cameFromSite
