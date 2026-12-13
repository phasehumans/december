import { SCREEN_SIGNAL_CHANNEL, SCREEN_STATE_TTL_SECONDS, screenKeys } from '@december/shared'

import { recordBrowserStep } from './browser-steps'
import { createScreenSleeper } from './screen-sleep'

import type { ComputerStepStore } from './browser-steps'
import type { ScreenSleeper, ScreenSleeperDeps, ScreenWatch } from './screen-sleep'

/**
 * The sandbox side of the screen sleep (DT10-A): whether someone watches (a VNC client on
 * x11vnc's port 5900 or websockify's 6080, or the user holds the screen), and the sleep
 * itself: the last picture is kept as a step, `december-screen stop` ends the desktop, the
 * saved state goes, the open screen sockets close, and the web gets `ScreenStatus` sleeping.
 * A start (/screen/start, or the agent's next computer step) wakes it.
 */

const WATCH_MARKER = 'DECEMBER_SCREEN_WATCH:'
const SHOT_MARKER = 'DECEMBER_SCREEN_SHOT:'
export const SLEEP_SHOT_PATH = '/tmp/december-sleep-shot.jpg'
export const SLEEP_STEP_LABEL = 'Screen went to sleep'

// 5900 = 0x170C (x11vnc), 6080 = 0x17C0 (websockify); state 01 = established
export const SCREEN_WATCH_SCRIPT = [
    `if ! command -v december-screen >/dev/null 2>&1 || [ "$(december-screen status 2>/dev/null)" != live ]; then echo ${WATCH_MARKER}off; exit 0; fi`,
    `N=$(cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '$4 == "01" && ($2 ~ /:170C$/ || $2 ~ /:17C0$/) { n++ } END { print n + 0 }')`,
    `if [ "\${N:-0}" -gt 0 ]; then echo ${WATCH_MARKER}viewed; else echo ${WATCH_MARKER}free; fi`,
].join('\n')

export const SCREEN_SLEEP_SHOT_SCRIPT = [
    `rm -f ${SLEEP_SHOT_PATH}`,
    `if DISPLAY=:0 timeout 15 import -window root -resize '1024x1024>' -quality 70 jpeg:${SLEEP_SHOT_PATH} >/dev/null 2>&1; then echo ${SHOT_MARKER}ok; else echo ${SHOT_MARKER}none; fi`,
].join('\n')

export const SCREEN_STOP_SCRIPT = 'december-screen stop >/dev/null 2>&1; echo stopped'

/** the watch answer in the output of SCREEN_WATCH_SCRIPT; anything else reads as off */
export const parseScreenWatch = (output: string): ScreenWatch => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(WATCH_MARKER))
    const value = line?.slice(WATCH_MARKER.length)
    return value === 'viewed' || value === 'free' ? value : 'off'
}

/** the part of an ioredis client the sleep needs */
export interface SleepRedis {
    get?: (key: string) => Promise<string | null>
    set?: (...args: any[]) => Promise<unknown>
    del?: (...keys: string[]) => Promise<unknown>
    publish?: (channel: string, message: string) => Promise<unknown>
    rpush?: (key: string, value: string) => Promise<number>
}

export type SandboxScreenSleepDeps = {
    /** the sandbox this worker holds for the session; never one it would have to resume */
    getSandbox: (sessionId: string) => any
    redis: SleepRedis | null
    store?: ComputerStepStore | null
    now?: () => number
} & Pick<ScreenSleeperDeps, 'setTimer' | 'clearTimer' | 'idleMs' | 'recheckMs'>

const run = async (sandbox: any, command: string, timeoutMs: number): Promise<string> => {
    const result = await sandbox.commands.run(command, { timeoutMs })
    return String(result?.stdout ?? '')
}

export const createSandboxScreenSleeper = (data: SandboxScreenSleepDeps): ScreenSleeper => {
    const { getSandbox, redis, store, now = Date.now, ...timers } = data

    const watch = async (sessionId: string): Promise<ScreenWatch> => {
        const sandbox = getSandbox(sessionId)
        if (!sandbox?.commands || typeof sandbox.commands.run !== 'function') return 'off'
        // the user holds the screen: that is watching too
        if (redis && typeof redis.get === 'function') {
            const mode = await redis.get(screenKeys.control(sessionId)).catch(() => null)
            if (mode === 'user') return 'viewed'
        }
        return parseScreenWatch(await run(sandbox, SCREEN_WATCH_SCRIPT, 15_000))
    }

    const sleep = async (sessionId: string): Promise<void> => {
        const sandbox = getSandbox(sessionId)
        if (!sandbox?.commands || typeof sandbox.commands.run !== 'function') return
        const at = now()

        // the last picture, kept as a step so the tab and the strip show it after the sleep
        let stepId: string | undefined
        try {
            const shot = await run(sandbox, SCREEN_SLEEP_SHOT_SCRIPT, 30_000)
            if (shot.includes(`${SHOT_MARKER}ok`) && redis) {
                const bytes = await sandbox.files.read(SLEEP_SHOT_PATH, { format: 'bytes' })
                const step = await recordBrowserStep({
                    redis,
                    sessionId,
                    step: {
                        action: 'screen_sleep',
                        label: SLEEP_STEP_LABEL,
                        url: '',
                        title: '',
                        at,
                        toolCallId: null,
                    },
                    screenshotBytes: new Uint8Array(bytes),
                    ...(store !== undefined ? { store } : {}),
                    activity: false,
                })
                stepId = step?.id
            }
        } catch (error) {
            console.warn(`[ScreenSleep] could not keep the last picture of ${sessionId}:`, error)
        }

        await run(sandbox, SCREEN_STOP_SCRIPT, 30_000)

        if (!redis) return
        const sleeping = JSON.stringify({
            sandboxId: String(sandbox.sandboxId ?? ''),
            at,
            ...(stepId ? { stepId } : {}),
        })
        const event = JSON.stringify({
            type: 'ScreenStatus',
            sessionId,
            status: 'sleeping',
            ...(stepId ? { stepId } : {}),
        })
        try {
            if (typeof redis.del === 'function') await redis.del(screenKeys.state(sessionId))
            if (typeof redis.set === 'function') {
                await redis.set(
                    screenKeys.sleeping(sessionId),
                    sleeping,
                    'EX',
                    SCREEN_STATE_TTL_SECONDS
                )
            }
            if (typeof redis.publish === 'function') {
                await redis.publish(
                    SCREEN_SIGNAL_CHANNEL,
                    JSON.stringify({ sessionId, closed: true })
                )
                await redis.publish(`session_events:${sessionId}`, event)
            }
        } catch (error) {
            console.warn(`[ScreenSleep] could not save the sleep of ${sessionId}:`, error)
        }
    }

    return createScreenSleeper({ watch, sleep, now, ...timers })
}
