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

/**
 * A size the server did not take (the screen was busy, a command failed, the network
 * dropped) is sent again after these waits, then no more. An object so tests can shorten it
 */
export const screenFitRetry = { waitsMs: [3_000, 10_000] }

/** the same request gets the same answer: the size is wrong, or the session is not the user's */
const NEVER_TAKEN = new Set([400, 401, 403, 404])
const canSendAgain = (error: unknown): boolean =>
    !NEVER_TAKEN.has((error as { status?: number } | null)?.status ?? 0)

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
 * scales (noVNC scaleViewport). A size the server did not take is sent again two times
 * (`screenFitRetry`): the screen must not stay in another shape with black bars around it.
 * After that it is not asked again until the stage changes. TK1-B: the user picks no size
 * of their own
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
        // a new wanted size, a hidden tab or a closed stream ends the tries for this size
        let ended = false
        let timer: ReturnType<typeof setTimeout>
        const fit = (sentBefore: number) => {
            const now = currentRef.current
            const isFar =
                Math.abs(targetWidth - now.width) > SCREEN_SIZE_SLACK_PX ||
                Math.abs(targetHeight - now.height) > SCREEN_SIZE_SLACK_PX
            if (!isFar) return
            sendScreenSize(sessionId, { width: targetWidth, height: targetHeight }).catch(
                (error: unknown) => {
                    console.warn('[computer] could not fit the screen to the tab', error)
                    const waitMs = screenFitRetry.waitsMs[sentBefore]
                    if (ended || waitMs === undefined || !canSendAgain(error)) return
                    timer = setTimeout(() => fit(sentBefore + 1), waitMs)
                }
            )
        }
        timer = setTimeout(() => fit(0), SCREEN_FIT_WAIT_MS)
        return () => {
            ended = true
            clearTimeout(timer)
        }
    }, [canSend, sessionId, targetWidth, targetHeight])

    return { target }
}
