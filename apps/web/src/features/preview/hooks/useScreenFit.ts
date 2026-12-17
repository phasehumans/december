import React from 'react'

import { screenAPI } from '@/features/preview/api/screen'
import {
    SCREEN_SIZE_SLACK_PX,
    markTabResize,
    screenSizeOf,
    tabScreenSize,
    updateComputerScreen,
} from '@/features/preview/lib/computerScreen'

/** SZ1-C: the size is sent this long after the stage stops changing */
export const SCREEN_FIT_WAIT_MS = 1000

/** POST /screen/size, and the store takes the size the server answers */
export const sendScreenSize = async (
    sessionId: string,
    size: { width: number; height: number }
) => {
    // ZM2-B: the tab's own resize: a stream that closes for it shows no reconnect
    markTabResize(sessionId)
    const result = await screenAPI.setSize(sessionId, size)
    const saved = screenSizeOf(result)
    if (saved) updateComputerScreen(sessionId, { size: saved })
    return result
}

/**
 * SZ1-C + ZM1-C + ZM2-B: the screen takes the Computer tab's own size. 1 s after the stage
 * stops changing size (the tab opens, a divider drag ends, the window is resized, full screen
 * starts or ends) the tab's size goes to the server once, only while `enabled` (the screen is
 * live, the tab shows, not a phone, no step picture is open), and only when it is more than
 * 16 px away from the screen's size now. While the stage still changes, the picture only
 * scales (noVNC scaleViewport). A size the server did not take is not asked again until the
 * stage changes again. TK1-B: the user picks no size of their own
 */
export const useScreenFit = ({
    sessionId,
    enabled,
    stage,
    current,
    widest,
}: {
    sessionId: string | null | undefined
    enabled: boolean
    stage: { width: number; height: number }
    current: { width: number; height: number }
    /** SP5-B: the widest screen to ask for (1280 in the tab, 1600 in full screen and Pop out) */
    widest?: number
}) => {
    const target = tabScreenSize(stage, widest)
    const targetWidth = target?.width ?? 0
    const targetHeight = target?.height ?? 0
    // the screen's size now, read when the wait ends
    const currentRef = React.useRef(current)
    React.useEffect(() => {
        currentRef.current = current
    }, [current])
    const canSend = Boolean(sessionId && enabled && targetWidth > 0 && targetHeight > 0)

    // every change of the wanted size starts the wait again, so a drag sends nothing until
    // it has stopped for 1 s
    React.useEffect(() => {
        if (!canSend || !sessionId) return
        const timer = setTimeout(() => {
            const now = currentRef.current
            const isFar =
                Math.abs(targetWidth - now.width) > SCREEN_SIZE_SLACK_PX ||
                Math.abs(targetHeight - now.height) > SCREEN_SIZE_SLACK_PX
            if (!isFar) return
            sendScreenSize(sessionId, { width: targetWidth, height: targetHeight }).catch(
                (error: unknown) => {
                    console.warn('[computer] could not fit the screen to the tab', error)
                }
            )
        }, SCREEN_FIT_WAIT_MS)
        return () => clearTimeout(timer)
    }, [canSend, sessionId, targetWidth, targetHeight])

    return { target }
}
