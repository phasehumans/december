import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test, spyOn } from 'bun:test'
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
    title: name,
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
    signIn: null,
    updateAvailable: false,
    fileCount: 4,
    sizeBytes: 2048,
    installedAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...extra,
})

/** "brave-search" to "Brave Search": the catalog has brand names (C2-A) */
const titleOf = (name: string) =>
    name === 'github'
        ? 'GitHub'
        : name
              .split('-')
              .map((word) => word[0]!.toUpperCase() + word.slice(1))
              .join(' ')

const catalogEntry = (name: string, installed = false) => ({
    name,
    title: titleOf(name),
    description: `${name} server`,
    category: 'Testing',
    author: 'Someone',
    version: '1.0.0',
    docs: `https://docs.example.com/${name}`,
    keyUrl: name === 'github' ? 'https://github.com/settings/tokens' : null,
    env: name === 'github' ? ['GITHUB_PERSONAL_ACCESS_TOKEN'] : [],
    secrets:
        name === 'github'
            ? [
                  {
                      name: 'GITHUB_PERSONAL_ACCESS_TOKEN',
                      label: 'Personal access token',
                      setting: false,
                      optional: false,
                  },
              ]
            : [],
    needsSignIn: name === 'notion',
    mcpServers: [name],
    servers: [
        name === 'github'
            ? { name, kind: 'hosted', target: 'api.githubcopilot.com' }
            : { name, kind: 'command', target: 'npx' },
    ],
    skills:
        name === 'github'
            ? [{ name: 'triage-issues', description: 'Sorts issues.', from: null }]
            : [{ name: 'page-tests', description: 'Tests.', from: 'acme/skills' }],
    installed,
    updateAvailable: false,
})

const originalFetch = globalThis.fetch
let calls: Call[] = []
let plugins: any[] = []
let catalog: any[] = []
let secrets: any[] = []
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
    const body =
        init?.body instanceof Blob
            ? init.body
            : init?.body
              ? JSON.parse(String(init.body))
              : undefined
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

    if (path === '/secrets' && method === 'GET') return reply(200, { data: { secrets } })
    if (path === '/secrets/batch' && method === 'POST') {
        const created = body.secrets.map((row: { name: string }) => ({
            id: `s-${row.name}`,
            name: row.name,
            repoFullName: null,
        }))
        secrets = [...secrets, ...created]
        return reply(201, { data: { secrets: created } })
    }
    if (path === '/secrets' && method === 'POST') {
        const created = { id: `s-${body.name}`, note: null, createdAt: '', updatedAt: '', ...body }
        secrets = [...secrets, created]
        return reply(201, { data: { secret: created } })
    }
    if (path === '/connections/plugins/marketplace') {
        return reply(200, {
            data: {
                marketplaces: [{ name: 'december-official', description: 'd', plugins: catalog }],
            },
        })
    }
    if (path.startsWith('/connections/sign-ins/')) {
        if (method === 'POST') return reply(200, { data: { url: 'https://mcp.notion.com/go' } })
        plugins = plugins.map((row) =>
            row.signIn ? { ...row, signIn: { state: 'signed_out', account: null } } : row
        )
        return reply(200, { data: { signedOut: true } })
    }
    if (path.startsWith('/connections/plugins/upload/check')) {
        const { name, version, skills, mcpServers } = plugin('tools')
        return reply(200, {
            data: {
                plugin: { name, version, skills, mcpServers, env: ['DB_URL'] },
                replaces: plugins.some((row) => row.name === 'tools'),
            },
        })
    }
    if (path.startsWith('/connections/plugins/upload')) {
        const created = plugin('tools', { sourceKind: 'upload', source: 'tools.zip' })
        plugins = [...plugins.filter((row) => row.name !== 'tools'), created]
        return reply(201, { data: { plugin: created } })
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
/** the installed row of a plugin (I1-A: a flat row that opens its page) */
const rowOf = async (name: string) =>
    (await screen.findByRole('button', { name: `Open ${name}` })) as HTMLElement
/** the marketplace row of an entry (L1-A: a flat row that opens its details) */
const cardOf = (title: string) =>
    within(screen.getByRole('region', { name: 'Marketplace' })).getByRole('button', {
        name: `${title} details`,
    }) as HTMLElement
/** the titles of the marketplace rows, in their order */
const marketTitles = () =>
    within(screen.getByRole('region', { name: 'Marketplace' }))
        .getAllByRole('button', { name: / details$/ })
        .map((row) => row.getAttribute('aria-label')!.replace(/ details$/, ''))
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
    secrets = []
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
    test('lists the installed plugins with their status, and the marketplace, with no sample data', async () => {
        renderAt('/settings/connections/plugins')
        // I1-A: flat rows, the status is the line under the name
        expect(within(await rowOf('release')).getByText('On')).toBeDefined()
        expect(within(await rowOf('lint')).getByText('Off')).toBeDefined()
        // no switch and no pill on a row (P3-A, G2-A)
        expect(screen.queryAllByRole('switch')).toEqual([])
        expect(screen.getByRole('heading', { name: 'Installed' })).toBeDefined()
        expect(screen.getByRole('heading', { name: 'Marketplace' })).toBeDefined()
        expect(screen.getByText('Picked by December.')).toBeDefined()
        expect(await screen.findByText('Playwright')).toBeDefined()
        expect(screen.getByText('GitHub')).toBeDefined()
        expect(screen.queryByRole('link', { name: 'Open on GitHub ↗' })).toBeNull()
        expect(shows('Demo')).toBe(false)
        expect(calls.some((call) => call.path === '/connections/plugins/marketplace')).toBe(true)
        expect(describeContents({ skills: [], mcpServers: [] })).toBe('')
    })

    test('an update reads Update ready, a missing secret first, with no button on the row', async () => {
        plugins = [
            plugin('release', { updateAvailable: true }),
            plugin('notes', { env: ['NOTES_TOKEN'], updateAvailable: true }),
        ]
        renderAt('/settings/connections/plugins')
        expect(within(await rowOf('release')).getByText('Update ready')).toBeDefined()
        const notes = await rowOf('notes')
        expect(await within(notes).findByText('Needs a secret')).toBeDefined()
        // P4-A: the secret is added on the plugin page, not from the row
        expect(within(notes).queryByRole('button', { name: 'Add secret' })).toBeNull()
    })

    test('an installed plugin is in Installed only, not again in the marketplace (CN4)', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('Playwright')
        const market = screen.getByRole('region', { name: 'Marketplace' })
        expect(within(market).queryByText('Release')).toBeNull()
        expect(await rowOf('release')).toBeDefined()
        expect(within(cardOf('GitHub')).getByRole('button', { name: 'Install' })).toBeDefined()
        expect(within(cardOf('GitHub')).getByText('github server')).toBeDefined()
    })

    test('no plugins: no empty box, the marketplace starts under the toolbar (G3)', async () => {
        plugins = []
        renderAt('/settings/connections/plugins')
        expect(await screen.findByText('Playwright')).toBeDefined()
        expect(shows('No plugins yet')).toBe(false)
        expect(screen.queryByRole('heading', { name: 'Installed' })).toBeNull()
        cleanup()
        failReads = true
        renderAt('/settings/connections/plugins')
        expect(await screen.findByText('Could not load plugins')).toBeDefined()
        expect(await screen.findByText('Could not load the marketplace')).toBeDefined()
        // E7: each part that did not load is one grey row with its own Try again
        expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2)
    })

    test('search filters both lists', async () => {
        renderAt('/settings/connections/plugins')
        await rowOf('release')
        // MK7-A: the search counts both lists (2 installed, 2 left in the marketplace)
        typeInto(await screen.findByLabelText('Search 4 plugins'), 'play')
        await waitFor(() => expect(shows('release')).toBe(false))
        expect(screen.getByText('Playwright')).toBeDefined()
        // A17: no installed plugin matches, so the Installed list is not shown (no empty box)
        expect(screen.queryByRole('region', { name: 'Installed' })).toBeNull()
        expect(screen.queryByText('No plugins match')).toBeNull()
        // nothing matches in the marketplace: the drawing and the title, as other empty results
        typeInto(screen.getByLabelText('Search 4 plugins'), 'zzzqq')
        const empty = await screen.findByText('No plugins match')
        expect(empty.tagName).toBe('H3')
        expect(empty.closest('[data-list-empty]')?.querySelector('svg')).not.toBeNull()
    })

    test('search is the only filter: it matches the category too, with no chips (P1-B)', async () => {
        catalog = [
            { ...catalogEntry('playwright'), category: 'Browsers' },
            { ...catalogEntry('postgres'), category: 'Databases' },
            { ...catalogEntry('sqlite'), category: 'Databases' },
        ]
        renderAt('/settings/connections/plugins')
        await screen.findByText('Playwright')
        expect(screen.queryByRole('radiogroup', { name: 'Category' })).toBeNull()
        expect(screen.queryByText('All categories')).toBeNull()
        typeInto(await screen.findByLabelText(/^Search \d+ plugins$/), 'databases')
        await waitFor(() => expect(shows('Playwright')).toBe(false))
        expect(marketTitles()).toEqual(['Postgres', 'Sqlite'])
    })

    test('logos: catalog entries by name, marketplace installs by name, others a letter', async () => {
        plugins = [
            plugin('release'),
            plugin('github', {
                title: 'GitHub',
                sourceKind: 'marketplace',
                source: 'github@december-official',
            }),
        ]
        catalog = [
            catalogEntry('playwright'),
            catalogEntry('fetch'),
            catalogEntry('postgres'),
            catalogEntry('brand-new'),
        ]
        renderAt('/settings/connections/plugins')
        await screen.findByText('Playwright')
        const logo = (el: HTMLElement) => el.querySelector('[data-logo]')?.getAttribute('data-logo')
        expect(logo(cardOf('Playwright'))).toBe('playwright')
        expect(logo(cardOf('Fetch'))).toBe('mcp')
        expect(logo(cardOf('Postgres'))).toBe('postgresql')
        expect(logo(cardOf('Brand New'))).toBe('letter')
        expect(logo(await rowOf('GitHub'))).toBe('github')
        // a plugin from a repository keeps its letter, even with a known name
        expect(logo(await rowOf('release'))).toBe('letter')
    })

    test('shows every entry, A to Z by its name, with no Show all (L2-A, C3-A)', async () => {
        catalog = ['zeta', 'alpha', 'github', 'mid'].map((name) => catalogEntry(name))
        renderAt('/settings/connections/plugins')
        await screen.findByText('Zeta')
        expect(marketTitles()).toEqual(['Alpha', 'GitHub', 'Mid', 'Zeta'])
        cleanup()
        catalog = Array.from({ length: 40 }, (_, i) => catalogEntry(`entry-${i + 1}`))
        renderAt('/settings/connections/plugins')
        await screen.findByText('Entry 40')
        expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull()
    })

    test('installs a marketplace plugin after a confirm that says plugins run commands', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('Playwright')
        fireEvent.click(within(cardOf('Playwright')).getByRole('button', { name: 'Install' }))
        const confirm = dialog('Playwright')
        expect(screen.getByText('Plugins can run commands in your sessions.')).toBeDefined()
        // it says where the server runs, and asks for no key
        expect(within(confirm).getByText('Runs npx')).toBeDefined()
        expect(within(confirm).queryByRole('textbox')).toBeNull()
        expect(writes()).toEqual([])

        fireEvent.click(within(confirm).getByRole('button', { name: 'Install' }))
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'POST', path: '/connections/plugins', body: { source: 'playwright' } },
            ])
        )
        expect(await within(await rowOf('playwright')).findByText('Installed')).toBeDefined()
    })

    test('the add button sits beside the search on every width, with no top bar + (U2-A)', async () => {
        renderAt('/settings/connections/plugins')
        const add = screen.getByRole('button', { name: 'Add plugin' })
        expect(add.className.split(' ')).not.toContain('hidden')
        expect(screen.queryByLabelText('Add to Plugins')).toBeNull()
        fireEvent.click(add)
        fireEvent.click(screen.getByRole('menuitem', { name: 'From a repository' }))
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

    const pickZip = (size = 10) => {
        const file = new File(['x'.repeat(size)], 'tools.zip', { type: 'application/zip' })
        fireEvent.change(screen.getByLabelText('Plugin .zip'), { target: { files: [file] } })
    }

    test('uploads a .zip: shows what is in it first, then installs (#663)', async () => {
        renderAt('/settings/connections/plugins')
        fireEvent.click(screen.getByRole('button', { name: 'Add plugin' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Upload .zip' }))
        const modal = within(dialog('Upload plugin'))
        const install = modal.getByRole('button', { name: 'Install' }) as HTMLButtonElement
        expect(install.disabled).toBe(true)
        // A16: the app's own button, and the file name beside it after a pick
        expect(modal.getByRole('button', { name: 'Choose file' })).toBeDefined()
        expect(modal.queryByTestId('plugin-zip-name')).toBeNull()
        pickZip()
        expect(modal.getByTestId('plugin-zip-name').textContent).toBe('tools.zip')
        expect(await modal.findByText('ship')).toBeDefined()
        expect(modal.getByText('Runs node')).toBeDefined()
        expect(modal.getByText('DB_URL')).toBeDefined()
        expect(writes().map((call) => call.path)).toEqual([
            '/connections/plugins/upload/check?fileName=tools.zip',
        ])
        fireEvent.click(modal.getByRole('button', { name: 'Install' }))
        await waitFor(() => expect(location()).toBe('/settings/connections/plugins/tools'))
        expect(writes()[1]!.path).toBe('/connections/plugins/upload?fileName=tools.zip')
        // no source to read again, so no Update
        expect(await screen.findByText('tools.zip')).toBeDefined()
        expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
    })

    test('an upload with the name of an earlier one says it replaces it', async () => {
        plugins = [...plugins, plugin('tools', { sourceKind: 'upload', source: 'tools.zip' })]
        renderAt('/settings/connections/plugins?add=upload')
        pickZip()
        const modal = within(dialog('Upload plugin'))
        fireEvent.click(await modal.findByRole('button', { name: 'Replace' }))
        await waitFor(() =>
            expect(writes()[1]!.path).toBe(
                '/connections/plugins/upload?fileName=tools.zip&replace=1'
            )
        )
    })

    test('a .zip that is too big or cannot be read says why', async () => {
        renderAt('/settings/connections/plugins?add=upload')
        const modal = within(dialog('Upload plugin'))
        pickZip(5 * 1024 * 1024 + 1)
        expect((await modal.findByRole('alert')).textContent).toBe('The .zip is over 5 MB.')
        expect(writes()).toEqual([])
        failNext = { match: '/upload/check', status: 422, message: 'The .zip could not be read.' }
        pickZip()
        await waitFor(() =>
            expect(modal.getByRole('alert').textContent).toBe('The .zip could not be read.')
        )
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

    test('the ⋯ menu turns a plugin off and on, and says when the server refuses', async () => {
        renderAt('/settings/connections/plugins')
        fireEvent.click(within(await rowOf('release')).getByLabelText('release options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Turn off' }))
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'PATCH', path: '/connections/plugins/release', body: { enabled: false } },
            ])
        )
        await waitFor(async () =>
            expect(within(await rowOf('release')).getByText('Off')).toBeDefined()
        )

        failNext = {
            match: '/plugins/lint',
            status: 404,
            message: 'No plugin named lint is installed.',
        }
        fireEvent.click(within(await rowOf('lint')).getByLabelText('lint options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Turn on' }))
        expect((await screen.findByRole('alert')).textContent).toBe(
            'No plugin named lint is installed.'
        )
        expect(within(await rowOf('lint')).getByText('Off')).toBeDefined()
    })

    test('a row opens the one window: what it adds, its key, the docs (C1-A)', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        fireEvent.click(cardOf('GitHub'))
        const box = within(dialog('GitHub'))
        expect(box.getByText('Hosted · api.githubcopilot.com')).toBeDefined()
        expect(box.getByText('triage-issues')).toBeDefined()
        expect(box.getByLabelText('Personal access token').getAttribute('placeholder')).toBe(
            'GITHUB_PERSONAL_ACCESS_TOKEN'
        )
        expect(box.getByRole('link', { name: 'Docs ↗' }).getAttribute('href')).toBe(
            'https://docs.example.com/github'
        )
        // the author, the version and the category are not repeated here
        for (const text of ['Someone', '1.0.0', 'Testing', 'Details', 'Not set']) {
            expect(box.queryByText(text)).toBeNull()
        }
        // looking installs nothing
        expect(writes()).toEqual([])
    })

    test('a key that is set has no field, and Install works at once', async () => {
        secrets = [{ id: 's1', name: 'GITHUB_PERSONAL_ACCESS_TOKEN', repoFullName: null }]
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        fireEvent.click(cardOf('GitHub'))
        await waitFor(() => expect(screen.queryByLabelText('Personal access token')).toBeNull())
        fireEvent.click(within(dialog('GitHub')).getByRole('button', { name: 'Install' }))
        await waitFor(() =>
            expect(writes().map((call) => call.path)).toEqual(['/connections/plugins'])
        )
    })

    test('optional values stay behind a link, and an empty one is not saved', async () => {
        const entry = catalogEntry('github')
        entry.secrets.push(
            { name: 'GH_HOST', label: 'Host, e.g. github.com', setting: true, optional: true },
            { name: 'GH_ORG', label: 'Organization', setting: true, optional: true }
        )
        catalog = [entry]
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        fireEvent.click(cardOf('GitHub'))
        const box = within(dialog('GitHub'))
        expect(box.queryByLabelText('GH_HOST')).toBeNull()
        fireEvent.click(box.getByRole('button', { name: 'Show optional fields' }))
        expect(box.getAllByText('Optional')).toHaveLength(2)
        typeInto(box.getByLabelText('Personal access token'), 'k1')
        typeInto(box.getByLabelText('GH_HOST'), 'git.acme.dev')
        fireEvent.click(box.getByRole('button', { name: 'Install' }))
        await waitFor(() => expect(writes()).toHaveLength(2))
        expect(writes()[0]!.body.secrets).toEqual([
            { name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: 'k1' },
            { name: 'GH_HOST', value: 'git.acme.dev' },
        ])
    })

    test('a marketplace row says nothing about secrets (P4-A)', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        await waitFor(() => expect(calls.some((call) => call.path === '/secrets')).toBe(true))
        expect(within(cardOf('GitHub')).queryByText(/^Needs/)).toBeNull()
        expect(within(cardOf('GitHub')).queryByText('Not set')).toBeNull()
    })

    test('install asks for a missing key, saves it to Secrets, then installs (K1-A)', async () => {
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        await waitFor(() => expect(calls.some((call) => call.path === '/secrets')).toBe(true))
        fireEvent.click(within(cardOf('GitHub')).getByRole('button', { name: 'Install' }))
        const confirm = dialog('GitHub')
        const field = within(confirm).getByLabelText('Personal access token')
        expect(field.getAttribute('type')).toBe('password')
        expect(
            within(confirm).getByRole('link', { name: 'Get a key ↗' }).getAttribute('href')
        ).toBe('https://github.com/settings/tokens')
        const install = within(confirm).getByRole('button', {
            name: 'Install',
        }) as HTMLButtonElement
        expect(install.disabled).toBe(true)

        typeInto(field, 'github_pat_123')
        fireEvent.click(install)
        await waitFor(() =>
            expect(writes()).toEqual([
                {
                    method: 'POST',
                    path: '/secrets/batch',
                    body: {
                        secrets: [
                            { name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: 'github_pat_123' },
                        ],
                    },
                },
                { method: 'POST', path: '/connections/plugins', body: { source: 'github' } },
            ])
        )
        // the key is saved, so the new row does not ask for it
        expect(await within(await rowOf('github')).findByText('Installed')).toBeDefined()
    })

    test('a key the server refuses keeps the dialog open, and nothing is installed', async () => {
        failNext = {
            match: '/secrets/batch',
            status: 400,
            message: 'You can keep up to 100 secrets.',
        }
        renderAt('/settings/connections/plugins')
        await screen.findByText('GitHub')
        await waitFor(() => expect(calls.some((call) => call.path === '/secrets')).toBe(true))
        fireEvent.click(within(cardOf('GitHub')).getByRole('button', { name: 'Install' }))
        const confirm = dialog('GitHub')
        typeInto(within(confirm).getByLabelText('Personal access token'), 'k')
        fireEvent.click(within(confirm).getByRole('button', { name: 'Install' }))
        expect((await within(confirm).findByRole('alert')).textContent).toBe(
            'You can keep up to 100 secrets.'
        )
        expect(writes().some((call) => call.path === '/connections/plugins')).toBe(false)
    })

    test('when everything is installed the marketplace says so (MK7-A)', async () => {
        catalog = [catalogEntry('release', true)]
        renderAt('/settings/connections/plugins')
        expect(await screen.findByText('Nothing left to install')).toBeDefined()
    })

    test('E9: an update from the row menu says what it did on the row, for 2 seconds', async () => {
        updateChanged = false
        renderAt('/settings/connections/plugins')
        fireEvent.click(within(await rowOf('release')).getByLabelText('release options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Update' }))
        expect(await within(await rowOf('release')).findByText('Up to date')).toBeDefined()
        expect(writes()).toEqual([
            { method: 'POST', path: '/connections/plugins/release/update', body: undefined },
        ])
        await waitFor(() => expect(shows('Up to date')).toBe(false), { timeout: 3000 })
        // the row has its menu again
        expect(within(await rowOf('release')).getByLabelText('release options')).toBeDefined()
    })

    test('uninstall asks first and names what goes with it', async () => {
        renderAt('/settings/connections/plugins')
        // every row has a ⋯ menu (CN1)
        fireEvent.click(within(await rowOf('release')).getByLabelText('release options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Uninstall' }))
        expect(screen.getByText('Uninstall release')).toBeDefined()
        expect(screen.getByText('Its 2 skills, 1 MCP are removed too.')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }))
        // the open dialog hides the row at once, so wait for the request first
        await waitFor(() =>
            expect(writes()).toEqual([
                { method: 'DELETE', path: '/connections/plugins/release', body: undefined },
            ])
        )
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Open release' })).toBeNull()
        )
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
        // IN3-A: what it adds first, with the command of each server
        expect(screen.getByRole('heading', { name: 'What it adds' })).toBeDefined()
        expect(screen.getByText('MCP server · node')).toBeDefined()
        // the secret is not on the Secrets page: the server row and the secret say so
        const secretsBox = screen.getByRole('region', { name: 'Secrets' })
        expect(await within(secretsBox).findByText('Not set')).toBeDefined()
        expect(screen.getByText('Needs a secret')).toBeDefined()
        expect(within(secretsBox).getByRole('button', { name: 'Add secret' })).toBeDefined()
    })

    test('a secret on the Secrets page reads Set, or Set for its repository', async () => {
        plugins = [plugin('github', { env: ['GITHUB_PERSONAL_ACCESS_TOKEN', 'OTHER_KEY'] })]
        secrets = [
            { id: '1', name: 'GITHUB_PERSONAL_ACCESS_TOKEN', repoFullName: null },
            { id: '2', name: 'OTHER_KEY', repoFullName: 'acme/api' },
        ]
        renderAt('/settings/connections/plugins/github')
        const secretsBox = await screen.findByRole('region', { name: 'Secrets' })
        expect(await within(secretsBox).findByText('Set')).toBeDefined()
        expect(within(secretsBox).getByText('Set for acme/api')).toBeDefined()
        expect(within(secretsBox).queryByRole('button', { name: 'Add secret' })).toBeNull()
        expect(screen.getByText('Ready')).toBeDefined()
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

    test('E9: the words of an update go after 2 seconds', async () => {
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
        expect(await screen.findByText('Updated')).toBeDefined()
        await waitFor(() => expect(shows('Updated')).toBe(false), { timeout: 3000 })
    })

    test('an update the server refuses says why', async () => {
        failNext = { match: '/update', status: 502, message: 'GitHub could not be reached.' }
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
        expect((await screen.findByRole('alert')).textContent).toBe('GitHub could not be reached.')
    })

    test('E8: an uninstall the server refuses stays in the dialog and says why', async () => {
        failNext = {
            match: '/plugins/release',
            method: 'DELETE',
            status: 502,
            message: 'Try later.',
        }
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByLabelText('Plugin options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Uninstall' }))
        const confirm = dialog('Uninstall release')
        fireEvent.click(within(confirm).getByRole('button', { name: 'Uninstall' }))
        expect((await within(confirm).findByRole('alert')).textContent).toBe('Try later.')
        expect(location()).toBe('/settings/connections/plugins/release')
    })

    test('uninstall from the page goes back to the list', async () => {
        renderAt('/settings/connections/plugins/release')
        fireEvent.click(await screen.findByLabelText('Plugin options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Uninstall' }))
        fireEvent.click(
            within(dialog('Uninstall release')).getByRole('button', { name: 'Uninstall' })
        )
        await waitFor(() => expect(location()).toBe('/settings/connections/plugins'))
    })

    test('a plugin that is not installed says so', async () => {
        renderAt('/settings/connections/plugins/nothing')
        expect(await screen.findByText('Plugin not found')).toBeDefined()
    })
})

// a tool with no key: the user signs in to it in the browser (#671)
describe('Plugins with a sign-in', () => {
    const signedIn = { state: 'signed_in', account: 'asha@example.com' }
    let opened: string[] = []
    let assignSpy: ReturnType<typeof spyOn>

    beforeEach(() => {
        opened = []
        assignSpy = spyOn(window.location, 'assign').mockImplementation(((url: string) => {
            opened.push(url)
        }) as never)
    })
    afterEach(() => assignSpy.mockRestore())

    test('installs, then goes to the sign-in page of the tool', async () => {
        catalog = [catalogEntry('notion')]
        renderAt('/settings/connections/plugins')
        fireEvent.click(await screen.findByRole('button', { name: 'Notion details' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Install and sign in' }))
        await waitFor(() => expect(opened).toEqual(['https://mcp.notion.com/go']))
        expect(writes().map(({ method, path }) => `${method} ${path}`)).toEqual([
            'POST /connections/plugins',
            'POST /connections/sign-ins/notion',
        ])
    })

    test('keeps the plugin when the sign-in page does not open', async () => {
        catalog = [catalogEntry('notion')]
        failNext = { match: '/sign-ins/', status: 502, message: 'Could not open the sign-in page.' }
        renderAt('/settings/connections/plugins')
        fireEvent.click(await screen.findByRole('button', { name: 'Notion details' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Install and sign in' }))
        await screen.findByText(/Could not open the sign-in page/)
        expect(opened).toEqual([])
        await rowOf('notion')
    })

    test('shows who is signed in, and signs out', async () => {
        plugins = [plugin('notion', { signIn: signedIn })]
        renderAt('/settings/connections/plugins/notion')
        await screen.findByText('Signed in as asha@example.com')
        fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
        await screen.findByText('Not signed in')
        expect(shows('Needs a sign-in')).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
        await waitFor(() => expect(opened).toEqual(['https://mcp.notion.com/go']))
    })

    test('says in the list that a sign-in is missing or ended, and nothing for a plugin with none', async () => {
        plugins = [
            plugin('notion', { signIn: { state: 'ended', account: 'asha@example.com' } }),
            // an older server sends no signIn
            plugin('release', { signIn: undefined }),
        ]
        renderAt('/settings/connections/plugins')
        expect(within(await rowOf('notion')).queryByText('Needs a sign-in')).not.toBeNull()
        expect(within(await rowOf('release')).queryByText('Needs a sign-in')).toBeNull()
    })

    test('says when a sign-in did not work, and takes it out of the address', async () => {
        plugins = [plugin('notion', { signIn: { state: 'signed_out', account: null } })]
        renderAt('/settings/connections/plugins/notion?signin=error')
        await screen.findByText('Could not sign in. Try again.')
        await waitFor(() => expect(location()).toBe('/settings/connections/plugins/notion'))
    })
})
