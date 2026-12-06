import React from 'react'

import {
    getScreenSnapshot,
    subscribeScreen,
    type ScreenSnapshot,
} from '@/features/preview/lib/screenFeed'

const OFF: ScreenSnapshot = { frame: null, status: 'idle' }

/** the live picture of the agent's browser, watched only while `active` */
export const useScreenFeed = (sessionId: string | null | undefined, active: boolean) => {
    const [snapshot, setSnapshot] = React.useState<ScreenSnapshot>(() =>
        sessionId ? getScreenSnapshot(sessionId) : OFF
    )

    React.useEffect(() => {
        if (!sessionId || !active) {
            setSnapshot(sessionId ? { ...getScreenSnapshot(sessionId), status: 'idle' } : OFF)
            return
        }
        setSnapshot(getScreenSnapshot(sessionId))
        return subscribeScreen(sessionId, () => setSnapshot(getScreenSnapshot(sessionId)))
    }, [sessionId, active])

    return snapshot
}
