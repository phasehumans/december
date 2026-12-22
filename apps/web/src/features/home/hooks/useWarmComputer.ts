import { useCallback, useEffect, useRef } from 'react'

import { warmComputerAPI, type WarmComputerInput } from '@/features/home/api/warmComputer'

/** a prompt of this length is likely to be sent */
export const WARM_MIN_PROMPT_CHARS = 10
/** the server makes one computer ready for a repository and branch in this time */
export const WARM_AGAIN_MS = 4 * 60 * 1000
/** the branch is typed letter by letter: wait until it stays the same */
export const WARM_WAIT_MS = 800

/** when each repository and branch was last asked for, across the prompt boxes of the tab */
const warmedAt = new Map<string, number>()

/**
 * Asks the server to make a computer ready while a new prompt with a repository is typed.
 * It only saves time, so it never waits, and a failure is not shown.
 */
export const useWarmComputer = (data: {
    enabled: boolean
    prompt: string
    target: WarmComputerInput | null
}) => {
    const { enabled, prompt, target } = data
    const pending = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null)
    const latestTarget = useRef(target)
    latestTarget.current = target

    const cancel = useCallback(() => {
        if (pending.current) clearTimeout(pending.current.timer)
        pending.current = null
    }, [])

    const isReady = enabled && prompt.trim().length >= WARM_MIN_PROMPT_CHARS
    const key =
        isReady && target ? `${target.provider}:${target.repoUrl}:${target.branch ?? ''}` : null

    // the prompt is a dependency: typing on after 4 minutes asks again, an idle tab does not
    useEffect(() => {
        if (!key) {
            cancel()
            return
        }
        // more typing does not start the wait again
        if (pending.current?.key === key) return
        cancel()
        const last = warmedAt.get(key)
        if (last !== undefined && Date.now() - last < WARM_AGAIN_MS) return

        const timer = setTimeout(() => {
            pending.current = null
            if (!latestTarget.current) return
            warmedAt.set(key, Date.now())
            void warmComputerAPI.warm(latestTarget.current).catch(() => {
                // Intentionally swallowed: without a ready computer the run starts as before
            })
        }, WARM_WAIT_MS)
        pending.current = { key, timer }
    }, [key, prompt, cancel])

    useEffect(() => cancel, [cancel])
}
