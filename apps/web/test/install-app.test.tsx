import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, screen, fireEvent, act, waitFor, renderHook } =
    await import('@testing-library/react')

import { useAppStore } from '../src/app/store'
import { MobileMenuSheet } from '../src/features/navigation/components/MobileMenuSheet'
import { PushNudge, useIsNudgeRun } from '../src/features/notification/components/PushNudge'
import { openAppLink, openSessionId } from '../src/features/notification/lib/openSession'
import { AccountNotificationsSection } from '../src/features/profile/components/AccountNotificationsSection'
import { watchInstallPrompt } from '../src/shared/lib/installApp'

const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const ANDROID =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'

const realAgent = navigator.userAgent
const realMatchMedia = window.matchMedia
const realFetch = globalThis.fetch
let calls: { path: string; body: unknown }[] = []

const setAgent = (value: string) =>
    Object.defineProperty(navigator, 'userAgent', { value, configurable: true })

const setScreen = ({ installed = false } = {}) => {
    window.matchMedia = ((query: string) => ({
        matches: query.includes('standalone') ? installed : query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
}

const setPush = (on: boolean) => {
    const registration = {
        pushManager: {
            getSubscription: async () => null,
            subscribe: async () => ({ toJSON: () => ({ endpoint: 'https://push.example' }) }),
        },
    }
    const names = { PushManager: class {}, Notification: { permission: 'default' } as any }
    names.Notification.requestPermission = async () => 'granted'
    for (const target of [globalThis, window] as any[]) {
        for (const [name, value] of Object.entries(names)) {
            if (on) Object.defineProperty(target, name, { value, configurable: true })
            else delete target[name]
        }
    }
    if (on) {
        Object.defineProperty(navigator, 'serviceWorker', {
            value: {
                getRegistration: async () => registration,
                register: async () => registration,
                ready: Promise.resolve(registration),
            },
            configurable: true,
        })
    } else delete (navigator as any).serviceWorker
}

const wrap = (node: React.ReactNode, profile: object = { notifyLevel: 'IMPORTANT' }) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(['profile'], { id: 'user-1', name: 'Sam', ...profile })
    return render(
        <MemoryRouter>
            <QueryClientProvider client={client}>{node}</QueryClientProvider>
        </MemoryRouter>
    )
}

const menu = (
    <MobileMenuSheet
        onNewThread={() => {}}
        onSessions={() => {}}
        onProfile={() => {}}
        onOpenProject={() => {}}
        isAuthenticated
        onOpenAuth={() => {}}
    />
)
const row = (label: string) =>
    screen.queryAllByRole('button').find((button) => button.textContent === label)

/** what Chrome sends when it can install the app */
const offerInstall = (outcome: 'accepted' | 'dismissed') => {
    const prompt = mock(async () => {})
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt,
        userChoice: Promise.resolve({ outcome }),
    })
    act(() => void window.dispatchEvent(event))
    return { prompt, event }
}

beforeEach(() => {
    calls = []
    localStorage.clear()
    setScreen()
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input)
        calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
        const data = path.endsWith('/push/key') ? { publicKey: 'AQIDBA' } : {}
        return new Response(JSON.stringify({ success: true, message: 'ok', data }), {
            headers: { 'Content-Type': 'application/json' },
        })
    }) as typeof fetch
})
afterEach(() => {
    cleanup()
    setAgent(realAgent)
    setPush(false)
    window.matchMedia = realMatchMedia
    globalThis.fetch = realFetch
    localStorage.clear()
    useAppStore.setState({ isMobileSidebarOpen: false, mobileSheetStart: 'menu' })
})

describe('Install app in the phone menu (W2-A)', () => {
    beforeEach(() => useAppStore.setState({ isMobileSidebarOpen: true, mobileSheetStart: 'menu' }))

    test('iPhone: the row opens the steps, and ‹ goes back to the menu', () => {
        setAgent(IPHONE)
        wrap(menu)
        fireEvent.click(row('Install app')!)
        expect(screen.getByText('Tap ⋯, then Share')).toBeDefined()
        expect(screen.getByText('Tap Add to Home Screen')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(row('Settings')).toBeDefined()
    })

    test('an older iPhone has Share on the bar', () => {
        setAgent(IPHONE.replace('Version/26.0', 'Version/18.6'))
        wrap(menu)
        fireEvent.click(row('Install app')!)
        expect(screen.getByText('Tap Share')).toBeDefined()
    })

    test('the installed app has no row', () => {
        setAgent(IPHONE)
        setScreen({ installed: true })
        wrap(menu)
        expect(row('Install app')).toBeUndefined()
    })

    test('Android: the browser prompt when it is ready, else the steps', async () => {
        setAgent(ANDROID)
        watchInstallPrompt()
        wrap(menu)
        fireEvent.click(row('Install app')!)
        // W7-2: every step that names a button shows its icon, and step 2 has both names
        const menuStep = screen.getByText('Tap ⋮').closest('li')!
        expect(menuStep.querySelector('svg')).not.toBeNull()
        expect(screen.getByText('Tap Install app or Add to Home screen')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Back' }))

        const closed = offerInstall('dismissed')
        // the browser shows no banner of its own
        expect(closed.event.defaultPrevented).toBe(true)
        await act(async () => void fireEvent.click(row('Install app')!))
        expect(closed.prompt).toHaveBeenCalledTimes(1)
        // the user closed the prompt: the row stays, with the steps
        fireEvent.click(row('Install app')!)
        expect(screen.getByText('Tap ⋮')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Back' }))

        offerInstall('accepted')
        await act(async () => void fireEvent.click(row('Install app')!))
        expect(row('Install app')).toBeUndefined()

        // removed later: Chrome offers it again, and the row is back
        offerInstall('dismissed')
        expect(row('Install app')).toBeDefined()
        act(() => void window.dispatchEvent(new Event('appinstalled')))
        expect(row('Install app')).toBeUndefined()
    })
})

describe('the push row on iPhone (W3-A)', () => {
    const section = <AccountNotificationsSection onNotificationChange={() => {}} />

    test('Safari shows why there is no switch, and Install opens the steps', () => {
        setAgent(IPHONE)
        wrap(section)
        expect(screen.getByText('Needs the installed app')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Install' }))
        expect(useAppStore.getState().isMobileSidebarOpen).toBe(true)
        expect(useAppStore.getState().mobileSheetStart).toBe('install')
    })

    test('the installed app has the switch', async () => {
        setAgent(IPHONE)
        setScreen({ installed: true })
        setPush(true)
        wrap(section)
        expect(await screen.findByRole('switch', { name: 'Browser push' })).toBeDefined()
        expect(screen.queryByText('Needs the installed app')).toBeNull()
    })
})

describe('the push nudge (W8-A)', () => {
    test('it shows for one run only', async () => {
        setPush(true)
        const run = renderHook(({ on }) => useIsNudgeRun('a', on), { initialProps: { on: true } })
        expect(run.result.current).toBe(true)
        wrap(<PushNudge />)
        expect(await screen.findByText('Get told when it finishes')).toBeDefined()
        // it stays until this run ends, and does not come back
        run.rerender({ on: true })
        expect(run.result.current).toBe(true)
        run.rerender({ on: false })
        expect(run.result.current).toBe(false)
        run.rerender({ on: true })
        expect(run.result.current).toBe(false)
    })

    test('Turn on also asks for finished sessions, which "Important" leaves out', async () => {
        setPush(true)
        wrap(<PushNudge />)
        fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }))
        await waitFor(() =>
            expect(calls.some((call) => (call.body as any)?.notifyLevel === 'ALL')).toBe(true)
        )
        expect(calls.some((call) => call.path.endsWith('/push/subscribe'))).toBe(true)
        await waitFor(() => expect(screen.queryByTestId('push-nudge')).toBeNull())
    })

    test('iPhone in Safari: the action opens the install steps', () => {
        setAgent(IPHONE)
        wrap(<PushNudge />)
        fireEvent.click(screen.getByRole('button', { name: 'Install app' }))
        expect(useAppStore.getState().mobileSheetStart).toBe('install')
    })

    test('a user who picked Nothing is not asked', async () => {
        setPush(true)
        wrap(<PushNudge />, { notifyLevel: 'NONE' })
        await waitFor(() => expect(calls.length).toBeGreaterThan(0))
        expect(screen.queryByTestId('push-nudge')).toBeNull()
    })
})

test('the open session is found by its id when the address has its title', () => {
    const id = '9ea71b98-ab4e-48b4-85c3-641339d8e3c6'
    expect(openSessionId('/sessions/fix-login', id)).toBe(id)
    expect(openSessionId(`/sessions/${id}`, 'other')).toBe(id)
    expect(openSessionId('/settings/account', id)).toBeNull()
})

test('an inbox link opens another session while one is open, not only its address', () => {
    const [open, other] = [
        '9ea71b98-ab4e-48b4-85c3-641339d8e3c6',
        '88f9db0b-1bde-45bc-a53d-c7d53c0ea550',
    ]
    const asked: string[] = []
    const went: string[] = []
    const onOpen = (event: Event) => asked.push((event as CustomEvent).detail.sessionId)
    window.addEventListener('december:open-session', onOpen)
    useAppStore.setState({ activeProjectId: open })
    try {
        openAppLink(`/sessions/${other}`, (path) => went.push(path))
        openAppLink(`/sessions/${open}`, (path) => went.push(path))
        openAppLink('/settings/billing', (path) => went.push(path))
    } finally {
        useAppStore.setState({ activeProjectId: null })
        window.removeEventListener('december:open-session', onOpen)
    }
    expect(asked).toEqual([other])
    expect(went).toEqual([`/sessions/${open}`, '/settings/billing'])
})
