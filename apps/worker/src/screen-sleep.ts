import { SCREEN_SLEEP_MS, parseScreenSize, parseScreenState, screenKeys } from '@december/shared'

import type { ScreenDimensions } from '@december/shared'

/**
 * The screen sleeps (DT10-A) after ten minutes with no agent step and no viewer. Each
 * computer or browser step of the agent (and each screen start) calls `touch`; when the
 * time runs out, the sleeper asks whether someone still watches the screen. While someone
 * does, it asks again each minute; ten minutes after the last step and the last viewer,
 * the screen goes to sleep (the last picture is kept, the desktop stops). The sandbox keeps
 * its own pause rules. The timers live in the worker that saw the last step.
 */

/** while someone watches, the sleeper looks again this often */
export const SCREEN_SLEEP_RECHECK_MS = 60 * 1000

/** `off`: no screen (or no sandbox here) to put to sleep; the timer is dropped */
export type ScreenWatch = 'viewed' | 'free' | 'off'

export type ScreenSleeperDeps = {
    /** whether someone watches the screen of the session now */
    watch: (sessionId: string) => Promise<ScreenWatch>
    /**
     * keeps the last picture, stops the desktop, tells the web. `stillIdle` turns false when
     * a step comes during the sleep (Q10); false back: it did not sleep, look again later
     */
    sleep: (sessionId: string, check: { stillIdle: () => boolean }) => Promise<boolean | void>
    now?: () => number
    setTimer?: (run: () => void, ms: number) => unknown
    clearTimer?: (handle: unknown) => void
    idleMs?: number
    recheckMs?: number
}

export type ScreenSleeper = {
    touch: (sessionId: string) => void
    forget: (sessionId: string) => void
    pending: () => string[]
    stop: () => void
}

type Entry = { lastActive: number; timer: unknown; busy: boolean }

export const createScreenSleeper = (deps: ScreenSleeperDeps): ScreenSleeper => {
    const {
        watch,
        sleep,
        now = Date.now,
        setTimer = (run: () => void, ms: number) => {
            const handle = setTimeout(run, ms)
            handle.unref?.()
            return handle
        },
        clearTimer = (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        idleMs = SCREEN_SLEEP_MS,
        recheckMs = SCREEN_SLEEP_RECHECK_MS,
    } = deps
    const entries = new Map<string, Entry>()

    const arm = (sessionId: string, entry: Entry, ms: number) => {
        if (entry.timer !== null) clearTimer(entry.timer)
        entry.timer = setTimer(
            () => {
                void fire(sessionId)
            },
            Math.max(0, ms)
        )
    }

    const fire = async (sessionId: string) => {
        const entry = entries.get(sessionId)
        if (!entry) return
        entry.timer = null
        if (entry.busy) {
            arm(sessionId, entry, recheckMs)
            return
        }
        entry.busy = true
        const seen = entry.lastActive
        try {
            const state = await watch(sessionId).catch((error: unknown) => {
                console.warn(`[ScreenSleep] could not look at the screen of ${sessionId}:`, error)
                return 'off' as const
            })
            // a step came while the sleeper looked: that step set its own timer
            if (entries.get(sessionId) !== entry || entry.lastActive !== seen) return
            if (state === 'off') {
                entries.delete(sessionId)
                return
            }
            if (state === 'viewed') {
                entry.lastActive = now()
                arm(sessionId, entry, recheckMs)
                return
            }
            const idle = now() - entry.lastActive
            if (idle < idleMs) {
                arm(sessionId, entry, idleMs - idle)
                return
            }
            entries.delete(sessionId)
            // a step during the sleep adds a new entry: the screen then stays awake
            const slept = await sleep(sessionId, {
                stillIdle: () => !entries.has(sessionId),
            }).catch((error: unknown) => {
                console.warn(
                    `[ScreenSleep] could not put the screen of ${sessionId} to sleep:`,
                    error
                )
                return true
            })
            // a viewer came while it went to sleep (Q10): look again later
            if (slept === false && !entries.has(sessionId)) {
                const again: Entry = { lastActive: now(), timer: null, busy: false }
                entries.set(sessionId, again)
                arm(sessionId, again, recheckMs)
            }
        } finally {
            entry.busy = false
        }
    }

    const touch = (sessionId: string) => {
        const entry = entries.get(sessionId) ?? { lastActive: 0, timer: null, busy: false }
        entry.lastActive = now()
        entries.set(sessionId, entry)
        arm(sessionId, entry, idleMs)
    }

    const forget = (sessionId: string) => {
        const entry = entries.get(sessionId)
        if (!entry) return
        if (entry.timer !== null) clearTimer(entry.timer)
        entries.delete(sessionId)
    }

    const stop = () => {
        for (const sessionId of Array.from(entries.keys())) forget(sessionId)
    }

    return { touch, forget, pending: () => Array.from(entries.keys()), stop }
}

let current: ScreenSleeper | null = null

/**
 * The sleeper of this worker. Until the worker starts it (index.ts), `touch` does nothing,
 * so tests and the CLI never set a timer.
 */
export const screenSleep = {
    touch: (sessionId: string) => current?.touch(sessionId),
    forget: (sessionId: string) => current?.forget(sessionId),
    use: (sleeper: ScreenSleeper | null) => {
        current?.stop()
        current = sleeper
    },
}

/** the part of an ioredis client `readScreenNow` needs */
export interface ScreenNowRedis {
    get?: (key: string) => Promise<string | null>
}

/**
 * Whether the screen is live now (a sleeping or stopped screen has no state), and its saved
 * size (SZ1-C; the computer tool reads the real one from the screen on each step). One Redis round trip per key, no sandbox command: a live screen costs nothing
 * before each agent step. Redis errors read as not live at 1024x768, so the caller's
 * ensureScreen checks for real.
 */
export const readScreenNow = async (data: {
    redis?: ScreenNowRedis | null
    sessionId: string
    /**
     * the sandbox the run uses: a live state of another (older) sandbox is not this
     * screen (Q6), so the caller's ensureScreen starts it. Not given: any live state counts
     */
    sandboxId?: string | null
}): Promise<{ live: boolean; size: ScreenDimensions }> => {
    const { redis, sessionId, sandboxId } = data
    if (!redis || typeof redis.get !== 'function') {
        return { live: false, size: parseScreenSize(null) }
    }
    try {
        const [state, size] = await Promise.all([
            redis.get(screenKeys.state(sessionId)),
            redis.get(screenKeys.size(sessionId)),
        ])
        const parsed = parseScreenState(state)
        return {
            live: parsed?.status === 'live' && (!sandboxId || parsed.sandboxId === sandboxId),
            size: parseScreenSize(size),
        }
    } catch (error) {
        console.warn('[ScreenSleep] could not read the screen state:', (error as Error)?.message)
        return { live: false, size: parseScreenSize(null) }
    }
}
