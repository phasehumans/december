import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// load react-dom and the app only after the dom exists, or react skips its input events
const { render, cleanup, waitFor, fireEvent, within } = await import('@testing-library/react')
const { MemoryRouter } = await import('react-router-dom')
const { ProfileUsageSettings } =
    await import('../src/features/profile/components/ProfileUsageSettings')
const { setConnectionsDemo } = await import('../src/features/connections/lib/connectionsDemo')

// the usage list on the real api: the rows, the page size control, the pager, and the
// error and empty states. only fetch is replaced.

const originalFetch = globalThis.fetch

let historyCalls: URLSearchParams[] = []
let historyReply: (query: URLSearchParams) => Response

const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(status < 400 ? { success: true, data } : data), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

/** one row of the list: a session with all its calls summed (group=session) */
const event = (id: string, overrides: Record<string, unknown> = {}) => {
    const model = (overrides.model as string) ?? 'gpt-4o'
    const billingSource = (overrides.billingSource as string) ?? 'CREDITS'
    return {
        key: `s:${id}`,
        sessionId: `session-${id}`,
        title: `run ${id}`,
        type: null,
        source: 'session',
        day: '2026-03-11',
        lastAt: '2026-03-11T10:00:00.000Z',
        model,
        modelLabel: null,
        otherModels: 0,
        totalTokens: 1500,
        costInCents: 12.345,
        ownKeyOnly: billingSource === 'OWN_KEY',
        calls: 1,
        dailyCalls: null,
        parts: [
            {
                kind: 'agent',
                model,
                modelLabel: overrides.modelLabel ?? null,
                billingSource,
                inputTokens: 1200,
                outputTokens: 300,
                totalTokens: 1500,
                costInCents: 12.345,
                calls: 1,
                subagents: 0,
            },
        ],
        ...overrides,
    }
}

/** a range of `total` rows: each request gets the page it asks for */
const rangeOf = (total: number, make = (index: number) => event(`e${index + 1}`)) => {
    const all = Array.from({ length: total }, (_, index) => make(index))
    return (query: URLSearchParams) => {
        const limit = Number(query.get('limit'))
        const offset = Number(query.get('offset'))
        return reply({
            groups: all.slice(offset, offset + limit),
            total,
            limit,
            offset,
            totals: { costInCents: 100, totalTokens: total * 1500, sessions: 1 },
            days: [{ date: '2026-03-11', costInCents: 100, totalTokens: 1500, ownKeyTokens: 0 }],
        })
    }
}

const fakeServer = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost')
    if (url.pathname.endsWith('/billing/credits/history')) {
        historyCalls.push(url.searchParams)
        return historyReply(url.searchParams)
    }
    return reply({ id: 'user-1', name: 'Asha', email: 'asha@example.com' })
}) as typeof fetch

const renderUsage = () =>
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <MemoryRouter>
                <ProfileUsageSettings />
            </MemoryRouter>
        </QueryClientProvider>
    )

const lastCall = () => historyCalls[historyCalls.length - 1]!

beforeEach(() => {
    cleanup()
    setConnectionsDemo(false)
    historyCalls = []
    historyReply = rangeOf(3)
    globalThis.fetch = fakeServer
})

afterEach(() => {
    cleanup()
    setConnectionsDemo(null)
    globalThis.fetch = originalFetch
})

describe('usage page: rows', () => {
    test('asks for 10 rows at offset 0 and shows each row with its cost in whole cents', async () => {
        const view = renderUsage()
        await view.findAllByText('run e1')
        expect(lastCall().get('limit')).toBe('10')
        expect(lastCall().get('offset')).toBe('0')
        // one row for each session, not one for each model call
        expect(lastCall().get('group')).toBe('session')
        // $0.12345 shows as $0.12 on the desktop and the phone row
        expect(view.getAllByText('$0.12').length).toBe(6)
        // a row the server sent no model name for shows the model id
        expect(view.getAllByText('gpt-4o').length).toBeGreaterThan(0)
    })

    test('a daily AI search row says how many searches it has', async () => {
        historyReply = rangeOf(1, () =>
            event('s1', {
                sessionId: null,
                title: null,
                source: 'daily',
                type: 'search-filters',
                dailyCalls: 3,
            })
        )
        const view = renderUsage()
        await waitFor(() => expect(view.getAllByText('AI search (3 searches)').length).toBe(2))
    })

    test('a run on the user key says "Your key" in place of a cost', async () => {
        historyReply = rangeOf(1, () => event('k1', { billingSource: 'OWN_KEY' }))
        const view = renderUsage()
        await waitFor(() => expect(view.getAllByText('Your key').length).toBe(2))
    })

    test('a row shows the model name of the server, or the id with no provider', async () => {
        historyReply = rangeOf(2, (i) =>
            i === 0
                ? event('m1', { model: 'claude-sonnet-5-5', modelLabel: 'Claude Sonnet 5.5' })
                : event('m2', { model: 'openrouter/my-own-model', modelLabel: null })
        )
        const view = renderUsage()
        // each row is in the page two times: the phone row and the desktop row
        await waitFor(() => expect(view.getAllByText('Claude Sonnet 5.5').length).toBe(2))
        expect(view.getAllByText('my-own-model').length).toBe(2)
    })

    test('says so when usage does not load', async () => {
        historyReply = () => reply({ success: false, message: 'server down' }, 500)
        const view = renderUsage()
        // E7: the drawing and Try again, the one look of a page that did not load
        await view.findByText('Could not load usage')
        expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy()
        expect(view.queryByText('server down')).toBeNull()
        expect(view.queryByRole('button', { name: 'Next page' })).toBeNull()
    })

    test('a range with nothing in it shows the empty chart and no list or pager', async () => {
        historyReply = () =>
            reply({
                groups: [],
                total: 0,
                limit: 10,
                offset: 0,
                totals: { costInCents: 0, totalTokens: 0, sessions: 0 },
                days: [{ date: '2026-03-11', costInCents: 0, totalTokens: 0, ownKeyTokens: 0 }],
            })
        const view = renderUsage()
        await view.findByText('No usage in this period')
        expect(view.getByRole('button', { name: 'Start a session' })).toBeTruthy()
        expect(view.queryByText('1 of 1')).toBeNull()
        expect(view.queryByRole('button', { name: 'Rows per page' })).toBeNull()
    })
})

describe('usage page: page size and pager', () => {
    test('the "Show" control is the shared menu: no native select, no hand-made list', async () => {
        historyReply = rangeOf(25)
        const view = renderUsage()
        await view.findByText('1 of 3')
        expect(view.container.querySelector('select')).toBeNull()

        fireEvent.click(view.getByRole('button', { name: 'Rows per page' }))
        const options = await view.findAllByRole('option')
        expect(options.map((option) => option.textContent)).toEqual(['10', '20', '30'])
    })

    test('Show 30 asks for pages of 30 from the first page', async () => {
        historyReply = rangeOf(45)
        const view = renderUsage()
        await view.findByText('1 of 5')
        fireEvent.click(view.getByRole('button', { name: 'Next page' }))
        await view.findByText('2 of 5')

        fireEvent.click(view.getByRole('button', { name: 'Rows per page' }))
        fireEvent.click(await view.findByRole('option', { name: '30' }))

        await view.findByText('1 of 2')
        expect(lastCall().get('limit')).toBe('30')
        expect(lastCall().get('offset')).toBe('0')
        await waitFor(() => expect(view.getAllByText(/^run e/).length).toBe(60))
    })

    test('a new range goes back to the first page', async () => {
        historyReply = rangeOf(25)
        const view = renderUsage()
        await view.findByText('1 of 3')
        fireEvent.click(view.getByRole('button', { name: 'Next page' }))
        await view.findByText('2 of 3')

        fireEvent.click(view.getByRole('radio', { name: '7d' }))
        await view.findByText('1 of 3')
        expect(lastCall().get('offset')).toBe('0')
    })

    test('Previous is off on the first page and Next is off on the last', async () => {
        historyReply = rangeOf(15)
        const view = renderUsage()
        await view.findByText('1 of 2')
        const previous = view.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement
        expect(previous.disabled).toBe(true)

        fireEvent.click(view.getByRole('button', { name: 'Next page' }))
        await view.findByText('2 of 2')
        expect(
            (view.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled
        ).toBe(true)
    })

    test('a list of 10 rows or fewer has no pager and no "Show"', async () => {
        const view = renderUsage()
        await view.findAllByText('run e1')
        expect(view.queryByText('1 of 1')).toBeNull()
        expect(view.queryByRole('button', { name: 'Rows per page' })).toBeNull()
    })

    test('phones: "Show" is for wide screens', async () => {
        historyReply = rangeOf(11)
        const view = renderUsage()
        await view.findByText('1 of 2')
        expect(
            view.getByRole('button', { name: 'Rows per page' }).closest('.hidden.md\\:flex')
        ).toBeTruthy()
    })

    test('phones: a list with a second page shows the pager', async () => {
        historyReply = rangeOf(11)
        const view = renderUsage()
        await view.findByText('1 of 2')
        const pager = view.getByText('1 of 2').closest('div.items-center.justify-between')
        expect(pager?.className.split(' ')).toContain('flex')
        expect(pager?.className).not.toContain('hidden md:flex')
    })

    test('the phone row keeps the date on one line and cuts a long model name', async () => {
        historyReply = rangeOf(1, () => event('m1', { model: 'some-very-long-model-name-v2' }))
        const view = renderUsage()
        await view.findAllByText('run m1')
        const model = view.getAllByText('some-very-long-model-name-v2')[0]!
        expect(model.className).toContain('truncate')
        expect(model.parentElement?.className).toContain('min-w-0')
    })
})

describe('usage page: one row for each session (G1-A)', () => {
    const session = event('big', {
        title: 'Fix the login',
        model: 'claude-opus-5-5',
        modelLabel: 'Claude Opus 5.5',
        otherModels: 2,
        costInCents: 46,
        calls: 7,
        parts: [
            {
                kind: 'agent',
                model: 'claude-opus-5-5',
                modelLabel: 'Claude Opus 5.5',
                billingSource: 'CREDITS',
                inputTokens: 240,

                outputTokens: 60,

                totalTokens: 300,
                costInCents: 30,
                calls: 3,
                subagents: 0,
            },
            {
                kind: 'subagent',
                model: 'claude-sonnet-5-5',
                modelLabel: 'Claude Sonnet 5.5',
                billingSource: 'CREDITS',
                inputTokens: 160,

                outputTokens: 40,

                totalTokens: 200,
                costInCents: 8,
                calls: 2,
                subagents: 2,
            },
            {
                kind: 'compaction',
                model: 'claude-opus-5-5',
                modelLabel: 'Claude Opus 5.5',
                billingSource: 'CREDITS',
                inputTokens: 80,

                outputTokens: 20,

                totalTokens: 100,
                costInCents: 6,
                calls: 1,
                subagents: 0,
            },
            {
                kind: 'search',
                model: 'claude-haiku-5-5',
                modelLabel: 'Claude Haiku 5.5',
                billingSource: 'CREDITS',
                inputTokens: 80,

                outputTokens: 20,

                totalTokens: 100,
                costInCents: 2,
                calls: 1,
                subagents: 0,
            },
        ],
    })

    test('the row shows the model with the most cost and how many more', async () => {
        historyReply = rangeOf(1, () => session)
        const view = renderUsage()
        await waitFor(() => expect(view.getAllByText('Claude Opus 5.5 +2').length).toBe(2))
        expect(view.getAllByText('$0.46').length).toBe(2)
        // the title does not go to the session: the row opens its token split
        expect(view.getAllByText('Fix the login')[0]!.closest('a')).toBeNull()
    })

    test('a click opens the usage of the row in a dialog, split by kind', async () => {
        historyReply = rangeOf(1, () => session)
        const view = renderUsage()
        await view.findAllByText('Claude Opus 5.5 +2')
        expect(view.queryByRole('dialog')).toBeNull()
        const row = view
            .getAllByRole('button')
            .find(
                (el) =>
                    el.getAttribute('aria-haspopup') === 'dialog' &&
                    el.textContent?.includes('Fix the login')
            )!
        fireEvent.click(row)
        const dialog = await view.findByRole('dialog')
        const inDialog = within(dialog)
        expect(inDialog.getByText('Subagents (2)')).toBeTruthy()
        expect(inDialog.getByText('Agent')).toBeTruthy()
        expect(inDialog.getByText('Compaction')).toBeTruthy()
        expect(inDialog.getByText('Web search')).toBeTruthy()
        expect(inDialog.getAllByText('$0.08').length).toBeGreaterThan(0)
        expect(inDialog.getByText('240 in · 60 out · 3 calls')).toBeTruthy()
        // the list itself does not open
        expect(row.getAttribute('aria-expanded')).toBeNull()
    })

    test('a row with one kind of call opens the dialog too', async () => {
        const view = renderUsage()
        await view.findAllByText('run e1')
        const row = view
            .getAllByRole('button')
            .find(
                (el) =>
                    el.getAttribute('aria-haspopup') === 'dialog' &&
                    el.textContent?.includes('run e1')
            )!
        fireEvent.click(row)
        const dialog = await view.findByRole('dialog')
        expect(within(dialog).getByText('1,200 in · 300 out · 1 call')).toBeTruthy()
    })

    test('rows with no session say what they are', async () => {
        historyReply = rangeOf(
            3,
            (i) =>
                [
                    event('c', { sessionId: null, title: 'Write tests', source: 'cli' }),
                    event('t', { sessionId: null, title: null, source: 'terminal' }),
                    event('o', { sessionId: null, title: null, source: 'other' }),
                ][i]!
        )
        const view = renderUsage()
        await waitFor(() => expect(view.getAllByText('Write tests').length).toBe(2))
        expect(view.getAllByText('Terminal').length).toBe(2)
        expect(view.getAllByText('Deleted sessions').length).toBe(2)
        // no link for a row that has no cloud session
        expect(view.getAllByText('Write tests')[0]!.closest('a')).toBeNull()
    })

    test('no row links to a session, and a deleted one keeps its name (U3)', async () => {
        historyReply = rangeOf(
            3,
            (i) =>
                [
                    event('e', { title: 'Empty one' }),
                    event('d', { sessionId: null, title: 'Old work', source: 'deleted' }),
                    event('x', { sessionId: null, title: null, source: 'deleted' }),
                ][i]!
        )
        const view = renderUsage()
        await waitFor(() => expect(view.getAllByText('Empty one').length).toBe(2))
        expect(view.getAllByText('Empty one')[0]!.closest('a')).toBeNull()
        expect(view.getAllByText('Old work')[0]!.closest('a')).toBeNull()
        expect(view.getAllByText('Deleted session').length).toBe(2)
    })
})
