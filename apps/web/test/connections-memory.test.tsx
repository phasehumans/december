import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, screen, fireEvent, cleanup, waitFor, within } =
    await import('@testing-library/react')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { ConnectionsPage } = await import('../src/features/connections/components/ConnectionsPage')
const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')

// the Memory tab on the real api (M1-M11: rules and memories are one list), and the page
// shell. only fetch is replaced: the tests read what the page shows and which request it sends.

type Memory = {
    id: string
    content: string
    source: 'agent' | 'user'
    enabled: boolean
    sessionId: string | null
    sessionTitle: string | null
    createdAt: string
    updatedAt: string
}
type Call = { method: string; path: string; body: any }

const originalFetch = globalThis.fetch

let calls: Call[] = []
let memories: Memory[] = []
let memoryEnabled = true
let failNext: { match: string; method?: string; status: number; message: string } | null = null
let failReads: string[] = []
let nextId = 0

const reply = (status: number, payload: Record<string, unknown>) =>
    new Response(JSON.stringify({ success: status < 400, ...payload }), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

const memoryRow = (content: string, extra: Partial<Memory> = {}): Memory => ({
    id: `00000000-0000-4000-8000-${String(++nextId).padStart(12, '0')}`,
    content,
    source: 'user',
    enabled: true,
    sessionId: null,
    sessionTitle: null,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    ...extra,
})

const fakeServer = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.slice(url.indexOf('/api/v1') + '/api/v1'.length)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })

    if (method === 'GET' && failReads.some((match) => path.startsWith(match))) {
        return reply(500, { message: 'down' })
    }
    if (
        failNext &&
        path.includes(failNext.match) &&
        (!failNext.method || failNext.method === method)
    ) {
        const { status, message } = failNext
        failNext = null
        return reply(status, { message })
    }

    if (path === '/integrations/gitlab') {
        return reply(200, { data: { available: true, connected: true, username: 'jo-gl' } })
    }
    if (path.startsWith('/connections/memory')) {
        const id = path.split('/')[3] ?? ''
        if (method === 'GET') {
            return reply(200, { data: { enabled: memoryEnabled, memories } })
        }
        if (method === 'PUT' && id === 'settings') {
            memoryEnabled = body.enabled
            return reply(200, { data: { enabled: memoryEnabled } })
        }
        if (method === 'POST') {
            const memory = memoryRow(body.content)
            memories = [memory, ...memories]
            return reply(201, { data: { memory } })
        }
        if (method === 'PATCH') {
            const memory = { ...memories.find((m) => m.id === id)!, ...body }
            memories = memories.map((m) => (m.id === id ? memory : m))
            return reply(200, { data: { memory } })
        }
        if (method === 'DELETE' && id) {
            memories = memories.filter((m) => m.id !== id)
            return reply(200, { data: { deleted: true } })
        }
        if (method === 'DELETE') {
            const deleted = memories.length
            memories = []
            return reply(200, { data: { deleted } })
        }
    }
    return reply(404, { message: 'not found' })
}) as typeof fetch

const writes = () => calls.filter((call) => call.method !== 'GET')

const LocationProbe: React.FC = () => {
    const location = useLocation()
    return <div data-testid="location">{location.pathname + location.search}</div>
}

let client: InstanceType<typeof QueryClient>

const renderAt = (path: string, profile: Record<string, unknown> | null = {}) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    if (profile) {
        client.setQueryData(['profile'], {
            id: 'u1',
            name: 'Jo',
            email: 'jo@example.com',
            githubConnected: false,
            ...profile,
        })
    }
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
const shows = (text: string) => screen.queryByText(text) !== null

const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

/** the open modal: it is drawn in a portal over the page */
const dialog = () => {
    const found = document.body.querySelector('[class*="z-[9999]"]')
    if (!found) throw new Error('no dialog is open')
    return found as HTMLElement
}
const isDialogOpen = () => document.body.querySelector('[class*="z-[9999]"]') !== null

beforeEach(() => {
    cleanup()
    setConnectionsDemo(false)
    calls = []
    nextId = 0
    memories = [
        memoryRow('prefers bun over npm', {
            source: 'agent',
            sessionId: 's1',
            sessionTitle: 'fix auth redirect',
        }),
        memoryRow('lowercase commit messages'),
        // an old rule: long text, the list shows its first line
        memoryRow('\n# Code style\n- arrow functions\n- no em dashes', { enabled: false }),
    ]
    memoryEnabled = true
    failNext = null
    failReads = []
    globalThis.fetch = fakeServer
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    globalThis.fetch = originalFetch
})

describe('memory tab', () => {
    test('one flat list: the first line, where each came from, the date, a switch and ⋯ (M2, M6)', async () => {
        renderAt('/settings/connections/memory')
        expect(await screen.findByText('prefers bun over npm')).toBeDefined()
        expect(shows('lowercase commit messages')).toBe(true)
        // an old rule shows only its first line, and no name
        expect(shows('# Code style')).toBe(true)
        expect(shows('- arrow functions')).toBe(false)
        expect(screen.getAllByText('You').length).toBeGreaterThan(0)
        expect(screen.getAllByText('Nov 20').length).toBeGreaterThan(0)
        // no Rules section, no Add rule (M1)
        expect(screen.queryByRole('region', { name: 'Rules' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull()
        expect(screen.getAllByRole('button', { name: 'Add memory' })).toHaveLength(1)
        expect(screen.getByLabelText('Search memories')).toBeDefined()
        expect(screen.getAllByRole('button', { name: 'Memory row options' })).toHaveLength(3)
        expect(
            screen
                .getByRole('switch', { name: 'Turn # Code style on or off' })
                .getAttribute('aria-checked')
        ).toBe('false')
        const section = screen.getByRole('region', { name: 'Memories' })
        expect(within(section).getByRole('heading', { name: 'Memories' })).toBeDefined()
        expect(within(section).getByText('3 of 100')).toBeDefined()
        expect(shows('Demo')).toBe(false)
    })

    test('the session a memory came from is a link to the session (M6)', async () => {
        renderAt('/settings/connections/memory')
        await screen.findByText('prefers bun over npm')
        const links = screen.getAllByRole('link', { name: 'fix auth redirect' })
        expect(links.length).toBeGreaterThan(0)
        expect(links[0]?.getAttribute('href')).toBe('/sessions/s1')
        // the link does not open the edit dialog
        fireEvent.click(links[0]!)
        expect(isDialogOpen()).toBe(false)
        await waitFor(() => expect(location()).toBe('/sessions/s1'))
    })

    test('the top switch is "Let December save memories" (M4)', async () => {
        renderAt('/settings/connections/memory')
        const sw = await screen.findByRole('switch', { name: 'Let December save memories' })
        expect(shows('Let December save memories')).toBe(true)
        expect(shows('Use in cloud sessions')).toBe(false)
        await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false))
        expect(sw.getAttribute('aria-checked')).toBe('true')
        fireEvent.click(sw)
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'PUT', path: '/connections/memory/settings', body: { enabled: false } },
            ])
        )
        await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('false'))

        failNext = {
            match: '/connections/memory/settings',
            status: 400,
            message: 'memory could not change',
        }
        fireEvent.click(sw)
        expect(await screen.findByText('Memory could not change')).toBeDefined()
        await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('false'))
    })

    test('the switch of a row sends the PATCH, and moves back when the server refuses (M3)', async () => {
        renderAt('/settings/connections/memory')
        const sw = await screen.findByRole('switch', {
            name: 'Turn lowercase commit messages on or off',
        })
        fireEvent.click(sw)
        await waitFor(() =>
            expect(writes()).toEqual([
                {
                    method: 'PATCH',
                    path: '/connections/memory/00000000-0000-4000-8000-000000000002',
                    body: { enabled: false },
                },
            ])
        )
        await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('false'))
        // the switch does not open the edit dialog
        expect(isDialogOpen()).toBe(false)

        failNext = {
            match: '/connections/memory/00000000-0000-4000-8000-000000000001',
            status: 400,
            message: 'the memory could not change',
        }
        const other = screen.getByRole('switch', { name: 'Turn prefers bun over npm on or off' })
        fireEvent.click(other)
        expect(await screen.findByText('The memory could not change')).toBeDefined()
        await waitFor(() => expect(other.getAttribute('aria-checked')).toBe('true'))
    })

    test('an empty account says so and adds a memory from the dialog', async () => {
        memories = []
        renderAt('/settings/connections/memory')
        expect(await screen.findByText('No memories yet')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Add memory' }))
        const field = within(dialog()).getByLabelText('Memory')
        typeInto(field, '  uses pnpm in acme/web  ')
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Add memory' }))
        await waitFor(() =>
            expect(writes()).toEqual([
                {
                    method: 'POST',
                    path: '/connections/memory',
                    body: { content: 'uses pnpm in acme/web' },
                },
            ])
        )
        expect(await screen.findByText('uses pnpm in acme/web')).toBeDefined()
        await waitFor(() => expect(isDialogOpen()).toBe(false))
    })

    test('the dialog takes long text from you, up to 16 KB, in a tall box (M7, M11)', async () => {
        renderAt('/settings/connections/memory?add=1')
        const field = (await screen.findByLabelText('Memory')) as HTMLTextAreaElement
        expect(Number(field.getAttribute('rows'))).toBeGreaterThanOrEqual(10)
        const submit = within(dialog()).getByRole('button', {
            name: 'Add memory',
        }) as HTMLButtonElement
        typeInto(field, 'x'.repeat(2000))
        expect(submit.disabled).toBe(false)
        expect(within(dialog()).getByText('2 KB / 16 KB')).toBeDefined()
        typeInto(field, 'x'.repeat(16 * 1024 + 1))
        expect(submit.disabled).toBe(true)
        // no helper line under the title
        expect(shows('One short fact the agent keeps across sessions.')).toBe(false)
    })

    test('a memory December saved keeps the 500 character limit (M7)', async () => {
        renderAt('/settings/connections/memory')
        fireEvent.click(await screen.findByText('prefers bun over npm'))
        const field = within(dialog()).getByLabelText('Memory')
        typeInto(field, 'x'.repeat(501))
        const save = within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement
        expect(save.disabled).toBe(true)
        expect(within(dialog()).getByText('501 / 500')).toBeDefined()
    })

    test('a row opens the edit dialog, and a save sends the PATCH and keeps its place', async () => {
        renderAt('/settings/connections/memory')
        fireEvent.click(await screen.findByText('lowercase commit messages'))
        const field = within(dialog()).getByLabelText('Memory') as HTMLTextAreaElement
        expect(field.value).toBe('lowercase commit messages')
        const save = within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement
        // nothing changed yet
        expect(save.disabled).toBe(true)
        typeInto(field, 'lowercase commits and pr titles')
        fireEvent.click(save)
        await waitFor(() => expect(writes().length).toBe(1))
        expect(writes()[0]?.method).toBe('PATCH')
        expect(writes()[0]?.body).toEqual({ content: 'lowercase commits and pr titles' })
        expect(await screen.findByText('lowercase commits and pr titles')).toBeDefined()
        const rows = screen.getAllByRole('switch', { name: /^Turn / })
        expect(rows[1]?.getAttribute('aria-label')).toBe(
            'Turn lowercase commits and pr titles on or off'
        )
    })

    test('a save the server refuses stays in the dialog with the reason', async () => {
        failNext = {
            match: '/connections/memory',
            method: 'POST',
            status: 400,
            message: 'All your memories together can be up to 32 KiB. Make one shorter.',
        }
        renderAt('/settings/connections/memory?add=1')
        typeInto(await screen.findByLabelText('Memory'), 'x')
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Add memory' }))
        expect(
            await within(dialog()).findByText(
                'All your memories together can be up to 32 KiB. Make one shorter.'
            )
        ).toBeDefined()
    })

    test('a full account cannot add more from the dialog (M8)', async () => {
        memories = Array.from({ length: 100 }, (_, i) => memoryRow(`fact ${i}`))
        renderAt('/settings/connections/memory?add=1')
        expect(
            await screen.findByText('You can keep up to 100 memories. Delete one first.')
        ).toBeDefined()
    })

    test('an account over the cap after the move lists every memory', async () => {
        memories = Array.from({ length: 103 }, (_, i) => memoryRow(`fact ${i}`))
        renderAt('/settings/connections/memory')
        expect(await screen.findByText('fact 102')).toBeDefined()
        expect(shows('103 of 100')).toBe(true)
    })

    test('delete asks first and sends the DELETE of that memory', async () => {
        renderAt('/settings/connections/memory')
        await screen.findByText('prefers bun over npm')
        fireEvent.click(screen.getAllByRole('button', { name: 'Memory row options' })[0]!)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(screen.getByText('Delete this memory')).toBeDefined()
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(writes()[0]?.method).toBe('DELETE'))
        expect(writes()[0]?.path).toBe('/connections/memory/00000000-0000-4000-8000-000000000001')
        await waitFor(() => expect(shows('prefers bun over npm')).toBe(false))
    })

    test('E8: a delete the server refuses stays in the dialog and says why', async () => {
        failNext = {
            match: '/connections/memory/',
            method: 'DELETE',
            status: 500,
            message: 'Try later.',
        }
        renderAt('/settings/connections/memory')
        await screen.findByText('prefers bun over npm')
        fireEvent.click(screen.getAllByRole('button', { name: 'Memory row options' })[0]!)
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
        expect((await within(dialog()).findByRole('alert')).textContent).toBe('Try later.')
        expect(shows('Delete this memory')).toBe(true)
        // the row is still in the list (the dialog names the memory too)
        expect(screen.getAllByText('prefers bun over npm').length).toBe(2)
    })

    test('delete all stays in the ⋯ menu of the heading, asks first, then empties the list', async () => {
        renderAt('/settings/connections/memory')
        await screen.findByText('prefers bun over npm')
        const section = screen.getByRole('region', { name: 'Memories' })
        fireEvent.click(within(section).getByRole('button', { name: 'Memory options' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete all' }))
        expect(screen.getByText('Delete all 3 memories')).toBeDefined()
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete all' }))
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'DELETE', path: '/connections/memory', body: undefined },
            ])
        )
        expect(await screen.findByText('No memories yet')).toBeDefined()
    })

    test('a list that cannot load says so, with Try again', async () => {
        failReads = ['/connections/memory']
        renderAt('/settings/connections/memory')
        expect(await screen.findByText('Could not load memory')).toBeDefined()
        failReads = []
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('prefers bun over npm')).toBeDefined()
    })

    test('a memory link opens the tab, and Add memory beside the search opens the dialog', async () => {
        renderAt('/settings/connections/memory/some-id')
        await waitFor(() => expect(location()).toBe('/settings/connections/memory'))
        await screen.findByText('prefers bun over npm')
        fireEvent.click(screen.getByRole('button', { name: 'Add memory' }))
        expect(await screen.findByText('Add memory', { selector: 'h2' })).toBeDefined()
    })

    test('search filters by the whole text and by session', async () => {
        renderAt('/settings/connections/memory')
        await screen.findByText('prefers bun over npm')
        typeInto(screen.getByLabelText('Search memories'), 'auth redirect')
        expect(shows('prefers bun over npm')).toBe(true)
        expect(shows('lowercase commit messages')).toBe(false)
        // a word below the first line still finds the memory
        typeInto(screen.getByLabelText('Search memories'), 'em dashes')
        expect(shows('# Code style')).toBe(true)
        expect(shows('prefers bun over npm')).toBe(false)
        typeInto(screen.getByLabelText('Search memories'), 'nothing like this')
        expect(shows('No memories match')).toBe(true)
    })

    test('the old rule urls open the Memory tab (M1)', async () => {
        renderAt('/settings/connections/rules/code-style')
        await waitFor(() => expect(location()).toBe('/settings/connections/memory'))
        cleanup()
        renderAt('/settings/connections/rules/new')
        await waitFor(() => expect(location()).toBe('/settings/connections/memory'))
        expect(calls.some((call) => call.path.startsWith('/connections/rules'))).toBe(false)
    })
})

describe('page shell', () => {
    test('the heading has one grey line and every tab is a button', async () => {
        renderAt('/settings/connections/skills')
        expect(screen.getByRole('heading', { name: 'Connections' })).toBeDefined()
        // PG1-A: the grey line of the Skills tab
        expect(shows('Instructions a session loads when it needs them.')).toBe(true)
        const tabs = within(screen.getByRole('radiogroup', { name: 'Connections sections' }))
        for (const name of ['Plugins', 'Skills', 'MCPs', 'Memory']) {
            expect(tabs.getByRole('radio', { name: new RegExp(`^${name}`) })).toBeDefined()
        }
        expect(tabs.queryByRole('radio', { name: 'Rules' })).toBeNull()
        fireEvent.click(tabs.getByRole('radio', { name: 'Memory' }))
        expect(location()).toBe('/settings/connections/memory')
    })

    test('the Memory tab line is "What December remembers in every session." (M11)', async () => {
        renderAt('/settings/connections/memory')
        expect(shows('What December remembers in every session.')).toBe(true)
        expect(shows('Rules every session follows, and what December remembers.')).toBe(false)
    })
})
