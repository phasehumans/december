import React from 'react'

import { screenAPI } from '@/features/preview/api/screen'
import {
    SCREEN_SIZE_SLACK_PX,
    screenSizeOf,
    tabScreenSize,
    updateComputerScreen,
} from '@/features/preview/lib/computerScreen'

/** SZ1-C: the size is sent this long after the stage stops changing */
export const SCREEN_FIT_WAIT_MS = 1000

/** POST /screen/size, and the store takes the size the server answers */
export const sendScreenSize = async (
    sessionId: string,
    size: { width: number; height: number; source: 'tab' | 'user'; fit?: boolean }
) => {
    const result = await screenAPI.setSize(sessionId, size)
    const saved = screenSizeOf(result)
    if (saved) updateComputerScreen(sessionId, { size: saved })
    return result
}

/**
 * SZ1-C: the screen takes the Computer tab's shape. 1 s after the stage stops changing size
 * (open, resize, Focus, Pop out, full screen) the tab's size goes to the server, only while
 * `enabled` (the screen is live, the tab shows, not a phone), never while the user's own pick
 * holds (Q1), and only when it is more than 16 px away from the screen's size now
 */
export const useScreenFit = ({
    sessionId,
    enabled,
    stage,
    current,
    pickedByUser,
}: {
    sessionId: string | null | undefined
    enabled: boolean
    stage: { width: number; height: number }
    current: { width: number; height: number }
    pickedByUser: boolean
}) => {
    const target = tabScreenSize(stage)
    const targetWidth = target?.width ?? 0
    const targetHeight = target?.height ?? 0
    const isFar =
        Math.abs(targetWidth - current.width) > SCREEN_SIZE_SLACK_PX ||
        Math.abs(targetHeight - current.height) > SCREEN_SIZE_SLACK_PX
    const shouldSend = Boolean(sessionId && enabled && target && !pickedByUser && isFar)
    // the size last sent: a failed or refused one is not sent again for the same stage
    const sentRef = React.useRef<string | null>(null)

    React.useEffect(() => {
        if (!shouldSend || !sessionId) return
        const key = `${targetWidth}x${targetHeight}`
        if (sentRef.current === key) return
        const timer = setTimeout(() => {
            sentRef.current = key
            sendScreenSize(sessionId, {
                width: targetWidth,
                height: targetHeight,
                source: 'tab',
            }).catch((error: unknown) => {
                console.warn('[computer] could not fit the screen to the tab', error)
            })
        }, SCREEN_FIT_WAIT_MS)
        return () => clearTimeout(timer)
        // the stage's own size restarts the wait while it changes
    }, [shouldSend, sessionId, targetWidth, targetHeight, stage.width, stage.height])

    /** ⋯ > Screen size > Fit the tab: the tab's shape again, and the user's pick ends */
    const fitNow = React.useCallback(async () => {
        if (!sessionId || !target) return
        sentRef.current = `${target.width}x${target.height}`
        await sendScreenSize(sessionId, { ...target, source: 'tab', fit: true })
    }, [sessionId, target])

    return { target, fitNow }
}
