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
const { describeContents } = await import('../src/features/connections/components/PluginsTab')
const { ConnectionsPage } = await import('../src/features/connections/components/ConnectionsPage')
const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')

// the Plugins tab on the real api. only fetch is replaced: the tests read what
// the page shows and which requests it sends

type Call = { method: string; path: string; body: any }

const plugin = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    description: `what ${name} does`,
    version: '1.0.0',
    author: null,
    sourceKind: 'github',
    source: `acme/${name}`,
    commitSha: 'a'.repeat(40),
    enabled: true,
    skills: [
        { name: 'ship', description: 'ship it' },
        { name: 'notes', description: 'write notes' },
    ],
    mcpServers: [{ name: 'docs', transport: 'stdio', target: 'node server.js' }],
    env: [],
    updateAvailable: false,
    fileCount: 4,
    sizeBytes: 2048,
    installedAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...extra,
})

const catalogEntry = (name: string, installed = false) => ({
    name,
    description: `${name} server`,
    category: 'Testing',
    author: 'Someone',
    version: '1.0.0',
    env: name === 'github' ? ['GITHUB_PERSONAL_ACCESS_TOKEN'] : [],
    mcpServers: [name],
    installed,
    updateAvailable: false,
})

const originalFetch = globalThis.fetch
let calls: Call[] = []
let plugins: any[] = []
let catalog: any[] = []
let failNext: { match: string; method?: string; status: number; message: string } | null = null
let failReads = false
let updateChanged = true

const reply = (status: number, payload: Record<string, unknown>) =>
    new Response(JSON.stringify({ success: status < 400, ...payload }), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

const fakeServer = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.slice(url.indexOf('/api/v1') + '/api/v1'.length)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })

    if (
        failNext &&
        path.includes(failNext.match) &&
        (!failNext.method || failNext.method === method)
    ) {
        const { status, message } = failNext
        failNext = null
        return reply(status, { message })
    }
    if (method === 'GET' && failReads) return reply(500, { message: 'down' })

    if (path === '/connections/plugins/marketplace') {
        return reply(200, {
            data: {
                marketplaces: [{ name: 'december-official', description: 'd', plugins: catalog }],
            },
        })
    }
    if (path.startsWith('/connections/plugins')) {
        const name = decodeURIComponent(path.split('/')[3] ?? '')
        if (method === 'GET') return reply(200, { data: { plugins } })
        if (method === 'POST' && !name) {
            const created = plugin(body.source.split('/').pop(), { source: body.source })
            plugins = [...plugins, created]
            catalog = catalog.map((entry) =>
                entry.name === created.name ? { ...entry, installed: true } : entry
            )
            return reply(201, { data: { plugin: created } })
        }
        if (method === 'PATCH') {
            plugins = plugins.map((row) => (row.name === name ? { ...row, ...body } : row))
            return reply(200, { data: { plugin: plugins.find((row) => row.name === name) } })
        }
        if (method === 'POST' && path.endsWith('/update')) {
            plugins = plugins.map((row) =>
                row.name === name ? { ...row, version: '1.1.0', updateAvailable: false } : row
            )
            return reply(200, {
                data: { plugin: plugins.find((row) => row.name === name), changed: updateChanged },
            })
        }
        if (method === 'DELETE') {
            plugins = plugins.filter((row) => row.name !== name)
            return reply(200, { data: { deleted: true } })
        }
    }
    return reply(200, { data: { skills: [], plugins: [], mcps: [] } })
}) as typeof fetch

const LocationProbe: React.FC = () => {
    const location = useLocation()
    return <div data-testid="location">{location.pathname + location.search}</div>
}

const renderAt = (path: string) =>
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <MemoryRouter initialEntries={[path]}>
                <ConnectionsPage />
                <LocationProbe />
            </MemoryRouter>
        </QueryClientProvider>
    )

const location = () => screen.getByTestId('location').textContent
const writes = () => calls.filter((call) => call.method !== 'GET')
const shows = (text: string) => screen.queryByText(text) !== null
/** the installed row of a plugin (a marketplace card can carry the same name) */
const rowOf = async (name: string) =>
    (await screen.findAllByText(name))
        .map((el) => el.closest('[role="button"]'))
        .find(Boolean) as HTMLElement
/** the marketplace card or phone row of an entry */
const cardOf = (name: string) =>
    within(screen.getByRole('region', { name: 'Marketplace' }))
        .getByText(name)
        .closest('div') as HTMLElement
/** the dialog with this title: the closest box around its heading that holds a form */
const dialog = (name: string) => {
    let el: HTMLElement | null = screen.getByRole('heading', { name })
    while (el && !el.querySelector('form')) el = el.parentElement
    return el as HTMLElement
}

/** types into a controlled field (see connections-page.test.tsx) */
const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

beforeEach(() => {
    cleanup()
    setConnectionsDemo(false)
    calls = []
    plugins = [
        plugin('release'),
        plugin('lint', { enabled: false, skills: [], mcpServers: [], updateAvailable: true }),
    ]
    catalog = [catalogEntry('playwright'), catalogEntry('github'), catalogEntry('release', true)]
    failNext = null
    failReads = false
    updateChanged = true
    globalThis.fetch = fakeServer
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    globalThis.fetch = originalFetch
})

describe('plugins tab', () => {
    test('lists the installed plugins with a grey line, and the marketplace, with no sample data', async () => {
        renderAt('/settings/connections/plugins')
        const release = await rowOf('release')
        // G1: the description and what it contains, under the name
        expect(within(release).getByText('what release does · 2 skills, 1 MCP')).toBeDefined()
        expect(within(await rowOf('lint')).getByText('Update')).toBeDefined()
        expect(
            screen.getByRole('switch', { name: 'Turn lint on or off' }).getAttribute('aria-checked')
        ).toBe('false')
        expect(screen.getByRole('heading', { name: 'Installed' })).toBeDefined()
        expect(screen.getByRole('heading', { name: 'Marketplace' })).toBeDefined()
        expect(screen.getByText('Picked by December.')).toBeDefined()
        expect(await screen.findByText('playwright')).toBeDefined()
        expect(screen.getByText('github')).toBeDefined()
        expect(shows('Demo')).toBe(false)
        expect(calls.some((call) => call.path === '/connections/plugins/marketplace')).toBe(true)
        expect(describeContents({ skills: [], mcpServers: [] })).toBe('')
    })

    test('an installed plugin is in Installed only, not again in the marketplace (CN4)', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('playwright')
        const market = screen.getByRole('region', { name: 'Marketplace' })
        expect(within(market).queryByText('release')).toBeNull()
        expect(within(market).queryByText('Installed')).toBeNull()
        expect(await rowOf('release')).toBeDefined()
        expect(within(cardOf('github')).getByRole('button', { name: 'Install' })).toBeDefined()
        // the catalog description is on the card
        expect(within(cardOf('github')).getByText('github server')).toBeDefined()
    })

    test('no plugins: no empty box, the marketplace starts under the toolbar (G3)', async () => {
        plugins = []
        renderAt('/settings/connections/plugins')
        expect(await screen.findByText('playwright')).toBeDefined()
        expect(shows('No plugins yet')).toBe(false)
        expect(screen.queryByRole('heading', { name: 'Installed' })).toBeNull()
        cleanup()
        failReads = true
        renderAt('/settings/connections/plugins')
        expect(await screen.findByText('Could not load plugins')).toBeDefined()
        expect(await screen.findByText('Could not load the marketplace')).toBeDefined()
    })

    test('search filters both lists', async () => {
        renderAt('/settings/connections/plugins')
        await rowOf('release')
        typeInto(screen.getByLabelText('Search plugins'), 'play')
        await waitFor(() => expect(shows('release')).toBe(false))
        expect(screen.getByText('playwright')).toBeDefined()
        expect(screen.getByText('No plugins match')).toBeDefined()
    })

    test('logos: catalog entries by name, marketplace installs by name, others a letter', async () => {
        plugins = [
            plugin('release'),
            plugin('github', { sourceKind: 'marketplace', source: 'github@december-official' }),
        ]
        catalog = [
            catalogEntry('playwright'),
            catalogEntry('fetch'),
            catalogEntry('postgres'),
            catalogEntry('brand-new'),
        ]
        renderAt('/settings/connections/plugins')
        await screen.findByText('playwright')
        const logo = (el: HTMLElement) => el.querySelector('[data-logo]')?.getAttribute('data-logo')
        expect(logo(cardOf('playwright'))).toBe('playwright')
        expect(logo(cardOf('fetch'))).toBe('mcp')
        expect(logo(cardOf('postgres'))).toBe('postgresql')
        expect(logo(cardOf('brand-new'))).toBe('letter')
        expect(logo(await rowOf('github'))).toBe('github')
        // a plugin from a repository keeps its letter, even with a known name
        expect(logo(await rowOf('release'))).toBe('letter')
    })

    test('desktop shows 8 cards, then Show all with the real count', async () => {
        catalog = Array.from({ length: 12 }, (_, i) => catalogEntry(`entry-${i + 1}`))
        renderAt('/settings/connections/plugins')
        await screen.findByText('entry-1')
        expect(shows('entry-8')).toBe(true)
        expect(shows('entry-9')).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'Show all 12' }))
        expect(shows('entry-12')).toBe(true)
        expect(screen.queryByRole('button', { name: 'Show all 12' })).toBeNull()
    })

    test('installs a marketplace plugin after a confirm that says plugins run commands', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('playwright')
        fireEvent.click(within(cardOf('playwright')).getByRole('button', { name: 'Install' }))
        expect(screen.getByText('Install playwright?')).toBeDefined()
        expect(screen.getByText('Plugins can run commands in your sessions.')).toBeDefined()
        expect(writes()).toEqual([])

        fireEvent.click(
            within(dialog('Install playwright?')).getByRole('button', { name: 'Install' })
        )
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'POST', path: '/connections/plugins', body: { source: 'playwright' } },
            ])
        )
        await waitFor(() =>
            expect(screen.getByRole('switch', { name: 'Turn playwright on or off' })).toBeDefined()
        )
        expect((await screen.findAllByText('Installed')).length).toBeGreaterThan(0)
    })

    test('the add button sits beside the search on every width, with no top bar + (U2-A)', async () => {
        renderAt('/settings/connections/plugins')
        const add = screen.getByRole('button', { name: 'Add plugin' })
        expect(add.className.split(' ')).not.toContain('hidden')
        expect(screen.queryByLabelText('Add to Plugins')).toBeNull()
        fireEvent.click(add)
        expect(location()).toBe('/settings/connections/plugins?add=repo')
        expect(screen.getByLabelText('GitHub repository or plugin name')).toBeDefined()
    })

    test('adds a plugin by owner/repo and opens its page', async () => {
        renderAt('/settings/connections/plugins?add=repo')
        const input = screen.getByLabelText('GitHub repository or plugin name')
        typeInto(input, 'acme/tools')
        fireEvent.click(within(dialog('Add plugin')).getByRole('button', { name: 'Install' }))
        await waitFor(() => expect(location()).toBe('/settings/connections/plugins/tools'))
        expect(writes()[0]).toEqual({
            method: 'POST',
            path: '/connections/plugins',
            body: { source: 'acme/tools' },
        })
        expect(await screen.findByText('acme/tools')).toBeDefined()
    })

    test('an install the server refuses keeps the dialog open and says why', async () => {
        failNext = {
            match: '/connections/plugins',
            method: 'POST',
            status: 400,
            message: 'Only public GitHub repositories can be installed.',
        }
        renderAt('/settings/connections/plugins?add=repo')
        typeInto(
            screen.getByLabelText('GitHub repository or plugin name'),
            'https://gitlab.com/a/b'
        )
        fireEvent.click(within(dialog('Add plugin')).getByRole('button', { name: 'Install' }))
        expect((await within(dialog('Add plugin')).findByRole('alert')).textContent).toBe(
            'Only public GitHub repositories can be installed.'
        )
        expect(location()).toBe('/settings/connections/plugins?add=repo')
    })

    test('the install button waits for a source', () => {
        renderAt('/settings/connections/plugins?add=repo')
        const install = within(dialog('Add plugin')).getByRole('button', {
            name: 'Install',
        }) as HTMLButtonElement
        expect(install.disabled).toBe(true)
    })

    test('the switch sends the PATCH, and moves back when the server refuses', async () => {
        renderAt('/settings/connections/plugins')
        const name = 'Turn release on or off'
        fireEvent.click(await screen.findByRole('switch', { name }))
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'PATCH', path: '/connections/plugins/release', body: { enabled: false } },
            ])
        )
        await waitFor(() =>
            expect(screen.getByRole('switch', { name }).getAttribute('aria-checked')).toBe('false')
        )

        failNext = {
            match: '/plugins/lint',
            status: 404,
            message: 'No plugin named lint is installed.',
        }
        fireEvent.click(screen.getByRole('switch', { name: 'Turn lint on or off' }))
        expect((await screen.findByRole('alert')).textContent).toBe(
            'No plugin named lint is installed.'
        )
        expect(
            screen.getByRole('switch', { name: 'Turn lint on or off' }).getAttribute('aria-checked')
        ).toBe('false')
    })

    test('uninstall asks first and names what goes with it', async () => {
        renderAt('/settings/connections/plugins')
        // every row has a ⋯ menu (CN1)
        fireEvent.click(within(await rowOf('release')).getByLabelText('release options'))
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
        expect(screen.getByText('Uninstall release?')).toBeDefined()
        expect(screen.getByText('Its 2 skills, 1 MCP are removed too.')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
        await waitFor(() =>
            expect(screen.queryByRole('switch', { name: 'Turn release on or off' })).toBeNull()
        )
        expect(writes()).toEqual([
            { method: 'DELETE', path: '/connections/plugins/release', body: undefined },
        ])
    })
})

describe('plugins tab on a phone', () => {
    const originalMatchMedia = window.matchMedia
    beforeEach(() => {
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width: 767px'),
            media: query,
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            dispatchEvent: () => false,
        })) as unknown as typeof window.matchMedia
    })
    afterEach(() => {
        window.matchMedia = originalMatchMedia
    })

    test('the marketplace is one list of 5 rows, then a Show all row (U6-A)', async () => {
        catalog = Array.from({ length: 12 }, (_, i) => catalogEntry(`entry-${i + 1}`))
        renderAt('/settings/connections/plugins')
        await screen.findByText('entry-1')
        expect(shows('entry-5')).toBe(true)
        expect(shows('entry-6')).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'Show all 12' }))
        expect(shows('entry-12')).toBe(true)
    })
})

describe('plugin page', () => {
    test('shows the source, version, files, needed secrets and contents', async () => {
        plugins = [
            plugin('github', {
                sourceKind: 'marketplace',
                source: 'github@december-official',
                env: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
                skills: [],
                commitSha: null,
            }),
        ]
        renderAt('/settings/connections/plugins/github')
        expect(await screen.findByText('github@december-official')).toBeDefined()
        expect(screen.getByText('GITHUB_PERSONAL_ACCESS_TOKEN')).toBeDefined()
        expect(screen.getByText('4 files · 2 KB')).toBeDefined()
        expect(screen.getByText('docs')).toBeDefined()
        expect(screen.getByText('MCP (command)')).toBeDefined()
    })

    test('update says when the plugin is up to date or updated', async () => {
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
        expect(await screen.findByText('Updated')).toBeDefined()
        expect(writes()).toEqual([
            { method: 'POST', path: '/connections/plugins/release/update', body: undefined },
        ])
        updateChanged = false
        fireEvent.click(screen.getByRole('button', { name: 'Update' }))
        expect(await screen.findByText('Up to date')).toBeDefined()
    })

    test('an update the server refuses says why', async () => {
        failNext = { match: '/update', status: 502, message: 'GitHub could not be reached.' }
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
        expect((await screen.findByRole('alert')).textContent).toBe('GitHub could not be reached.')
    })

    test('uninstall from the page goes back to the list', async () => {
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByLabelText('Plugin options'))
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
        fireEvent.click(
            within(dialog('Uninstall release?')).getByRole('button', { name: 'Uninstall' })
        )
        await waitFor(() => expect(location()).toBe('/settings/connections/plugins'))
    })

    test('a plugin that is not installed says so', async () => {
        renderAt('/settings/connections/plugins/nothing')
        expect(await screen.findByText('Plugin not found')).toBeDefined()
    })
})
