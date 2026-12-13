import { screenAPI } from '@/features/preview/api/screen'
import { requestComputerStart } from '@/features/preview/lib/computerStartRequest'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { ApiError } from '@/shared/api/client'

/**
 * ONE1-B and DV1-B: something to open on the session's computer (an HTML artifact, the
 * app's port). The screen is often not on yet: the Computer tab starts it once asked
 * (requestComputerStart), so the open waits for the live screen and tries once more.
 */

const POLL_MS = 2_000
// a cold screen start takes about half a minute; a paused computer wakes first
const WAIT_MS = 90_000

/** the server's answer while the screen is not live: no machine, paused, starting or off */
export const isScreenNotLive = (error: unknown) => error instanceof ApiError && error.status === 409

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** true once the screen of the session is live, false after the wait */
export const waitForLiveScreen = async (data: {
    sessionId: string
    waitMs?: number
    pollMs?: number
}): Promise<boolean> => {
    const { sessionId, waitMs = WAIT_MS, pollMs = POLL_MS } = data
    const until = Date.now() + waitMs
    while (Date.now() < until) {
        await sleep(pollMs)
        try {
            const state = await screenAPI.state(sessionId)
            if (state.status === 'live') return true
        } catch (error) {
            // a paused or starting computer answers 409 until it runs: keep waiting
            if (!isScreenNotLive(error)) {
                console.warn('[computerOpen] could not read the screen', error)
                return false
            }
        }
    }
    return false
}

/** shows the Computer tab and asks it to wake or start the computer (AS3-A) */
export const showComputer = (sessionId: string) => {
    requestComputerStart(sessionId)
    requestWorkspaceTab('desktop')
}

interface OpenOnComputer {
    sessionId: string
    open: () => Promise<unknown>
    waitMs?: number
    pollMs?: number
}

/** opens once the screen is live: at once when it is, else after the wait. never throws */
export const openWhenScreenLive = async (data: OpenOnComputer): Promise<boolean> => {
    try {
        await data.open()
        return true
    } catch (error) {
        if (!isScreenNotLive(error)) {
            console.warn('[computerOpen] could not open on the computer', error)
            return false
        }
    }
    return openAfterWait(data)
}

/** waits for the live screen, then opens once */
const openAfterWait = async (data: OpenOnComputer): Promise<boolean> => {
    const { sessionId, open, waitMs, pollMs } = data
    if (!(await waitForLiveScreen({ sessionId, waitMs, pollMs }))) return false
    try {
        await open()
        return true
    } catch (error) {
        // the user is on the Computer tab and sees the screen as it is
        console.warn('[computerOpen] could not open on the computer', error)
        return false
    }
}

/**
 * opens something on the computer, then shows the Computer tab. When the screen is not
 * live the tab shows at once and the open waits for the screen. Other errors throw before
 * the tab changes, so the caller can show the words where the user is.
 */
export const openOnComputer = async (data: OpenOnComputer): Promise<void> => {
    const { sessionId, open } = data
    try {
        await open()
        showComputer(sessionId)
        return
    } catch (error) {
        if (!isScreenNotLive(error)) throw error
    }
    showComputer(sessionId)
    await openAfterWait(data)
}
