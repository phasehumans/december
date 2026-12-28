import React from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { CONNECTIONS_BASE_PATH } from '../lib/paths'

import type { ConnectionsSection, ConnectionsTab } from '../types'

import { readIsPhone } from '@/shared/lib/useIsPhone'

/** location state of an item page: the path it was opened from */
const FROM_TAB = 'fromConnectionsTab'

/** the location state of the page on screen. a popup over the page has none */
const routerState = () =>
    (window.history.state as { usr?: Record<string, unknown> | null } | null)?.usr ?? null

/** links inside the connections page, plus the ?add flag that opens a tab's add modal */
export const useConnectionsNav = () => {
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const addParam = searchParams.get('add')

    const toTab = React.useCallback(
        (tab: ConnectionsTab) => {
            const path = `${CONNECTIONS_BASE_PATH}/${tab}`
            if (!readIsPhone()) return navigate(path)
            // phones: the tabs share one back step (B9-A), as the tabs of a session do. an item
            // opened from its tab goes back to it, so the tab is not in the history twice
            const state = routerState()
            if (state?.[FROM_TAB] === path) return navigate(-1)
            navigate(path, { replace: true, state: { ...state, [FROM_TAB]: undefined } })
        },
        [navigate]
    )
    const toItem = React.useCallback(
        (section: ConnectionsSection, id: string, options?: { replace?: boolean }) =>
            navigate(`${CONNECTIONS_BASE_PATH}/${section}/${encodeURIComponent(id)}`, {
                ...options,
                // an item in place of another one still has the tab of the first one behind it
                state: options?.replace ? routerState() : { [FROM_TAB]: window.location.pathname },
            }),
        [navigate]
    )
    const openAdd = React.useCallback(
        (kind = '1') =>
            setSearchParams(
                (prev) => {
                    const next = new URLSearchParams(prev)
                    next.set('add', kind)
                    return next
                },
                { replace: true }
            ),
        [setSearchParams]
    )
    const closeAdd = React.useCallback(
        () =>
            setSearchParams(
                (prev) => {
                    const next = new URLSearchParams(prev)
                    next.delete('add')
                    return next
                },
                { replace: true }
            ),
        [setSearchParams]
    )

    return { navigate, toTab, toItem, addParam, openAdd, closeAdd }
}
