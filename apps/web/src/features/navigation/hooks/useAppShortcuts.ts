import React from 'react'

import type { ViewState } from '@/app/types'

import { openSuperCrew } from '@/features/supercrew/lib/open'

// the keys that work on every page (desktop). Ctrl K (search) and Ctrl . (sidebar) live with
// their own parts; this hook adds the rest:
// - Ctrl Shift O: new session          - Ctrl ,: settings
// - Ctrl / or ?: the shortcut list     - / : search the list (Sessions, Pull requests)
// - G then H, S, P or C: go to Home, Sessions, Pull requests, or open Super Crew
// Cmd works in place of Ctrl. letter keys never fire while typing, and the editor and the
// terminal keep every key while they have the focus (Ctrl / comments a line there, and the
// shell owns Ctrl keys).

/** how long the second key of a "G then" pair may wait */
const SEQUENCE_MS = 1000

const GO_TO: Record<string, ViewState | 'home'> = {
    h: 'home',
    s: 'sessions',
    p: 'pullrequests',
    c: 'supercrew',
}

/** the search field of a list page carries this attribute, for the / key */
export const LIST_SEARCH_ATTR = 'data-list-search'

const isTypingTarget = (target: EventTarget | null) => {
    const el = target as HTMLElement | null
    if (!el || typeof el.closest !== 'function') return false
    return Boolean(
        el.isContentEditable || el.closest('input, textarea, select, [contenteditable="true"]')
    )
}

/** the code editor and the terminal own their keys while focused */
export const isOwnKeysTarget = (target: EventTarget | null) => {
    const el = target as HTMLElement | null
    if (!el || typeof el.closest !== 'function') return false
    return Boolean(el.closest('.cm-editor, .xterm'))
}

/** a modal or a menu is open: plain letter keys belong to it (a corner card does not count) */
const isLayerOpen = () =>
    Boolean(document.querySelector('[aria-modal="true"], [role="menu"], [role="listbox"]'))

/** the letter of the key, the same on every keyboard layout and with Alt held */
const letterOf = (event: KeyboardEvent) =>
    event.code?.startsWith('Key') ? event.code.slice(3).toLowerCase() : event.key.toLowerCase()

interface AppShortcutsOptions {
    enabled: boolean
    onNewSession: () => void
    onGoHome: () => void
    onNavigate: (target: ViewState) => void
    onOpenShortcuts: () => void
}

export const useAppShortcuts = ({
    enabled,
    onNewSession,
    onGoHome,
    onNavigate,
    onOpenShortcuts,
}: AppShortcutsOptions) => {
    // the newest callbacks, so the listener is added once
    const actionsRef = React.useRef({ onNewSession, onGoHome, onNavigate, onOpenShortcuts })
    React.useEffect(() => {
        actionsRef.current = { onNewSession, onGoHome, onNavigate, onOpenShortcuts }
    }, [onNewSession, onGoHome, onNavigate, onOpenShortcuts])

    React.useEffect(() => {
        if (!enabled) return
        let goPressedAt = 0

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat || event.isComposing) return
            if (isOwnKeysTarget(event.target)) return
            const actions = actionsRef.current
            const mod = event.ctrlKey || event.metaKey
            const letter = letterOf(event)

            if (mod && !event.altKey) {
                if (event.shiftKey && letter === 'o') {
                    event.preventDefault()
                    actions.onNewSession()
                } else if (!event.shiftKey && event.key === ',') {
                    event.preventDefault()
                    actions.onNavigate('profile')
                } else if (!event.shiftKey && event.key === '/') {
                    event.preventDefault()
                    actions.onOpenShortcuts()
                }
                return
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return
            if (isTypingTarget(event.target) || isLayerOpen()) return

            // the second key of G then H, S, P or C
            if (goPressedAt && Date.now() - goPressedAt < SEQUENCE_MS) {
                goPressedAt = 0
                const target = GO_TO[letter]
                if (target) {
                    event.preventDefault()
                    if (target === 'home') actions.onGoHome()
                    // Super Crew opens over the page you are on
                    else if (target === 'supercrew') openSuperCrew()
                    else actions.onNavigate(target)
                    return
                }
            }
            goPressedAt = 0

            if (letter === 'g' && !event.shiftKey) {
                goPressedAt = Date.now()
            } else if (event.key === '?') {
                event.preventDefault()
                actions.onOpenShortcuts()
            } else if (event.key === '/') {
                const search = document.querySelector<HTMLInputElement>(`[${LIST_SEARCH_ATTR}]`)
                if (!search) return
                event.preventDefault()
                search.focus()
                search.select()
            }
        }

        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [enabled])
}
