import { requestHomePrefill } from '@/features/home/prefill'
import { isInstalledApp } from '@/shared/lib/installApp'

// "Share to December" (Android): the manifest's share_target opens the installed app as
// /?share_title=...&share_text=...&share_url=... The text goes into the Home prompt box.
// Nothing is sent before the user presses Send.

/** the names the manifest gives to the three shared fields */
const SHARE_PARAMS = ['share_title', 'share_text', 'share_url'] as const

/**
 * The prompt text of a share: title, text and link, one a line. Null when the address has no
 * share. Android puts a shared link in "text", and some apps send the same value in two
 * fields, so a value that is part of another one is left out.
 */
export const sharedPromptOf = (search: string): string | null => {
    const params = new URLSearchParams(search)
    if (!SHARE_PARAMS.some((name) => params.has(name))) return null
    let parts: string[] = []
    for (const name of SHARE_PARAMS) {
        const value = (params.get(name) || '').trim()
        if (!value) continue
        parts = parts.filter((part) => !value.includes(part))
        if (!parts.some((part) => part.includes(value))) parts.push(value)
    }
    return parts.join('\n')
}

/**
 * Reads a share on the app's root, takes it out of the address and hands the text to the
 * Home prompt box. Call it once, before the router starts. Only the installed app takes a
 * share: a link opened in a browser tab does not fill the box.
 */
export const takeSharedPrompt = (): void => {
    if (typeof window === 'undefined') return
    try {
        const url = new URL(window.location.href)
        if (url.pathname !== '/' || !isInstalledApp()) return
        const prompt = sharedPromptOf(url.search)
        if (prompt === null) return
        for (const name of SHARE_PARAMS) url.searchParams.delete(name)
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
        if (prompt) requestHomePrefill({ prompt })
    } catch {
        // Intentionally swallowed: a bad address only loses the shared text; the app works as usual
    }
}
