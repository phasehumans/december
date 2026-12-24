/**
 * #695: a short network drop ended the turn, and the user had to type "continue". A model
 * call that fails before the provider answers is sent again until the connection is back or
 * the wait is over.
 */

import { lookup } from 'node:dns/promises'

import type { NetworkState } from '@december/shared'

const FIRST_DELAY_MS = 2_000
/** short enough to go on soon after the connection comes back */
const MAX_DELAY_MS = 15_000

/**
 * The tries when there is internet but the provider has never answered in this process, or
 * it runs at an address the user set. The address can be wrong then, or a local model server
 * can be off, so waiting is no help.
 */
const UNREACHED_TRIES = 3
/** the tries of an answer that began and then lost its connection: each one is paid for */
const DROPPED_TRIES = 3

const ONLINE_CHECK_MS = 2_000
const ONLINE_HOSTS = ['cloudflare.com', 'google.com']

/**
 * Whether this computer has internet: one well-known name can be found. Behind a proxy the
 * names are not found here, so the answer is yes and the message names the provider.
 */
export const hasInternet = async (): Promise<boolean> => {
    const { HTTPS_PROXY, https_proxy, ALL_PROXY, all_proxy } = process.env
    if (HTTPS_PROXY || https_proxy || ALL_PROXY || all_proxy) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), ONLINE_CHECK_MS)
    })
    const found = Promise.any(ONLINE_HOSTS.map((host) => lookup(host))).then(
        () => true,
        () => false
    )
    try {
        return await Promise.race([found, late])
    } finally {
        clearTimeout(timer)
    }
}

/** the providers that answered at least once; subagents share the provider of their parent */
const reached = new WeakSet<object>()

/** waits, and ends early when the signal stops the call */
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
        if (signal.aborted) return resolve()
        const done = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', done)
            resolve()
        }
        const timer = setTimeout(done, ms)
        signal.addEventListener('abort', done, { once: true })
    })

export interface NetworkWaitInput<T> {
    /** one model call; it throws by itself when the signal is aborted */
    attempt: () => Promise<T>
    isNetworkFailure: (error: unknown) => boolean
    llm: object
    /** the user set the provider's address (a local model server, a gateway) */
    customAddress?: boolean
    hasInternet: () => Promise<boolean>
    /** true when the last attempt got a part of an answer before it failed */
    answerBegan: () => boolean
    /** how long to wait in all, from the first failure */
    waitMs: number
    signal: AbortSignal
    /** called before each wait; `attempt` is the number of the try that comes next */
    onWait: (info: { attempt: number; delayMs: number; network: NetworkState }) => void
}

export const withNetworkWait = async <T>(input: NetworkWaitInput<T>): Promise<T> => {
    const { attempt, isNetworkFailure, llm, waitMs, signal, onWait } = input
    let drops = 0
    let failures = 0
    let lostAt = 0
    for (;;) {
        try {
            const result = await attempt()
            reached.add(llm)
            return result
        } catch (error) {
            if (signal.aborted || !isNetworkFailure(error)) throw error
            if (input.answerBegan()) {
                // the connection was back: a new wait begins
                reached.add(llm)
                failures = 0
                if (++drops >= DROPPED_TRIES) throw error
            }
            failures++
            if (failures === 1) lostAt = performance.now()
            const network =
                input.customAddress || (await input.hasInternet()) ? 'unreachable' : 'offline'
            if (signal.aborted) throw error
            const canBeWrong = input.customAddress || !reached.has(llm)
            if (network === 'unreachable' && canBeWrong && failures >= UNREACHED_TRIES) throw error
            const left = waitMs - (performance.now() - lostAt)
            if (left <= 0) throw error
            const delayMs = Math.min(FIRST_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS, left)
            onWait({ attempt: failures + 1, delayMs, network })
            await pause(delayMs, signal)
        }
    }
}
