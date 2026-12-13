import { describe, expect, it, mock } from 'bun:test'

import { BROWSER_RUNNER_SCRIPT, SCREEN_POINT_SOURCE } from '../../src/browser-runner-script'
import { browserStepsKey } from '../../src/browser-steps'
import { RemotePlatformAdapter, screenPointOfResult } from '../../src/remote-operations'

type Box = { x: number; y: number; width: number; height: number } | null
type Win = Record<string, unknown>

// the runner's own function, run alone against a fake page

const screenPointOf = new Function(`${SCREEN_POINT_SOURCE}; return screenPointOf`)() as (
    page: unknown,
    selector: string,
    display: string | undefined
) => Promise<{ x: number; y: number } | null>

const fakePage = (box: Box | Error, win: Win) => ({
    locator: (selector: string) => ({
        first: () => ({
            boundingBox: async () => {
                if (box instanceof Error) throw box
                return selector ? box : null
            },
        }),
    }),
    evaluate: async () => win,
})

/** Chromium maximized on a 1280x800 screen: no border, 85 px of tab strip and address bar */
const MAXIMIZED: Win = {
    headless: false,
    sx: 0,
    sy: 0,
    ow: 1280,
    oh: 770,
    iw: 1280,
    ih: 685,
    dpr: 1,
}

describe('the December pointer for browser_action steps', () => {
    it('puts the middle of the element in screen pixels: window place + frame + page point', async () => {
        const page = fakePage({ x: 100, y: 50, width: 40, height: 20 }, MAXIMIZED)
        expect(await screenPointOf(page, '#go', ':0')).toEqual({ x: 120, y: 145 })
    })

    it('a window with a border and a place of its own', async () => {
        const page = fakePage(
            { x: 10, y: 10, width: 100, height: 30 },
            { headless: false, sx: 200, sy: 60, ow: 802, oh: 600, iw: 800, ih: 500, dpr: 1 }
        )
        // side border 1, top 600 - 500 - 1 = 99
        expect(await screenPointOf(page, '#a', ':0')).toEqual({ x: 261, y: 184 })
    })

    it('counts the device pixel ratio', async () => {
        const page = fakePage(
            { x: 100, y: 100, width: 0, height: 0 },
            { headless: false, sx: 0, sy: 0, ow: 1600, oh: 1000, iw: 800, ih: 450, dpr: 2 }
        )
        expect(await screenPointOf(page, '#a', ':0')).toEqual({ x: 200, y: 300 })
    })

    it('no point in a headless browser, with no DISPLAY, or with no element', async () => {
        const box = { x: 1, y: 1, width: 1, height: 1 }
        expect(
            await screenPointOf(fakePage(box, { ...MAXIMIZED, headless: true }), '#a', ':0')
        ).toBeNull()
        expect(await screenPointOf(fakePage(box, MAXIMIZED), '#a', undefined)).toBeNull()
        expect(await screenPointOf(fakePage(null, MAXIMIZED), '#a', ':0')).toBeNull()
        expect(
            await screenPointOf(fakePage(new Error('detached'), MAXIMIZED), '#a', ':0')
        ).toBeNull()
        expect(
            await screenPointOf(fakePage(box, { ...MAXIMIZED, sx: -5000 }), '#a', ':0')
        ).toBeNull()
    })

    it('the runner reads the point before click and type, and sends it back', () => {
        const click = BROWSER_RUNNER_SCRIPT.indexOf("if (action === 'click')")
        const clickBlock = BROWSER_RUNNER_SCRIPT.slice(
            click,
            BROWSER_RUNNER_SCRIPT.indexOf("if (action === 'type')")
        )
        expect(
            clickBlock.indexOf('screenPointOf(page, selector, process.env.DISPLAY)')
        ).toBeLessThan(clickBlock.indexOf('page.click('))
        expect(clickBlock).toContain('...(screenPoint ? { screenPoint } : {})')
        const type = BROWSER_RUNNER_SCRIPT.indexOf("if (action === 'type')")
        const typeBlock = BROWSER_RUNNER_SCRIPT.slice(
            type,
            BROWSER_RUNNER_SCRIPT.indexOf("if (action === 'screenshot')")
        )
        expect(typeBlock.indexOf('screenPointOf(')).toBeLessThan(typeBlock.indexOf('page.fill('))
    })

    it('reads only a real point from the runner result', () => {
        expect(screenPointOfResult({ screenPoint: { x: 120.4, y: 145 } })).toEqual({
            x: 120,
            y: 145,
        })
        expect(screenPointOfResult({})).toBeNull()
        expect(screenPointOfResult({ screenPoint: { x: 'a', y: 1 } })).toBeNull()
        expect(screenPointOfResult({ screenPoint: { x: -1, y: 1 } })).toBeNull()
        expect(screenPointOfResult(null)).toBeNull()
    })

    const adapterWith = (result: Record<string, unknown>) => {
        const published: Array<Record<string, unknown>> = []
        const lists: Record<string, string[]> = {}
        const redis = {
            get: async () => null,
            set: async () => 'OK',
            rpush: async (key: string, value: string) => {
                lists[key] = [...(lists[key] ?? []), value]
                return lists[key].length
            },
            expire: async () => 1,
            publish: async (_channel: string, message: string) => {
                published.push(JSON.parse(message))
                return 1
            },
        }
        const adapter = new RemotePlatformAdapter('vm-pointer', {
            sessionId: 'sess-pointer',
            redisClient: redis,
        })
        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: `DECEMBER_BROWSER_RESULT:${JSON.stringify(result)}\n`,
        })) as any
        return { adapter, published, lists }
    }

    it('a click on the screen carries x/y on the step and on BrowserViewportUpdate', async () => {
        const { adapter, published, lists } = adapterWith({
            success: true,
            action: 'click',
            output: 'Clicked',
            screenPoint: { x: 640, y: 300 },
        })
        await adapter.browser.action!({ action: 'click', selector: '#go', toolCallId: 'call-9' })
        const event = published.find((item) => item.type === 'BrowserViewportUpdate')!
        expect(event).toMatchObject({ x: 640, y: 300, toolCallId: 'call-9', action: 'click' })
        const step = JSON.parse(lists[browserStepsKey('sess-pointer')]![0]!)
        expect(step).toMatchObject({ x: 640, y: 300, action: 'click' })
    })

    it('a headless step has no position', async () => {
        const { adapter, published } = adapterWith({ success: true, action: 'click', output: 'ok' })
        await adapter.browser.action!({ action: 'click', selector: '#go' })
        const event = published.find((item) => item.type === 'BrowserViewportUpdate')!
        expect(event.x).toBeUndefined()
        expect(event.y).toBeUndefined()
    })
})
