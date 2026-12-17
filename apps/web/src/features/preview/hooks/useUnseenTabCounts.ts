import React from 'react'

import type { WorkspaceTabId } from '@/features/preview/components/WorkspaceHeaderViewTabs'

type CountedTab = 'changes' | 'artifacts'
type Counts = Record<CountedTab, number>

/** the counts load after the panel opens: what arrives in this time is not "new" */
const SETTLE_MS = 2500
const COUNTED: CountedTab[] = ['changes', 'artifacts']

/** the counts the user has seen, after this render's counts and open tab */
export const nextSeenCounts = (
    seen: Counts,
    counts: Counts,
    shownTab: WorkspaceTabId,
    isSettling: boolean
): Counts => {
    const next = { ...seen }
    for (const tab of COUNTED) {
        // an open tab is seen, and a count that fell has nothing new in it
        if (isSettling || tab === shownTab || counts[tab] < seen[tab]) next[tab] = counts[tab]
    }
    return next.changes === seen.changes && next.artifacts === seen.artifacts ? seen : next
}

/**
 * WK7-B: which of the counted tabs (Changes, Artifacts) have a count that grew while
 * another tab was open. The mark goes when the tab is opened. `sessionKey`: the counts of
 * another session load again, and are not "new" either.
 */
export const useUnseenTabCounts = (
    shownTab: WorkspaceTabId,
    counts: Counts,
    sessionKey?: string
): Partial<Record<WorkspaceTabId, boolean>> => {
    const { changes, artifacts } = counts
    const [seen, setSeen] = React.useState<Counts>({ changes, artifacts })
    const [isSettled, setIsSettled] = React.useState(false)

    React.useEffect(() => {
        setIsSettled(false)
        const timer = window.setTimeout(() => setIsSettled(true), SETTLE_MS)
        return () => window.clearTimeout(timer)
    }, [sessionKey])

    React.useEffect(() => {
        setSeen((prev) => nextSeenCounts(prev, { changes, artifacts }, shownTab, !isSettled))
    }, [changes, artifacts, shownTab, isSettled])

    return React.useMemo(
        () => ({
            changes: isSettled && shownTab !== 'changes' && changes > seen.changes,
            artifacts: isSettled && shownTab !== 'artifacts' && artifacts > seen.artifacts,
        }),
        [shownTab, changes, artifacts, seen, isSettled]
    )
}
