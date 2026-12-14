import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, fireEvent, cleanup, within } = await import('@testing-library/react')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { getViewForPath } = await import('../src/app/types')
const { ConnectionsPage } = await import('../src/features/connections/components/ConnectionsPage')
const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')
const { SETTINGS_PAGES } = await import('../src/features/navigation/search/searchItems')

const profile = {
    id: 'user-1',
    name: 'Test',
    email: 'test@example.com',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    emailVerified: true,
    receiveNotification: true,
    googleId: null as string | null,
    githubConnected: false,
    githubUsername: undefined as string | undefined,
}

const LocationProbe: React.FC = () => {
    const location = useLocation()
    return <div data-testid="location">{location.pathname + location.search}</div>
}

const renderAt = (path: string, profileOverride: Partial<typeof profile> = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['profile'], { ...profile, ...profileOverride })
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={[path]}>
                <ConnectionsPage />
                <LocationProbe />
            </MemoryRouter>
        </QueryClientProvider>
    )
}

const location = () => screen.getByTestId('location').textContent

/**
 * types into a controlled field. when another test file loaded react-dom before the
 * dom existed, react falls back to watching focus + key events instead of input
 * events, so send those too.
 */
const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

// the tabs read the api: every read answers with empty lists
const originalFetch = globalThis.fetch
const emptyServer = (async () =>
    new Response(
        JSON.stringify({
            success: true,
            data: { skills: [], plugins: [], mcps: [], rules: [], memories: [], marketplaces: [] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as unknown as typeof fetch

beforeEach(() => {
    cleanup()
    globalThis.fetch = emptyServer
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    globalThis.fetch = originalFetch
})

describe('connections routes', () => {
    test('connections urls, old and new, open settings', () => {
        expect(getViewForPath('/settings/connections')).toBe('profile')
        expect(getViewForPath('/settings/connections/skills/new')).toBe('profile')
        expect(getViewForPath('/connections')).toBe('profile')
        expect(getViewForPath('/connections/skills/new')).toBe('profile')
        expect(getViewForPath('/settings/repositories')).toBe('profile')
        expect(getViewForPath('/settings/secrets')).toBe('profile')
    })

    test('old urls redirect, and plugins is the first tab', () => {
        renderAt('/connections')
        expect(location()).toBe('/settings/connections/plugins')
        cleanup()
        renderAt('/connections/mcps/sentry')
        expect(location()).toBe('/settings/connections/mcps/sentry')
        cleanup()
        renderAt('/settings/connections')
        expect(location()).toBe('/settings/connections/plugins')
        cleanup()
        renderAt('/settings/connections/nope')
        expect(location()).toBe('/settings/connections/plugins')
    })

    test('apps moved to the Repositories page (U7-A)', () => {
        for (const path of [
            '/settings/connections/apps',
            '/settings/connections/apps/github',
            '/integrations',
            '/connectors/github',
            '/settings/integrations',
        ]) {
            renderAt(path)
            expect(location()).toBe('/settings/repositories')
            cleanup()
        }
    })

    test('rules open the Memory tab, a rule keeps its page, hooks open Plugins', async () => {
        renderAt('/settings/connections/rules')
        expect(location()).toBe('/settings/connections/memory')
        cleanup()
        renderAt('/settings/connections/rules/new')
        expect(location()).toBe('/settings/connections/rules/new')
        expect(await screen.findByRole('heading', { name: 'New rule' })).toBeDefined()
        // the back links (phone top bar and page) go to the Memory tab
        fireEvent.click(screen.getAllByRole('button', { name: 'Memory' })[1] as HTMLElement)
        expect(location()).toBe('/settings/connections/memory')
        cleanup()
        renderAt('/settings/connections/hooks')
        expect(location()).toBe('/settings/connections/plugins')
        cleanup()
        renderAt('/settings/connections/hooks/h1')
        expect(location()).toBe('/settings/connections/plugins')
    })

    test('search points at the pages under settings, with no apps, hooks or rules', () => {
        const paths = SETTINGS_PAGES.map((page) => page.path)
        expect(paths).toContain('/settings/connections/mcps')
        expect(paths).toContain('/settings/connections/memory')
        expect(paths).toContain('/settings/repositories')
        expect(paths.some((path) => /connections\/(apps|hooks|rules)/.test(path))).toBe(false)
        expect(paths.some((path) => path.startsWith('/connections/'))).toBe(false)
    })
})

describe('the page', () => {
    beforeEach(() => setConnectionsDemo(false))

    test('four tabs in order, the new grey line, and no button beside the title', () => {
        renderAt('/settings/connections/plugins')
        expect(screen.getByRole('heading', { name: 'Connections' })).toBeDefined()
        // PG1-A: the grey line follows the tab
        expect(screen.getByText('Bundles of skills and MCPs for your sessions.')).toBeDefined()
        const tabs = within(screen.getByRole('radiogroup', { name: 'Connections sections' }))
            .getAllByRole('radio')
            .map((tab) => tab.textContent)
        expect(tabs).toEqual(['Plugins', 'Skills', 'MCPs', 'Memory'])
        expect(screen.queryByRole('button', { name: 'Import setup' })).toBeNull()
        expect(screen.queryByText('Apps')).toBeNull()
        expect(screen.queryByText('Hooks')).toBeNull()
    })

    test('on phones the tabs fill the width in equal parts (U3-A)', () => {
        renderAt('/settings/connections/plugins')
        const group = screen.getByRole('radiogroup', { name: 'Connections sections' })
        expect(group.className).toContain('w-full')
        for (const tab of within(group).getAllByRole('radio')) {
            expect(tab.className).toContain('flex-1')
        }
    })

    test('no + in the phone top bar on any tab (U2-A)', () => {
        for (const tab of ['plugins', 'skills', 'mcps', 'memory']) {
            renderAt(`/settings/connections/${tab}`)
            expect(screen.queryByLabelText(/^Add to /)).toBeNull()
            cleanup()
        }
    })

    test('the tab buttons switch the url', () => {
        renderAt('/settings/connections/plugins')
        fireEvent.click(screen.getByRole('radio', { name: 'MCPs' }))
        expect(location()).toBe('/settings/connections/mcps')
    })
})
