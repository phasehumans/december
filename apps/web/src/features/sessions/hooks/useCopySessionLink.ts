import React from 'react'

import type { BackendSession } from '@/features/sessions/api/session'

import { sessionPath } from '@/features/sessions/lib/sessionLinks'

// no dialogs here: the list rows import this, and a row must not load the modals (react-dom)

/** how long "Link copied" shows before the menu closes */
export const LINK_COPIED_MS = 700

/** the dialogs of the ⋯ menu that are about one session */
export type SessionDialogKind = 'insights' | 'feedback' | 'report'

export type OpenSessionDialog = (
    kind: SessionDialogKind,
    sessionId: string,
    session?: BackendSession | null
) => void

/** copies the link of the session page. true when it is on the clipboard */
export const copySessionLink = async (sessionId: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(`${window.location.origin}${sessionPath(sessionId)}`)
        return true
    } catch (error) {
        console.warn('[copySessionLink] could not copy the session link', error)
        return false
    }
}

/**
 * Copy link for a menu row: copies, shows "Link copied" for a moment, then runs `onDone`
 * (closes the menu), like the workspace ⋯ menu
 */
export const useCopySessionLink = (onDone: () => void) => {
    const [isLinkCopied, setIsLinkCopied] = React.useState(false)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )
    const copyLink = (sessionId: string) => {
        void copySessionLink(sessionId).then((copied) => {
            if (!copied) return
            setIsLinkCopied(true)
            timer.current = setTimeout(() => {
                setIsLinkCopied(false)
                onDone()
            }, LINK_COPIED_MS)
        })
    }
    return { isLinkCopied, copyLink }
}
