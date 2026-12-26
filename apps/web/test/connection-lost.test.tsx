import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// react-dom loads after happy-dom
const { renderHook, cleanup, act, waitFor } = await import('@testing-library/react')
const { getPageSocket } = await import('../src/shared/lib/pageSocket')
const { useConnectionLost, CONNECTION_LOST_DELAY_MS } =
    await import('../src/shared/lib/useConnectionLost')

const DELAY = 40
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let isSocketUp = true
let isBrowserOnline = true
let visibility: 'visible' | 'hidden' = 'visible'

const socket = getPageSocket()
const sendSocket = (event: 'connect' | 'disconnect', up: boolean) => {
    isSocketUp = up
    for (const listener of socket.listeners(event)) (listener as () => void)()
}
const sendBrowser = (online: boolean) => {
    isBrowserOnline = online
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}
const sendVisibility = (next: 'visible' | 'hidden') => {
    visibility = next
    document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
    isSocketUp = true
    isBrowserOnline = true
    visibility = 'visible'
    Object.defineProperty(socket, 'connected', {
        get: () => isSocketUp,
        set: () => {},
        configurable: true,
    })
    Object.defineProperty(navigator, 'onLine', { get: () => isBrowserOnline, configurable: true })
    Object.defineProperty(document, 'visibilityState', {
        get: () => visibility,
        configurable: true,
    })
})

afterEach(() => {
    cleanup()
})

describe('W1: the page says when it has no connection', () => {
    test('the wait before the line is 3 seconds', () => {
        expect(CONNECTION_LOST_DELAY_MS).toBe(3000)
    })

    test('online: nothing shows', async () => {
        const { result } = renderHook(() => useConnectionLost(DELAY))
        await wait(DELAY * 2)
        expect(result.current).toBeNull()
    })

    test('the browser goes offline: it shows after the wait, and goes when the browser is back', async () => {
        const { result } = renderHook(() => useConnectionLost(DELAY))
        act(() => sendBrowser(false))
        expect(result.current).toBeNull()
        await waitFor(() => expect(result.current).toBe('network'))
        act(() => sendBrowser(true))
        expect(result.current).toBeNull()
    })

    test('the socket of the page drops: it shows after the wait, until the socket is back', async () => {
        const { result } = renderHook(() => useConnectionLost(DELAY))
        act(() => sendSocket('disconnect', false))
        expect(result.current).toBeNull()
        await waitFor(() => expect(result.current).toBe('server'))
        act(() => sendSocket('connect', true))
        expect(result.current).toBeNull()
    })

    test('a short drop shows nothing', async () => {
        const { result } = renderHook(() => useConnectionLost(DELAY))
        act(() => sendSocket('disconnect', false))
        await wait(DELAY / 4)
        act(() => sendSocket('connect', true))
        await wait(DELAY * 2)
        expect(result.current).toBeNull()
    })

    test('the browser is back but the socket is not: the line stays', async () => {
        isSocketUp = false
        const { result } = renderHook(() => useConnectionLost(DELAY))
        act(() => sendBrowser(false))
        await waitFor(() => expect(result.current).toBe('network'))
        act(() => sendBrowser(true))
        expect(result.current).toBe('server')
        act(() => sendSocket('connect', true))
        expect(result.current).toBeNull()
    })

    test('a page in the background does not count: the wait starts when it shows again', async () => {
        const { result } = renderHook(() => useConnectionLost(DELAY))
        act(() => sendVisibility('hidden'))
        act(() => sendSocket('disconnect', false))
        await wait(DELAY * 2)
        expect(result.current).toBeNull()
        act(() => sendVisibility('visible'))
        expect(result.current).toBeNull()
        await waitFor(() => expect(result.current).toBe('server'))
    })
})
