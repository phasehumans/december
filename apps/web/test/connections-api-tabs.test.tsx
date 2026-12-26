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

// the Skills and MCPs tabs on the real api (#632 section 2). only fetch is replaced: the
// tests read what the page shows and which request it sends.

type Skill = {
    name: string
    description: string
    body: string
    runs: 'agent' | 'user'
    enabled: boolean
    updatedAt: string
}

type Mcp = {
    name: string
    url: string
    transport: 'http' | 'sse'
    auth: 'none' | 'header'
    headerKeys: string[]
    enabled: boolean
    disabledTools: string[]
    status: 'unknown' | 'connected' | 'error'
    lastError: string | null
    tools: string[]
    checkedAt: string | null
}

type Call = { method: string; path: string; body: any }

const originalFetch = globalThis.fetch

let calls: Call[] = []
let skills: Skill[] = []
let mcps: Mcp[] = []
/** installed plugins: their mcp servers show on the MCPs tab */
let plugins: Record<string, unknown>[] = []
/** the next write to a path that has this text fails with this reply */
let failNext: { match: string; status: number; payload: Record<string, unknown> } | null = null
/** while set, the server holds its answer to every write until this resolves */
let hold: Promise<void> | null = null
/** while set, the server holds its answer to every list read until this resolves */
let holdReads: Promise<void> | null = null
/** while true, every list read fails */
let failReads = false

const reply = (status: number, payload: Record<string, unknown>) =>
    new Response(JSON.stringify({ success: status < 400, ...payload }), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

/** a small stand-in for /api/v1/connections: it keeps the rows the way the server does */
const fakeServer = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.slice(url.indexOf('/api/v1') + '/api/v1'.length)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (method !== 'GET' && hold) await hold

    if (method !== 'GET' && failNext && path.includes(failNext.match)) {
        const { status, payload } = failNext
        failNext = null
        return reply(status, payload)
    }

    if (method === 'GET' && failReads) return reply(400, { message: 'down' })

    // the Secrets page list: the plugin servers check the names they need against it
    if (path === '/secrets' && method === 'GET') return reply(200, { data: { secrets: [] } })

    const [, , kind, rawName] = path.split('/')
    const name = rawName ? decodeURIComponent(rawName) : ''

    if (method === 'GET' && holdReads) {
        // the answer is what the server had when the read came in
        const then = { skills, mcps }
        await holdReads
        return reply(200, {
            data: kind === 'skills' ? { skills: then.skills } : { mcps: then.mcps },
        })
    }

    if (kind === 'skills') {
        if (method === 'GET') return reply(200, { data: { skills } })
        if (method === 'PUT') {
            const skill: Skill = { ...body, updatedAt: '2026-11-25T10:00:00.000Z' }
            skills = [...skills.filter((s) => s.name !== name), skill]
            return reply(200, { data: { skill } })
        }
        if (method === 'PATCH') {
            skills = skills.map((s) => (s.name === name ? { ...s, ...body } : s))
            return reply(200, { data: { skill: skills.find((s) => s.name === name) } })
        }
        if (method === 'DELETE') {
            skills = skills.filter((s) => s.name !== name)
            return reply(200, { data: { deleted: true } })
        }
    }
    if (kind === 'plugins' && method === 'GET') return reply(200, { data: { plugins } })
    if (kind === 'mcps') {
        if (method === 'GET') return reply(200, { data: { mcps } })
        if (method === 'PUT') {
            const { headers, ...rest } = body
            const mcp: Mcp = {
                ...rest,
                headerKeys: headers.map((h: { key: string }) => h.key),
                status: 'unknown',
                lastError: null,
                tools: [],
                checkedAt: null,
            }
            mcps = [...mcps.filter((m) => m.name !== name), mcp]
            return reply(200, { data: { mcp } })
        }
        if (method === 'PATCH') {
            mcps = mcps.map((m) => (m.name === name ? { ...m, ...body } : m))
            return reply(200, { data: { mcp: mcps.find((m) => m.name === name) } })
        }
        if (method === 'DELETE') {
            mcps = mcps.filter((m) => m.name !== name)
            return reply(200, { data: { deleted: true } })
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

const renderAt = (path: string) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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

/** true when the page shows this text. a boolean keeps a failed check short in the log */
const shows = (text: string) => screen.queryByText(text) !== null

/** the list row that shows this name */
const rowOf = async (name: string) =>
    (await screen.findByText(name)).closest('[role="button"]') as HTMLElement

// focus, change, keyup: typing that works whatever order the test files load react-dom in
const typeInto = (el: HTMLElement, value: string) => {
    fireEvent.focusIn(el)
    fireEvent.change(el, { target: { value } })
    fireEvent.keyUp(el)
    fireEvent.focusOut(el)
}

const writeTests: Skill = {
    name: 'api-write-tests',
    description: 'Write tests for a change',
    body: '# Steps\n1. Read the diff',
    runs: 'agent',
    enabled: true,
    updatedAt: '2026-11-24T10:00:00.000Z',
}

const reviewPr: Skill = {
    name: 'api-review-pr',
    description: 'Review a pull request',
    body: 'Read the diff first.',
    runs: 'user',
    enabled: false,
    updatedAt: '2026-11-24T11:00:00.000Z',
}

const linear: Mcp = {
    name: 'api-linear',
    url: 'https://mcp.linear.app/mcp',
    transport: 'http',
    auth: 'header',
    headerKeys: ['Authorization'],
    enabled: true,
    disabledTools: ['delete_issue'],
    status: 'connected',
    lastError: null,
    tools: ['list_issues', 'create_issue', 'delete_issue'],
    checkedAt: '2026-11-25T09:00:00.000Z',
}

const broken: Mcp = {
    name: 'api-broken',
    url: 'https://mcp.broken.dev/sse',
    transport: 'sse',
    auth: 'none',
    headerKeys: [],
    enabled: true,
    disabledTools: [],
    status: 'error',
    lastError: 'The server did not answer in 20 seconds',
    tools: [],
    checkedAt: '2026-11-25T09:05:00.000Z',
}

/** saved, and no session has used it yet */
const fresh: Mcp = {
    name: 'api-fresh',
    url: 'https://mcp.fresh.dev/mcp',
    transport: 'http',
    auth: 'none',
    headerKeys: [],
    enabled: true,
    disabledTools: [],
    status: 'unknown',
    lastError: null,
    tools: [],
    checkedAt: null,
}

const paused: Mcp = { ...linear, name: 'api-paused', enabled: false }

beforeEach(() => {
    cleanup()
    setConnectionsDemo(false)
    calls = []
    skills = [writeTests, reviewPr]
    mcps = [linear, broken, fresh, paused]
    plugins = []
    failNext = null
    hold = null
    holdReads = null
    failReads = false
    globalThis.fetch = fakeServer
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    globalThis.fetch = originalFetch
})

describe('skills tab on the api', () => {
    test('lists the skills of the account, not the sample skills', async () => {
        renderAt('/settings/connections/skills')

        expect(await screen.findByText('api-write-tests')).toBeDefined()
        expect(screen.getByText('api-review-pr')).toBeDefined()
        expect(shows('Skills are coming soon')).toBe(false)
        // write-tests and release-notes are sample skills
        expect(shows('release-notes')).toBe(false)
        expect(calls[0]).toEqual({ method: 'GET', path: '/connections/skills', body: undefined })

        const on = screen.getByRole('switch', { name: 'Turn api-write-tests on or off' })
        const off = screen.getByRole('switch', { name: 'Turn api-review-pr on or off' })
        expect(on.getAttribute('aria-checked')).toBe('true')
        expect(off.getAttribute('aria-checked')).toBe('false')
    })

    test('a row shows the description, and who runs it is in the row menu (G4)', async () => {
        renderAt('/settings/connections/skills')
        const row = await rowOf('api-write-tests')
        expect(within(row).getByText(writeTests.description)).toBeDefined()
        expect(within(row).queryByText(/Only you|You and the agent/)).toBeNull()

        fireEvent.click(within(row).getByRole('button', { name: 'api-write-tests options' }))
        // E10: the same words as the editor
        const current = writeTests.runs === 'agent' ? 'You and the agent' : 'Only you'
        const other = writeTests.runs === 'agent' ? 'Only you' : 'You and the agent'
        expect(
            screen.getByRole('menuitemcheckbox', { name: current }).getAttribute('aria-checked')
        ).toBe('true')
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: other }))
        await waitFor(() =>
            expect(calls.filter((call) => call.method === 'PUT')).toEqual([
                {
                    method: 'PUT',
                    path: '/connections/skills/api-write-tests',
                    body: {
                        name: 'api-write-tests',
                        description: writeTests.description,
                        body: writeTests.body,
                        runs: writeTests.runs === 'agent' ? 'user' : 'agent',
                        enabled: writeTests.enabled,
                    },
                },
            ])
        )
    })

    test('the switch sends the PATCH and moves before the server answers', async () => {
        let answer = () => {}
        hold = new Promise<void>((resolve) => {
            answer = resolve
        })
        renderAt('/settings/connections/skills')
        const name = 'Turn api-write-tests on or off'
        const checked = () => screen.getByRole('switch', { name }).getAttribute('aria-checked')
        fireEvent.click(await screen.findByRole('switch', { name }))

        await waitFor(() => expect(checked()).toBe('false'))
        expect(writes()).toEqual([
            {
                method: 'PATCH',
                path: '/connections/skills/api-write-tests',
                body: { enabled: false },
            },
        ])
        // the server has not answered yet
        expect(skills.find((s) => s.name === 'api-write-tests')?.enabled).toBe(true)

        answer()
        await waitFor(() =>
            expect(skills.find((s) => s.name === 'api-write-tests')?.enabled).toBe(false)
        )
        expect(checked()).toBe('false')
    })

    test('a switch the server refuses moves back and says why', async () => {
        failNext = { match: '/skills/', status: 404, payload: { message: 'Skill not found' } }
        renderAt('/settings/connections/skills')
        const name = 'Turn api-write-tests on or off'
        fireEvent.click(await screen.findByRole('switch', { name }))

        expect((await screen.findByRole('alert')).textContent).toBe('Skill not found')
        expect(screen.getByRole('switch', { name }).getAttribute('aria-checked')).toBe('true')
    })
})

describe('skill delete on the api', () => {
    test('delete asks first, sends the DELETE and removes the row', async () => {
        renderAt('/settings/connections/skills')
        // every row has a ⋯ menu with Delete (CN1)
        fireEvent.click(
            within(await rowOf('api-review-pr')).getByLabelText('api-review-pr options')
        )
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete skill' }))
        expect(screen.getByText('Delete api-review-pr')).toBeDefined()
        expect(writes()).toEqual([])

        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(shows('api-review-pr')).toBe(false))
        expect(writes()).toEqual([
            { method: 'DELETE', path: '/connections/skills/api-review-pr', body: undefined },
        ])
        expect(screen.getByText('api-write-tests')).toBeDefined()
    })

    test('a delete the server refuses keeps the row and says why', async () => {
        failNext = { match: '/skills/', status: 404, payload: { message: 'Skill not found' } }
        renderAt('/settings/connections/skills')
        // every row has a ⋯ menu with Delete (CN1)
        fireEvent.click(
            within(await rowOf('api-review-pr')).getByLabelText('api-review-pr options')
        )
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete skill' }))
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

        expect((await screen.findByRole('alert')).textContent).toBe('Skill not found')
        expect(screen.getByText('api-review-pr')).toBeDefined()
        // E8: the dialog stays open with the reason inside, and Delete can be pressed again
        const form = screen.getByText('Delete api-review-pr').closest('div')?.parentElement
        expect(form?.querySelector('[role="alert"]')?.textContent).toBe('Skill not found')
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(shows('Delete api-review-pr')).toBe(false))
        expect(shows('api-review-pr')).toBe(false)
    })

    test('E8: the dialog waits for the server with a spinner, then closes', async () => {
        let answer = () => {}
        hold = new Promise<void>((resolve) => {
            answer = resolve
        })
        renderAt('/settings/connections/skills')
        fireEvent.click(
            within(await rowOf('api-review-pr')).getByLabelText('api-review-pr options')
        )
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete skill' }))
        const confirm = screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement
        fireEvent.click(confirm)
        await waitFor(() => expect(writes().length).toBe(1))

        // the server has not answered: the dialog is open, its button holds the spinner
        expect(shows('Delete api-review-pr')).toBe(true)
        expect(confirm.disabled).toBe(true)
        expect(confirm.textContent).toBe('')
        expect(confirm.querySelector('.animate-spin')).not.toBeNull()
        // Cancel does not close a dialog that waits, and a second press sends nothing
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(shows('Delete api-review-pr')).toBe(true)
        expect(writes().length).toBe(1)

        answer()
        await waitFor(() => expect(shows('Delete api-review-pr')).toBe(false))
        expect(shows('api-review-pr')).toBe(false)
    })
})

describe('skill editor on the api', () => {
    test('a new skill sends the PUT and opens the saved skill', async () => {
        renderAt('/settings/connections/skills/new')
        const save = (await screen.findByRole('button', {
            name: 'Save skill',
        })) as HTMLButtonElement

        // E2: Save is off only while nothing changed
        expect(save.disabled).toBe(true)
        typeInto(screen.getByLabelText('Name'), 'lint-fix')
        typeInto(screen.getByLabelText('Description'), 'Fix lint errors')
        // the server refuses a skill with no instructions: a press sends nothing and the
        // empty field says what it needs
        expect(save.disabled).toBe(false)
        expect(shows('Write the steps')).toBe(false)
        fireEvent.click(save)
        expect(shows('Write the steps')).toBe(true)
        expect(writes()).toEqual([])
        typeInto(screen.getByLabelText('Instructions'), 'Run the linter.')
        expect(shows('Write the steps')).toBe(false)
        fireEvent.click(save)

        await waitFor(() => expect(location()).toBe('/settings/connections/skills/lint-fix'))
        expect(writes()).toEqual([
            {
                method: 'PUT',
                path: '/connections/skills/lint-fix',
                body: {
                    name: 'lint-fix',
                    description: 'Fix lint errors',
                    body: 'Run the linter.',
                    runs: 'agent',
                    enabled: true,
                },
            },
        ])
        expect(screen.getByText('Saved')).toBeDefined()
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('lint-fix')
        // a saved skill with no change shows no Cancel and Save (CN11)
        expect(screen.queryByRole('button', { name: 'Save skill' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    })
})

describe('skill editor: a saved skill', () => {
    test('shows the saved skill, and a rename sends the PUT to the saved name', async () => {
        renderAt('/settings/connections/skills/api-review-pr')
        const name = (await screen.findByLabelText('Name')) as HTMLInputElement
        expect(name.value).toBe('api-review-pr')
        expect((screen.getByLabelText('Description') as HTMLInputElement).value).toBe(
            'Review a pull request'
        )
        expect((screen.getByLabelText('Instructions') as HTMLTextAreaElement).value).toBe(
            'Read the diff first.'
        )
        expect(screen.getByRole('radio', { name: 'Only you' }).getAttribute('aria-checked')).toBe(
            'true'
        )

        typeInto(name, 'api-review')
        fireEvent.click(screen.getByRole('radio', { name: 'You and the agent' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save skill' }))

        await waitFor(() => expect(location()).toBe('/settings/connections/skills/api-review'))
        expect(writes()).toEqual([
            {
                method: 'PUT',
                path: '/connections/skills/api-review-pr',
                body: {
                    name: 'api-review',
                    description: 'Review a pull request',
                    body: 'Read the diff first.',
                    runs: 'agent',
                    // the skill was off, and a save keeps it off
                    enabled: false,
                },
            },
        ])
        expect(screen.getByText('Saved')).toBeDefined()
        expect(screen.getByRole('heading', { name: 'api-review' })).toBeDefined()
    })

    test('the switch sends the PATCH, and a save after it keeps the new state', async () => {
        renderAt('/settings/connections/skills/api-review-pr')
        const toggle = await screen.findByRole('switch', { name: 'Turn this skill on or off' })
        expect(toggle.getAttribute('aria-checked')).toBe('false')
        fireEvent.click(toggle)
        await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
        await waitFor(() => expect(writes().length).toBe(1))
        expect(writes()[0]).toEqual({
            method: 'PATCH',
            path: '/connections/skills/api-review-pr',
            body: { enabled: true },
        })
        // the switch is saved by itself: the editor has nothing to save, so no Save (CN11)
        expect(screen.queryByRole('button', { name: 'Save skill' })).toBeNull()

        typeInto(screen.getByLabelText('Description'), 'Review a pull request in full')
        const save = screen.getByRole('button', { name: 'Save skill' }) as HTMLButtonElement
        expect(save.disabled).toBe(false)
        fireEvent.click(save)
        await waitFor(() => expect(writes().length).toBe(2))
        expect(writes()[1].body.enabled).toBe(true)
        expect(writes()[1].body.description).toBe('Review a pull request in full')
    })

    test('a skill that is not on the account says so', async () => {
        renderAt('/settings/connections/skills/write-tests')
        expect(await screen.findByText('Skill not found')).toBeDefined()
    })
})

describe('skill editor: Save (E2)', () => {
    test('Save holds a spinner while the server saves', async () => {
        let answer = () => {}
        hold = new Promise<void>((resolve) => {
            answer = resolve
        })
        renderAt('/settings/connections/skills/new')
        typeInto(await screen.findByLabelText('Name'), 'lint-fix')
        typeInto(screen.getByLabelText('Description'), 'Fix lint errors')
        typeInto(screen.getByLabelText('Instructions'), 'Run the linter.')
        const save = screen.getByRole('button', { name: 'Save skill' }) as HTMLButtonElement
        expect(save.getAttribute('aria-busy')).toBeNull()
        fireEvent.click(save)

        await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('true'))
        expect(save.disabled).toBe(true)
        expect(save.querySelector('.animate-spin')).not.toBeNull()

        answer()
        await waitFor(() => expect(location()).toBe('/settings/connections/skills/lint-fix'))
    })

    test('a press with empty fields marks each one in red and sends nothing', async () => {
        renderAt('/settings/connections/skills/new')
        typeInto(await screen.findByLabelText('Description'), 'Fix lint errors')
        expect(shows('Add a name')).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'Save skill' }))
        expect(shows('Add a name')).toBe(true)
        expect(shows('Write the steps')).toBe(true)
        expect(shows('Add a description')).toBe(false)
        expect(writes()).toEqual([])
    })
})

describe('skill editor: the server refuses', () => {
    const fillNew = async () => {
        renderAt('/settings/connections/skills/new')
        typeInto(await screen.findByLabelText('Name'), 'lint-fix')
        typeInto(screen.getByLabelText('Description'), 'Fix lint errors')
        typeInto(screen.getByLabelText('Instructions'), 'Run the linter.')
        fireEvent.click(screen.getByRole('button', { name: 'Save skill' }))
    }

    test('the limit of 100 skills shows in the form', async () => {
        failNext = {
            match: '/skills/',
            status: 409,
            payload: { message: 'You can save up to 100 skills.' },
        }
        await fillNew()
        expect((await screen.findByRole('alert')).textContent).toBe(
            'You can save up to 100 skills.'
        )
        expect(location()).toBe('/settings/connections/skills/new')
        expect(shows('Saved')).toBe(false)
        // the form keeps what the user typed, and can send it again
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('lint-fix')
        expect(
            (screen.getByRole('button', { name: 'Save skill' }) as HTMLButtonElement).disabled
        ).toBe(false)
    })

    test('a field the server refuses shows its reason', async () => {
        failNext = {
            match: '/skills/',
            status: 400,
            payload: {
                message: 'validation failed',
                errors: { name: ['use lowercase letters, numbers and dashes'] },
            },
        }
        await fillNew()
        expect((await screen.findByRole('alert')).textContent).toBe(
            'Use lowercase letters, numbers and dashes'
        )
    })

    test('a name another skill took shows the reason of the server', async () => {
        failNext = {
            match: '/skills/',
            status: 409,
            payload: { message: 'A skill named lint-fix already exists.' },
        }
        await fillNew()
        expect((await screen.findByRole('alert')).textContent).toBe(
            'A skill named lint-fix already exists.'
        )
    })
})

describe('mcps tab on the api', () => {
    test('lists the mcp servers of the account with the status of each', async () => {
        renderAt('/settings/connections/mcps')

        // G1-A: flat rows, the status is the line under the name, red only for a server that
        // did not connect
        const lineOf = async (name: string, text: string) => {
            const row = await rowOf(name)
            const line = Array.from(row.querySelectorAll('span')).find(
                (span) => span.textContent === text
            )
            if (!line) throw new Error(`no line "${text}" in ${name}`)
            return line as HTMLElement
        }
        expect((await lineOf('api-linear', 'Connected · 3 tools')).className).toContain(
            'text-[#9A9998]'
        )
        const failed = await lineOf('api-broken', 'Not connected')
        expect(failed.closest('.text-\\[\\#F87171\\]')).not.toBeNull()
        expect(
            within(await rowOf('api-broken')).getByTitle('The server did not answer in 20 seconds')
                .textContent
        ).toBe('Not connected')
        // E10: "Try again" is the small outline button, on the row of a server that did not connect
        const again = within(await rowOf('api-broken')).getByRole('button', { name: 'Try again' })
        expect(again.className).toContain('border-[#383736]')
        expect(
            within(await rowOf('api-broken')).queryByRole('button', { name: 'Retry' })
        ).toBeNull()
        expect(
            within(await rowOf('api-linear')).queryByRole('button', { name: 'Try again' })
        ).toBeNull()
        expect(await lineOf('api-fresh', 'Not used yet')).toBeDefined()
        // a server that is off says Off, with no status of a session
        expect(await lineOf('api-paused', 'Off')).toBeDefined()
        expect(within(await rowOf('api-paused')).queryByText(/Connected/)).toBeNull()
        // no switch and no pill on a row (G1-A, G2-A)
        expect(screen.queryAllByRole('switch')).toEqual([])
        // the tool names stay on the server's page
        expect(within(await rowOf('api-linear')).queryByText('list_issues')).toBeNull()
        expect(screen.getByRole('heading', { name: 'Your MCPs' })).toBeDefined()
        expect(calls[0]).toEqual({ method: 'GET', path: '/connections/mcps', body: undefined })

        // sentry and neon are sample servers
        expect(shows('sentry')).toBe(false)
        expect(shows('neon')).toBe(false)
        expect(shows('MCPs are coming soon')).toBe(false)
        // the api has no sign-in with oauth
        expect(screen.queryByRole('button', { name: 'Sign in' }) === null).toBe(true)
    })
})

describe('mcps tab: logos, plugin servers and the add button', () => {
    test('a server on a known host gets its logo, any other keeps its letter (I-A)', async () => {
        renderAt('/settings/connections/mcps')
        const logo = async (name: string) =>
            (await rowOf(name)).querySelector('[data-logo]')?.getAttribute('data-logo')
        expect(await logo('api-linear')).toBe('linear')
        expect(await logo('api-broken')).toBe('letter')
    })

    test('the servers of installed plugins say which plugin they come from', async () => {
        // MC1-A: in their own section under the servers you added
        plugins = [
            {
                name: 'playwright',
                title: 'Playwright',
                description: 'browser',
                sourceKind: 'marketplace',
                source: 'playwright@december-official',
                enabled: true,
                skills: [],
                mcpServers: [{ name: 'playwright', transport: 'stdio', target: 'npx x' }],
                version: '1.0.0',
                author: null,
                commitSha: null,
                env: [],
                updateAvailable: false,
                fileCount: 2,
                sizeBytes: 100,
                installedAt: '2026-11-28T10:00:00.000Z',
                updatedAt: '2026-11-28T10:00:00.000Z',
            },
        ]
        renderAt('/settings/connections/mcps')
        const row = await rowOf('playwright')
        // MC2-A: a plugin server with every secret it needs is ready
        expect(await within(row).findByText('Ready · from Playwright')).toBeDefined()
        const section = screen.getByRole('region', { name: 'From plugins' })
        expect(within(section).getByText('playwright')).toBeDefined()
        expect(
            within(screen.getByRole('region', { name: 'Your MCPs' })).queryByText('playwright')
        ).toBeNull()
        expect(row.querySelector('[data-logo]')?.getAttribute('data-logo')).toBe('playwright')
        fireEvent.click(row)
        expect(screen.getByTestId('location').textContent).toBe(
            '/settings/connections/plugins/playwright'
        )
    })

    test('a plugin server that misses a secret says so', async () => {
        plugins = [
            {
                name: 'github',
                title: 'GitHub',
                description: 'gh',
                sourceKind: 'marketplace',
                source: 'github@december-official',
                enabled: true,
                skills: [],
                mcpServers: [{ name: 'github', transport: 'stdio', target: 'npx x' }],
                version: '1.0.0',
                author: null,
                commitSha: null,
                env: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
                updateAvailable: false,
                fileCount: 2,
                sizeBytes: 100,
                installedAt: '2026-11-28T10:00:00.000Z',
                updatedAt: '2026-11-28T10:00:00.000Z',
            },
        ]
        renderAt('/settings/connections/mcps')
        const row = await rowOf('github')
        expect(await within(row).findByText('Needs a secret · from GitHub')).toBeDefined()
    })

    test('Add MCP is a menu: from the marketplace, or a custom server (MC3-A)', async () => {
        renderAt('/settings/connections/mcps')
        fireEvent.click(await screen.findByRole('button', { name: 'Add MCP' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Custom MCP' }))
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/mcps?add=1')
        cleanup()
        renderAt('/settings/connections/mcps')
        fireEvent.click(await screen.findByRole('button', { name: 'Add MCP' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'From marketplace' }))
        expect(screen.getByTestId('location').textContent).toBe('/settings/connections/plugins')
    })

    test('the add buttons are on the page on every width (U2-A)', async () => {
        renderAt('/settings/connections/mcps')
        const add = await screen.findByRole('button', { name: 'Add MCP' })
        expect(add.className.split(' ')).not.toContain('hidden')
        cleanup()
        renderAt('/settings/connections/skills')
        const newSkill = await screen.findByRole('button', { name: 'Add skill' })
        expect(newSkill.className.split(' ')).not.toContain('hidden')
    })
})

describe('mcp switch and page on the api', () => {
    test('the ⋯ menu of a row turns a server off', async () => {
        renderAt('/settings/connections/mcps')
        fireEvent.click(within(await rowOf('api-linear')).getByLabelText('api-linear options'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Turn off' }))
        await waitFor(() => expect(mcps.find((m) => m.name === 'api-linear')?.enabled).toBe(false))
        expect(writes()).toEqual([
            { method: 'PATCH', path: '/connections/mcps/api-linear', body: { enabled: false } },
        ])
    })

    test('the page shows the facts, and each tool has a switch that sends disabledTools', async () => {
        renderAt('/settings/connections/mcps/api-linear')
        expect(await screen.findByRole('heading', { name: 'api-linear' })).toBeDefined()
        expect(screen.getByText('Connected')).toBeDefined()
        expect(screen.getByText('https://mcp.linear.app/mcp')).toBeDefined()
        expect(screen.getByText('HTTP')).toBeDefined()
        // the name of the header, never its value
        expect(screen.getByText('Header: Authorization')).toBeDefined()
        // the api has no test route and no sign-in
        expect(screen.queryByRole('button', { name: 'Test' }) === null).toBe(true)
        expect(screen.queryByRole('button', { name: 'Sign in' }) === null).toBe(true)

        const tool = (name: string) => screen.getByRole('switch', { name: `Allow ${name}` })
        expect(tool('list_issues').getAttribute('aria-checked')).toBe('true')
        expect(tool('create_issue').getAttribute('aria-checked')).toBe('true')
        expect(tool('delete_issue').getAttribute('aria-checked')).toBe('false')

        fireEvent.click(tool('create_issue'))
        await waitFor(() => expect(tool('create_issue').getAttribute('aria-checked')).toBe('false'))
        await waitFor(() => expect(writes().length).toBe(1))
        expect(writes()[0]).toEqual({
            method: 'PATCH',
            path: '/connections/mcps/api-linear',
            body: { disabledTools: ['delete_issue', 'create_issue'] },
        })

        fireEvent.click(tool('delete_issue'))
        await waitFor(() => expect(writes().length).toBe(2))
        expect(writes()[1]).toEqual({
            method: 'PATCH',
            path: '/connections/mcps/api-linear',
            body: { disabledTools: ['create_issue'] },
        })
        await waitFor(() => expect(tool('delete_issue').getAttribute('aria-checked')).toBe('true'))
    })

    test('a server that failed shows the error of the last session', async () => {
        renderAt('/settings/connections/mcps/api-broken')
        expect(await screen.findByText('Error')).toBeDefined()
        // CN9: the error is the first row of the facts box
        const error = screen.getByText('The server did not answer in 20 seconds')
        expect(error.className).toContain('text-[#F87171]')
        expect(screen.getByText('Last session')).toBeDefined()
        expect(screen.getByText('No tools yet')).toBeDefined()
        expect(screen.getByText('SSE')).toBeDefined()
        expect(screen.getByText('None')).toBeDefined()
    })

    test('a server that no session used says so, with no tools', async () => {
        renderAt('/settings/connections/mcps/api-fresh')
        expect(await screen.findByText('Not used yet')).toBeDefined()
        expect(screen.getByText('No session has used this MCP yet')).toBeDefined()
        expect(screen.queryAllByRole('switch', { name: /^Allow / }).length).toBe(0)
        expect(shows('Run Test to see tools')).toBe(false)
    })

    test('remove asks first, sends the DELETE and goes back to the list', async () => {
        renderAt('/settings/connections/mcps/api-fresh')
        fireEvent.click(await screen.findByRole('button', { name: 'MCP options' }))
        fireEvent.click(screen.getByText('Delete MCP'))
        expect(screen.getByText('Delete api-fresh')).toBeDefined()
        expect(writes()).toEqual([])

        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(location()).toBe('/settings/connections/mcps'))
        expect(writes()).toEqual([
            { method: 'DELETE', path: '/connections/mcps/api-fresh', body: undefined },
        ])
        expect(shows('api-fresh')).toBe(false)
        expect(shows('api-linear')).toBe(true)
    })

    test('a remove the server refuses stays on the page and says why', async () => {
        failNext = { match: '/mcps/', status: 404, payload: { message: 'MCP server not found' } }
        renderAt('/settings/connections/mcps/api-fresh')
        fireEvent.click(await screen.findByRole('button', { name: 'MCP options' }))
        fireEvent.click(screen.getByText('Delete MCP'))
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

        expect((await screen.findByRole('alert')).textContent).toBe('MCP server not found')
        expect(location()).toBe('/settings/connections/mcps/api-fresh')
        // E8: the dialog stays open with the reason inside
        expect(shows('Delete api-fresh')).toBe(true)
    })
})

describe('mcp form on the api', () => {
    const submit = (label: string) =>
        fireEvent.click(screen.getByText(label, { selector: 'button[type="submit"]' }))

    test('the form has http or sse, and none or header: no oauth, no test', async () => {
        renderAt('/settings/connections/mcps?add=1')
        expect(await screen.findByText('Add MCP', { selector: 'h2' })).toBeDefined()
        const options = (group: string) =>
            within(screen.getByRole('radiogroup', { name: group }))
                .getAllByRole('radio')
                .map((radio) => radio.textContent)
        expect(options('Transport')).toEqual(['HTTP', 'SSE'])
        expect(options('Auth')).toEqual(['None', 'Header'])
        expect(screen.queryByRole('button', { name: 'Test' }) === null).toBe(true)
    })

    test('a server with a header sends the PUT, and the page never shows the value', async () => {
        renderAt('/settings/connections/mcps?add=1')
        typeInto(await screen.findByLabelText('Name'), 'api-new')
        typeInto(screen.getByLabelText('Server URL'), 'https://mcp.new.dev/mcp')
        fireEvent.click(screen.getByRole('radio', { name: 'SSE' }))
        fireEvent.click(screen.getByRole('radio', { name: 'Header' }))
        typeInto(screen.getByLabelText('Header name'), 'X-Api-Key')
        typeInto(screen.getByLabelText('Header value'), 'secret-123')
        submit('Add MCP')

        await waitFor(() => expect(location()).toBe('/settings/connections/mcps/api-new'))
        expect(writes()).toEqual([
            {
                method: 'PUT',
                path: '/connections/mcps/api-new',
                body: {
                    name: 'api-new',
                    url: 'https://mcp.new.dev/mcp',
                    transport: 'sse',
                    auth: 'header',
                    headers: [{ key: 'X-Api-Key', value: 'secret-123' }],
                    enabled: true,
                    disabledTools: [],
                },
            },
        ])

        // the new page: the header name, the "not used yet" state, and no value anywhere
        expect(await screen.findByText('Header: X-Api-Key')).toBeDefined()
        expect(screen.getByText('Not used yet')).toBeDefined()
        expect(document.body.innerHTML.includes('secret-123')).toBe(false)

        // edit: the saved header shows its name with an empty value
        fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
        expect((screen.getByLabelText('Header name') as HTMLInputElement).value).toBe('X-Api-Key')
        const value = screen.getByLabelText('Header value') as HTMLInputElement
        expect(value.value).toBe('')
        expect(value.type).toBe('password')
        expect(document.body.innerHTML.includes('secret-123')).toBe(false)

        // a save with the value left empty keeps the saved value on the server
        typeInto(screen.getByLabelText('Server URL'), 'https://mcp.new.dev/v2')
        submit('Save')
        await waitFor(() => expect(writes().length).toBe(2))
        expect(writes()[1]).toEqual({
            method: 'PUT',
            path: '/connections/mcps/api-new',
            body: {
                name: 'api-new',
                url: 'https://mcp.new.dev/v2',
                transport: 'sse',
                auth: 'header',
                headers: [{ key: 'X-Api-Key', value: '' }],
                enabled: true,
                disabledTools: [],
            },
        })
        expect(await screen.findByText('https://mcp.new.dev/v2')).toBeDefined()
    })

    test('a new header needs a value before anything is sent', async () => {
        renderAt('/settings/connections/mcps?add=1')
        typeInto(await screen.findByLabelText('Name'), 'api-new')
        typeInto(screen.getByLabelText('Server URL'), 'https://mcp.new.dev/mcp')
        fireEvent.click(screen.getByRole('radio', { name: 'Header' }))
        submit('Add MCP')

        expect((await screen.findByRole('alert')).textContent).toBe('Add the header name and value')
        expect(writes()).toEqual([])
    })

    test('an edit keeps the tools that are off, and a rename goes to the saved name', async () => {
        renderAt('/settings/connections/mcps/api-linear')
        fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
        typeInto(screen.getByLabelText('Name'), 'api-linear-2')
        submit('Save')

        await waitFor(() => expect(location()).toBe('/settings/connections/mcps/api-linear-2'))
        expect(writes()).toEqual([
            {
                method: 'PUT',
                path: '/connections/mcps/api-linear',
                body: {
                    name: 'api-linear-2',
                    url: 'https://mcp.linear.app/mcp',
                    transport: 'http',
                    auth: 'header',
                    headers: [{ key: 'Authorization', value: '' }],
                    enabled: true,
                    disabledTools: ['delete_issue'],
                },
            },
        ])
    })
})

describe('mcp form: the server refuses', () => {
    const fillAndSend = async (url = 'https://mcp.new.dev/mcp') => {
        renderAt('/settings/connections/mcps?add=1')
        typeInto(await screen.findByLabelText('Name'), 'api-new')
        typeInto(screen.getByLabelText('Server URL'), url)
        fireEvent.click(screen.getByText('Add MCP', { selector: 'button[type="submit"]' }))
    }

    test('a url the server does not allow shows the reason in the form', async () => {
        failNext = {
            match: '/mcps/',
            status: 400,
            payload: {
                message: 'This mcp server cannot be used: the server must be on a public address.',
            },
        }
        await fillAndSend('https://10.0.0.5/mcp')
        expect((await screen.findByRole('alert')).textContent).toBe(
            'This mcp server cannot be used: the server must be on a public address.'
        )
        // the form stays open with what the user typed
        expect(location()).toBe('/settings/connections/mcps?add=1')
        expect((screen.getByLabelText('Server URL') as HTMLInputElement).value).toBe(
            'https://10.0.0.5/mcp'
        )
        expect(shows('api-new')).toBe(false)
    })

    test('the limit of 20 mcp servers shows in the form', async () => {
        failNext = {
            match: '/mcps/',
            status: 409,
            payload: { message: 'You can save up to 20 mcp servers.' },
        }
        await fillAndSend()
        expect((await screen.findByRole('alert')).textContent).toBe(
            'You can save up to 20 mcp servers.'
        )
    })

    test('a name another server took shows in the form', async () => {
        failNext = {
            match: '/mcps/',
            status: 409,
            payload: { message: 'An mcp server named api-new already exists.' },
        }
        await fillAndSend()
        expect((await screen.findByRole('alert')).textContent).toBe(
            'An mcp server named api-new already exists.'
        )
    })
})

describe('the prompt box and late reads', () => {
    const PROMPT_BOX_KEY = ['connections', 'prompt-box']
    const promptBoxIsStale = () => client.getQueryState(PROMPT_BOX_KEY)?.isInvalidated

    test('a skill change marks the prompt box lists as old', async () => {
        renderAt('/settings/connections/skills')
        await screen.findByText('api-write-tests')
        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })
        expect(promptBoxIsStale()).toBe(false)

        fireEvent.click(screen.getByRole('switch', { name: 'Turn api-write-tests on or off' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))

        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })
        // every row has a ⋯ menu with Delete (CN1)
        fireEvent.click(
            within(await rowOf('api-review-pr')).getByLabelText('api-review-pr options')
        )
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete skill' }))
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))
    })

    test('a saved skill marks the prompt box lists as old', async () => {
        renderAt('/settings/connections/skills/api-review-pr')
        typeInto(await screen.findByLabelText('Description'), 'Review a pull request in full')
        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })
        fireEvent.click(screen.getByRole('button', { name: 'Save skill' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))
    })

    test('an mcp change marks the prompt box lists as old', async () => {
        renderAt('/settings/connections/mcps/api-linear')
        await screen.findByRole('heading', { name: 'api-linear' })
        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })

        fireEvent.click(screen.getByRole('switch', { name: 'Allow list_issues' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))

        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })
        fireEvent.click(screen.getByRole('switch', { name: 'Turn this MCP on or off' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))

        client.setQueryData(PROMPT_BOX_KEY, { skills: [], plugins: [], mcps: [] })
        fireEvent.click(screen.getByRole('button', { name: 'MCP options' }))
        fireEvent.click(screen.getByText('Delete MCP'))
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(promptBoxIsStale()).toBe(true))
    })

    test('a list read that started before a change does not undo the change', async () => {
        renderAt('/settings/connections/skills')
        const name = 'Turn api-write-tests on or off'
        const checked = () => screen.getByRole('switch', { name }).getAttribute('aria-checked')
        await screen.findByRole('switch', { name })

        // a read starts, and the server answers it late, with the list from before the change
        let answerRead = () => {}
        holdReads = new Promise<void>((resolve) => {
            answerRead = resolve
        })
        void client.refetchQueries({ queryKey: ['connections', 'skills'] })
        // the page reads other lists too (tab counts): count only the skills reads
        await waitFor(() =>
            expect(
                calls.filter((c) => c.method === 'GET' && c.path === '/connections/skills').length
            ).toBe(2)
        )

        fireEvent.click(screen.getByRole('switch', { name }))
        await waitFor(() => expect(writes().length).toBe(1))
        await waitFor(() => expect(checked()).toBe('false'))

        answerRead()
        await new Promise((resolve) => setTimeout(resolve, 60))
        expect(checked()).toBe('false')
    })
})

describe('tab names', () => {
    test('a tab is its name only, with no count (P2-A)', async () => {
        renderAt('/settings/connections/skills')
        const tabs = within(screen.getByRole('radiogroup', { name: 'Connections sections' }))
        expect(await screen.findByText('api-write-tests')).toBeDefined()
        expect(tabs.getAllByRole('radio').map((tab) => tab.textContent)).toEqual([
            'Plugins',
            'Skills',
            'MCPs',
            'Memory',
        ])
        expect(tabs.queryByLabelText(/needs attention/)).toBeNull()
    })
})

describe('with the preview on', () => {
    beforeEach(() => setConnectionsDemo(true))

    test('the live tabs carry no demo pill, and import is not marked', async () => {
        renderAt('/settings/connections/skills')
        const tab = (name: string) =>
            within(screen.getByRole('radiogroup', { name: 'Connections sections' }))
                .getAllByRole('radio')
                .find((radio) => radio.textContent?.startsWith(name)) as HTMLElement
        for (const name of ['Plugins', 'Skills', 'MCPs', 'Memory']) {
            expect(within(tab(name)).queryByText('Demo') === null).toBe(true)
        }
        const importButton = await screen.findByRole('button', { name: 'Import' })
        expect(within(importButton).queryByText('Demo') === null).toBe(true)
    })

    test('skills and mcps read the api, not sample values', async () => {
        renderAt('/settings/connections/skills')
        expect(await screen.findByText('api-write-tests')).toBeDefined()
        expect(shows('write-tests')).toBe(false)
        cleanup()
        renderAt('/settings/connections/mcps')
        expect(await screen.findByText('api-linear')).toBeDefined()
        expect(shows('sentry')).toBe(false)
    })

    test('the mcp form has no oauth and no fake test', () => {
        renderAt('/settings/connections/mcps?add=1')
        expect(screen.queryByRole('radio', { name: 'OAuth' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Test' })).toBeNull()
    })
})

describe('the audit of 2026-11-28', () => {
    test('a server imported with capitals and underscores can be edited and saved', async () => {
        mcps = [{ ...fresh, name: 'My_Server' }]
        renderAt('/settings/connections/mcps/My_Server')
        fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
        fireEvent.click(screen.getByText('Save', { selector: 'button[type="submit"]' }))
        await waitFor(() => expect(writes().length).toBe(1))
        expect(writes()[0]).toMatchObject({ method: 'PUT', path: '/connections/mcps/My_Server' })
        expect(shows('Use letters, numbers, dashes and underscores')).toBe(false)
    })

    test('a name with a space or a dot is refused before anything is sent', async () => {
        renderAt('/settings/connections/mcps?add=1')
        typeInto(await screen.findByLabelText('Name'), 'my server')
        expect(shows('Use letters, numbers, dashes and underscores')).toBe(true)
    })

    test('a url over 500 characters is refused in the form', async () => {
        renderAt('/settings/connections/mcps?add=1')
        typeInto(await screen.findByLabelText('Server URL'), `https://a.dev/${'x'.repeat(500)}`)
        expect(shows('A URL is at most 500 characters')).toBe(true)
    })

    test('a skill list that cannot load offers Try again', async () => {
        failReads = true
        renderAt('/settings/connections/skills')
        expect(await screen.findByText('Could not load skills')).toBeDefined()
        failReads = false
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('api-write-tests')).toBeDefined()
    })

    test('an mcp list that cannot load offers Try again', async () => {
        failReads = true
        renderAt('/settings/connections/mcps')
        expect(await screen.findByText('Could not load MCPs')).toBeDefined()
        failReads = false
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        expect(await screen.findByText('api-linear')).toBeDefined()
    })

    test('a skill description over 300 characters cannot be saved', async () => {
        renderAt('/settings/connections/skills/new')
        typeInto(await screen.findByLabelText('Name'), 'long')
        typeInto(screen.getByLabelText('Description'), 'x'.repeat(301))
        typeInto(screen.getByLabelText('Instructions'), 'steps')
        expect(shows('At most 300 characters')).toBe(true)
        // E2: Save is on, and a press sends nothing while the red line is there
        const save = screen.getByRole('button', { name: 'Save skill' }) as HTMLButtonElement
        expect(save.disabled).toBe(false)
        fireEvent.click(save)
        await Promise.resolve()
        expect(writes()).toEqual([])
        expect(location()).toBe('/settings/connections/skills/new')
    })
})
