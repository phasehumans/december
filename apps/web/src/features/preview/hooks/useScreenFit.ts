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
 * SZ1-C + RN5-B: the screen takes the Computer tab's shape, but only at the moments named by
 * `fitKey` (the tab opens, full screen starts or ends, Pop out opens). A divider drag or an
 * opened chat only scales the picture: a resize of the sandbox screen redraws every window
 * and looks like a reconnect. 1 s after such a moment the tab's size goes to the server, only
 * while `enabled` (the screen is live, the tab shows, not a phone), never while the user's own
 * pick holds (Q1), and only when it is more than 16 px away from the screen's size now
 */
export const useScreenFit = ({
    sessionId,
    enabled,
    stage,
    current,
    pickedByUser,
    fitKey,
    widest,
}: {
    sessionId: string | null | undefined
    enabled: boolean
    stage: { width: number; height: number }
    current: { width: number; height: number }
    pickedByUser: boolean
    /** changes when the screen may take the tab's shape again (RN5-B) */
    fitKey: string
    /** SP5-B: the widest screen to ask for (1280 in the tab, 1600 in full screen) */
    widest?: number
}) => {
    const target = tabScreenSize(stage, widest)
    const targetWidth = target?.width ?? 0
    const targetHeight = target?.height ?? 0
    // the newest values, read when the wait ends: the stage may still move during it
    const latestRef = React.useRef({ targetWidth, targetHeight, current, pickedByUser })
    React.useEffect(() => {
        latestRef.current = { targetWidth, targetHeight, current, pickedByUser }
    }, [targetWidth, targetHeight, current, pickedByUser])
    // the fit moment already served, so a later change of the stage sends nothing
    const servedRef = React.useRef<string | null>(null)
    const canSend = Boolean(sessionId && enabled && targetWidth > 0 && targetHeight > 0)
    const key = `${sessionId ?? ''}:${fitKey}`

    // a new fit moment (the tab hides, or shows again) ends the one served: a tab that was
    // hidden and comes back at another size fits again. A drop of the stream changes no key
    const lastKeyRef = React.useRef(key)
    React.useEffect(() => {
        if (lastKeyRef.current === key) return
        lastKeyRef.current = key
        servedRef.current = null
    }, [key])

    React.useEffect(() => {
        if (!canSend || !sessionId) return
        if (servedRef.current === key) return
        const timer = setTimeout(() => {
            servedRef.current = key
            const now = latestRef.current
            const isFar =
                Math.abs(now.targetWidth - now.current.width) > SCREEN_SIZE_SLACK_PX ||
                Math.abs(now.targetHeight - now.current.height) > SCREEN_SIZE_SLACK_PX
            if (now.pickedByUser || !isFar) return
            sendScreenSize(sessionId, {
                width: now.targetWidth,
                height: now.targetHeight,
                source: 'tab',
            }).catch((error: unknown) => {
                console.warn('[computer] could not fit the screen to the tab', error)
            })
        }, SCREEN_FIT_WAIT_MS)
        return () => clearTimeout(timer)
    }, [canSend, sessionId, key])

    /** ⋯ > Screen size > Fit the tab: the tab's shape again, and the user's pick ends */
    const fitNow = React.useCallback(async () => {
        if (!sessionId || !target) return
        await sendScreenSize(sessionId, { ...target, source: 'tab', fit: true })
    }, [sessionId, target])

    return { target, fitNow }
}
