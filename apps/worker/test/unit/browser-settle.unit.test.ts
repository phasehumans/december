import { afterEach, describe, expect, it } from 'bun:test'

import { BROWSER_RUNNER_SCRIPT, SETTLE_SOURCE } from '../../src/browser-runner-script'

// the runner's own function, run alone. its page part runs here, against a fake document
const settle = new Function(`${SETTLE_SOURCE}; return settle`)() as (
    page: unknown,
    capMs?: number
) => Promise<void>

const realDocument = (globalThis as any).document

/** an animation that ends after `ms`; `endTime` is what its timing says */
const animation = (ms: number, endTime: unknown = ms) => {
    const state = {
        playState: 'running',
        effect: { getComputedTiming: () => ({ endTime }) },
        finished: Promise.resolve(),
    }
    state.finished = new Promise((resolve) =>
        setTimeout(() => {
            state.playState = 'finished'
            resolve()
        }, ms)
    )
    return state
}

const pageWith = (getAnimations: () => unknown[]) => {
    ;(globalThis as any).document = { getAnimations }
    return { evaluate: async (run: (arg: unknown) => unknown, arg: unknown) => run(arg) }
}

const timed = async (run: () => Promise<void>) => {
    const started = performance.now()
    await run()
    return performance.now() - started
}

// #681: the picture came in the middle of a 0.2 s transition
describe('the wait before a picture', () => {
    afterEach(() => {
        ;(globalThis as any).document = realDocument
    })

    it('waits for the transitions that run, and for one that starts after them', async () => {
        const first = animation(60)
        let second: ReturnType<typeof animation> | null = null
        const page = pageWith(() => {
            if (first.playState === 'finished') second ??= animation(60)
            return [first, second].filter(Boolean)
        })
        const ms = await timed(() => settle(page))
        expect(second!.playState).toBe('finished')
        expect(ms).toBeGreaterThanOrEqual(110)
        expect(ms).toBeLessThan(450)
    })

    it('adds no wait on a still page, or for a motion that never ends', async () => {
        expect(await timed(() => settle(pageWith(() => [])))).toBeLessThan(40)
        // a spinner, a paused one, and one that follows the scroll (its end is not a time)
        const endless = [
            animation(1000, Infinity),
            { ...animation(1000), playState: 'paused' },
            animation(1000, { value: 100, unit: 'percent' }),
        ]
        expect(await timed(() => settle(pageWith(() => endless)))).toBeLessThan(40)
    })

    it('stops at the limit, also when the page does not answer', async () => {
        const long = animation(3000)
        const ms = await timed(() =>
            settle(
                pageWith(() => [long]),
                80
            )
        )
        expect(ms).toBeGreaterThanOrEqual(70)
        expect(ms).toBeLessThan(300)
        const hung = { evaluate: () => new Promise(() => {}) }
        expect(await timed(() => settle(hung, 50))).toBeLessThan(600)
    })

    it('never fails the picture: a page that moved on, or an old browser', async () => {
        await settle({ evaluate: async () => Promise.reject(new Error('context destroyed')) })
        await settle(
            pageWith(() => {
                throw new TypeError('document.getAnimations is not a function')
            })
        )
    })

    it('comes before every picture of the runner', () => {
        const shoot = BROWSER_RUNNER_SCRIPT.slice(
            BROWSER_RUNNER_SCRIPT.indexOf('async function shoot(')
        )
        expect(shoot.indexOf('await settle(page)')).toBeLessThan(shoot.indexOf('page.screenshot('))
        expect(shoot.indexOf('await settle(page)')).toBeGreaterThan(0)
        expect(BROWSER_RUNNER_SCRIPT.split('page.screenshot(')).toHaveLength(2)
    })
})
