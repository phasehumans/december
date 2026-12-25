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

    test('a page load gets the offline page', async () => {
        globalThis.fetch = noNetwork
        const { send } = startWorker()
        const response = (await send('fetch', { request: { mode: 'navigate' } })) as Response
        const html = await response.text()
        expect(html).toContain("You're offline")
        expect(html).toContain('Try again')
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
