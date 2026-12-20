import { QueryClientContext } from '@tanstack/react-query'
import React from 'react'

import { prefetchSessionDetail } from '../lib/sessionDetailCache'

/** a pointer that rests this long on a row means a click is likely: the session is read */
const HOVER_PREFETCH_MS = 80

/** the attributes a session row carries so its list can read it before the click */
export const sessionPrefetchAttrs = (
    sessionId: string | null | undefined,
    row?: { vmStatus?: string | null } | null
) => ({
    'data-prefetch-session': sessionId ?? undefined,
    'data-prefetch-vm': row?.vmStatus ?? undefined,
})

const rowOf = (target: EventTarget | null) =>
    target instanceof Element
        ? target.closest<HTMLElement>('[data-prefetch-session]')
        : (null as HTMLElement | null)

/**
 * P1: handlers for a list of session rows (each row has sessionPrefetchAttrs). They read a
 * session before its row is clicked, so it opens at once: a hover after a short rest, and a
 * press or keyboard focus at once (a tap has no hover, but the press comes about 100 ms
 * before the click). One set of handlers on the list, not one per row.
 */
export const useSessionPrefetch = () => {
    // no provider (a list drawn on its own, as in a test): nothing is read ahead
    const queryClient = React.useContext(QueryClientContext)
    const timerRef = React.useRef<number | null>(null)
    const hoveredRef = React.useRef<HTMLElement | null>(null)

    React.useEffect(
        () => () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        },
        []
    )

    return React.useMemo(() => {
        const read = (row: HTMLElement | null) => {
            const sessionId = row?.dataset.prefetchSession
            if (!sessionId || !queryClient) return
            prefetchSessionDetail(queryClient, sessionId, {
                vmStatus: row?.dataset.prefetchVm ?? null,
            })
        }
        const cancel = () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current)
            timerRef.current = null
        }
        return {
            onPointerOver: (event: React.PointerEvent) => {
                if (event.pointerType !== 'mouse') return
                const row = rowOf(event.target)
                if (row === hoveredRef.current) return
                hoveredRef.current = row
                cancel()
                if (row) timerRef.current = window.setTimeout(() => read(row), HOVER_PREFETCH_MS)
            },
            onPointerLeave: () => {
                hoveredRef.current = null
                cancel()
            },
            onPointerDown: (event: React.PointerEvent) => read(rowOf(event.target)),
            onFocus: (event: React.FocusEvent) => read(rowOf(event.target)),
        }
    }, [queryClient])
}
