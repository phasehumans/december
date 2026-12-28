import { readFileSync } from 'fs'
import { join } from 'path'

import { afterEach, describe, expect, test } from 'bun:test'

// assets/push-sw.js runs in the browser's worker, so the file runs here with a fake one

const source = readFileSync(join(import.meta.dir, '../assets/push-sw.js'), 'utf-8')
const ORIGIN = 'https://app.trydecember.com'

type Answer = { isOpen?: boolean; canMove?: boolean } | null

const makePage = (answer: Answer, focusFails = false) => {
    const page = {
        focused: 0,
        moved: [] as string[],
        postMessage: (message: { type: string; path: string }, ports?: MessagePort[]) => {
            if (message.type === 'december:open-path') page.moved.push(message.path)
            // null: a page the phone put to sleep, it never answers
            else if (answer) ports?.[0]?.postMessage(answer)
        },
        focus: async () => {
            if (focusFails) throw new Error('not allowed')
            page.focused += 1
        },
    }
    return page
}

const startWorker = (pages: ReturnType<typeof makePage>[] = []) => {
    const listeners: Record<string, (event: any) => void> = {}
    const state = { opened: [] as string[], shown: [] as any[], badge: null as number | null }
    const self = {
        location: { origin: ORIGIN },
        navigator: {
            setAppBadge: async (count: number) => void (state.badge = count),
            clearAppBadge: async () => void (state.badge = 0),
        },
        registration: {
            showNotification: async (title: string, options: object) =>
                void state.shown.push({ title, ...options }),
        },
        clients: {
            matchAll: async () => pages,
            openWindow: async (url: string) => void state.opened.push(url),
        },
        addEventListener: (type: string, listener: (event: any) => void) => {
            listeners[type] = listener
        },
    }
    new Function('self', source)(self)

    const send = async (type: string, event: object) => {
        let work: Promise<unknown> = Promise.resolve()
        listeners[type]!({
            ...event,
            waitUntil: (promise: Promise<unknown>) => (work = promise),
            respondWith: (promise: Promise<unknown>) => (work = promise),
        })
        return work
    }
    const tap = (url: string) =>
        send('notificationclick', { notification: { close: () => {}, data: { url } } })
    return { state, send, tap }
}

const originalFetch = globalThis.fetch
afterEach(() => {
    globalThis.fetch = originalFetch
})

describe('a tap on a notification (W4-A)', () => {
    const url = `${ORIGIN}/sessions/abc`

    test('the page that shows the session comes forward and does not reload', async () => {
        const other = makePage({ isOpen: false, canMove: true })
        const showing = makePage({ isOpen: true })
        const { state, tap } = startWorker([other, showing])
        await tap(url)
        expect(showing.focused).toBe(1)
        expect(showing.moved).toEqual([])
        expect(other.focused).toBe(0)
        expect(state.opened).toEqual([])
    })

    test('a tab with another session is left alone: the session opens in a new one', async () => {
        const busy = makePage({ isOpen: false, canMove: false })
        const { state, tap } = startWorker([busy])
        await tap(url)
        expect(busy.focused).toBe(0)
        expect(busy.moved).toEqual([])
        expect(state.opened).toEqual([url])
    })

    test('the installed phone app moves to the session', async () => {
        const app = makePage({ isOpen: false, canMove: true })
        const { state, tap } = startWorker([app])
        await tap(url)
        expect(app.moved).toEqual(['/sessions/abc'])
        expect(app.focused).toBe(1)
        expect(state.opened).toEqual([])
    })

    test('a sleeping page, a refused focus and no page all open the session', async () => {
        for (const pages of [[makePage(null)], [makePage({ isOpen: true }, true)], []]) {
            const { state, tap } = startWorker(pages)
            await tap(url)
            expect(state.opened).toEqual([url])
        }
    })
})

describe('a push message', () => {
    const push = (data: object) => ({ data: { json: () => data } })

    test('shows with the app icon and sets the number on it (W5-A)', async () => {
        const { state, send } = startWorker()
        await send('push', push({ title: 'Fix login', body: 'Asks: Keep it?', waiting: 2 }))
        expect(state.shown[0]).toMatchObject({
            title: 'Fix login',
            body: 'Asks: Keep it?',
            icon: '/assets/app-icon-192.png',
        })
        expect(state.badge).toBe(2)

        await send('push', push({ title: 'Fix login', body: 'Finished', waiting: 0 }))
        expect(state.badge).toBe(0)
    })

    test('a message with no count keeps the number', async () => {
        const { state, send } = startWorker()
        await send('push', push({ title: 'Fix login' }))
        expect(state.badge).toBeNull()
    })
})

describe('no connection (W6-B)', () => {
    const noNetwork = (async () => {
        throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch

    const offlinePage = async () => {
        globalThis.fetch = noNetwork
        const { send } = startWorker()
        const response = (await send('fetch', { request: { mode: 'navigate' } })) as Response
        return response.text()
    }

    test('a page load gets the offline page', async () => {
        const html = await offlinePage()
        expect(html).toContain("<h1>You're offline</h1>")
        // a title and a button only (O1-A)
        expect(html).not.toContain('<p>')
        expect(html).toContain('>Try again</button>')
    })

    test('the drawing is the December mark, half drawn, and it does not move (P1-D3, P4-0)', async () => {
        const html = await offlinePage()
        const paths: string[] = html.match(/<path [^>]*>/g) ?? []
        expect(paths).toHaveLength(6)
        expect(paths.filter((path) => path.includes('stroke-dasharray="5 6"'))).toHaveLength(3)
        // the wobble of the app's doodles (ListArt)
        expect(html).toContain('baseFrequency="0.045"')
        // the one animation of the page is the spinner in the button
        expect(html.match(/animation:/g)).toHaveLength(1)
        expect(html).not.toContain('stroke-dashoffset')
    })

    test('the page has the look of the empty lists and loads no outside file but the font (P5)', async () => {
        const html = await offlinePage()
        expect(html).toContain('viewport-fit=cover')
        expect(html).toContain('env(safe-area-inset-bottom)')
        expect(html).toContain('border: 1px solid #383736')
        expect(html.match(/url\(([^)]*)\)/g)).toEqual([
            "url('/assets/fonts/Geist-latin.woff2')",
            'url(#wobble)',
        ])
        expect(html).toContain("font-family: 'Geist', -apple-system")
        expect(html).not.toMatch(/https?:|<link|<img|src=/)
    })

    /** runs the script of the offline page with a fake page, network and clock */
    const startOfflinePage = async (isOnline: () => boolean) => {
        const html = await offlinePage()
        const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!
        const state = { now: 0, requests: [] as RequestInit[], reloads: 0 }
        const timers: { at: number; every: number; run: () => void }[] = []
        const listeners: Record<string, () => void> = {}
        const button = {
            disabled: false,
            label: 'Try again',
            hasSpinner: false,
            set innerHTML(value: string) {
                button.hasSpinner = value.includes('<i></i>')
                button.label = value.replace(/<[^>]+>/g, '')
            },
            set textContent(value: string) {
                button.hasSpinner = false
                button.label = value
            },
            addEventListener: (type: string, listener: () => void) => {
                listeners[type] = listener
            },
        }
        const page = {
            visibilityState: 'visible',
            getElementById: () => button,
            addEventListener: (type: string, listener: () => void) => {
                listeners[type] = listener
            },
        }
        const addTimer = (every: number) => (run: () => void, ms: number) => {
            timers.push({ at: state.now + ms, every: every && ms, run })
            return run
        }
        new Function(
            'document',
            'location',
            'fetch',
            'addEventListener',
            'setTimeout',
            'clearTimeout',
            'setInterval',
            script
        )(
            page,
            { href: `${ORIGIN}/sessions/abc`, reload: () => void (state.reloads += 1) },
            async (_url: string, init: RequestInit) => {
                state.requests.push(init)
                if (!isOnline()) throw new TypeError('Failed to fetch')
                return new Response(null)
            },
            (type: string, listener: () => void) => {
                listeners[type] = listener
            },
            addTimer(0),
            (run: () => void) => {
                const index = timers.findIndex((timer) => timer.run === run)
                if (index >= 0) timers.splice(index, 1)
            },
            addTimer(1)
        )
        /** lets the promises of the page settle */
        const settle = () => new Promise((resolve) => setImmediate(resolve))
        const wait = async (ms: number) => {
            const end = state.now + ms
            for (;;) {
                const next = timers
                    .filter((timer) => timer.at <= end)
                    .sort((a, b) => a.at - b.at)[0]
                if (!next) break
                state.now = next.at
                if (next.every) next.at += next.every
                else timers.splice(timers.indexOf(next), 1)
                next.run()
                await settle()
            }
            state.now = end
            await settle()
        }
        const fire = async (type: string) => {
            listeners[type]!()
            await settle()
        }
        return { state, button, page, wait, fire }
    }

    test('Try again shows "Trying" for a moment when there is still no connection (P3)', async () => {
        const { state, button, wait, fire } = await startOfflinePage(() => false)
        await fire('click')
        expect(button).toMatchObject({ label: 'Trying', hasSpinner: true, disabled: true })
        expect(state.requests).toHaveLength(1)
        expect(state.requests[0]).toMatchObject({ method: 'HEAD', cache: 'no-store' })

        await wait(1300)
        expect(button).toMatchObject({ label: 'Trying', disabled: true })
        await wait(100)
        expect(button).toMatchObject({ label: 'Try again', hasSpinner: false, disabled: false })
        // the page did not load again, so nothing flashed
        expect(state.reloads).toBe(0)
    })

    test('Try again loads the page when the connection is back', async () => {
        const { state, button, wait, fire } = await startOfflinePage(() => true)
        await fire('click')
        expect(state.reloads).toBe(1)
        await wait(2000)
        expect(button).toMatchObject({ label: 'Trying', disabled: true })
    })

    test('the page tries by itself each 10 seconds and when the app comes to the front', async () => {
        let isOnline = false
        const { state, button, page, wait, fire } = await startOfflinePage(() => isOnline)
        await wait(9000)
        expect(state.requests).toHaveLength(0)
        await wait(1000)
        expect(state.requests).toHaveLength(1)
        // its own tries do not change the button
        expect(button).toMatchObject({ label: 'Try again', hasSpinner: false, disabled: false })

        // in the background the page does not try
        page.visibilityState = 'hidden'
        await fire('visibilitychange')
        await wait(30000)
        expect(state.requests).toHaveLength(1)

        page.visibilityState = 'visible'
        await fire('visibilitychange')
        expect(state.requests).toHaveLength(2)
        expect(state.reloads).toBe(0)

        isOnline = true
        await wait(10000)
        expect(state.reloads).toBe(1)
    })

    test("the browser's online event starts a try, and a tap in that time adds no second one", async () => {
        const { state, fire } = await startOfflinePage(() => false)
        // no wait between the two: the first request is still open
        void fire('online')
        await fire('click')
        expect(state.requests).toHaveLength(1)
    })

    test('a page load with a connection is the page itself, never a saved copy', async () => {
        globalThis.fetch = (async () => new Response('live')) as unknown as typeof fetch
        const { send } = startWorker()
        const response = (await send('fetch', { request: { mode: 'navigate' } })) as Response
        expect(await response.text()).toBe('live')
        expect(source).not.toContain('caches.')
    })

    test('files and API calls are not touched', async () => {
        globalThis.fetch = noNetwork
        const { send } = startWorker()
        expect(await send('fetch', { request: { mode: 'cors' } })).toBeUndefined()
    })
})
