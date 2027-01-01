import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { act, cleanup, fireEvent, render, screen, waitFor } = await import('@testing-library/react')

const { PluginsTab } = await import('../src/features/connections/components/PluginsTab')
const { ProfileBillingSettings } =
    await import('../src/features/profile/components/ProfileBillingSettings')
const { ProfilePullRequestSettings } =
    await import('../src/features/profile/components/ProfilePullRequestSettings')
const { prefetchSettings } = await import('../src/features/profile/lib/prefetchSettings')

// the loading rules of the settings pages (S1 to S3 of JqoYMgDZdGnCt7yAB9N1T2)

const realFetch = globalThis.fetch
let paths: string[] = []
/** the answer for a path, or a function of its query; no answer keeps the page loading */
let answers: Record<string, unknown> = {}

const rememberCounts = (counts: Record<string, number>) =>
    window.localStorage.setItem('december_row_counts', JSON.stringify(counts))

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const show = (ui: React.ReactNode, client = newClient()) =>
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter>{ui}</MemoryRouter>
        </QueryClientProvider>
    )

beforeEach(() => {
    paths = []
    answers = {}
    globalThis.fetch = ((input: RequestInfo | URL) => {
        const url = new URL(String(input instanceof Request ? input.url : input), 'http://x')
        const path = url.pathname
        paths.push(path)
        const match = Object.keys(answers).find((end) => path.endsWith(end))
        if (!match) return new Promise(() => undefined)
        const answer = answers[match]
        const data = typeof answer === 'function' ? answer(url.searchParams) : answer
        return Promise.resolve(Response.json({ success: true, data }))
    }) as typeof fetch
})

afterEach(() => {
    cleanup()
    window.localStorage.removeItem('december_row_counts')
    globalThis.fetch = realFetch
})

describe('settings pages while they load', () => {
    test('Pull requests shows every row name at once, and no control before its value', () => {
        show(<ProfilePullRequestSettings />)
        for (const name of ['Work from GitHub comments', 'Open as', 'Review pull requests']) {
            expect(screen.getByText(name)).toBeDefined()
        }
        expect(screen.queryByRole('switch')).toBeNull()
        expect(screen.queryByRole('radio')).toBeNull()
        expect(screen.queryByRole('textbox')).toBeNull()
    })

    test('Billing keeps the place of the spent line only when it was there last time', () => {
        const spentLine = () => document.querySelector('[data-words*="spent in the last"]')
        show(<ProfileBillingSettings />)
        expect(screen.getByText('Warn me below')).toBeDefined()
        expect(spentLine()).toBeNull()
        cleanup()
        rememberCounts({ 'recent-spend': 1 })
        show(<ProfileBillingSettings />)
        expect(spentLine()).not.toBeNull()
    })

    test('a larger page of Billing history is not remembered: the page opens with 10', async () => {
        const remembered = () =>
            JSON.parse(window.localStorage.getItem('december_row_counts') ?? '{}')[
                'billing-history'
            ]
        answers = {
            '/billing/overview': { creditBalance: 1 },
            '/billing/transactions': (query: URLSearchParams) => ({
                total: 40,
                items: Array.from({ length: Math.min(40, Number(query.get('limit'))) }, (_, i) => ({
                    id: `tx-${i}`,
                    kind: 'code',
                    code: `ROW${i}`,
                    hasReceipt: false,
                    amountInCents: 100,
                    status: 'SUCCESS',
                    createdAt: '2027-01-01T00:00:00.000Z',
                })),
            }),
        }
        show(<ProfileBillingSettings />)
        await waitFor(() => expect(remembered()).toBe(10))
        fireEvent.click(screen.getByRole('button', { name: 'Rows per page' }))
        fireEvent.click(screen.getByRole('option', { name: '30' }))
        await waitFor(() => expect(screen.getAllByText(/ROW29/).length).toBeGreaterThan(0))
        expect(remembered()).toBe(10)
    })

    test('Plugins shows Installed while it loads only when there were plugins last time', () => {
        show(<PluginsTab />)
        expect(screen.queryByRole('region', { name: 'Installed' })).toBeNull()
        expect(screen.getByRole('region', { name: 'Marketplace' })).toBeDefined()
        cleanup()
        rememberCounts({ plugins: 2 })
        show(<PluginsTab />)
        const installed = screen.getByRole('region', { name: 'Installed' })
        expect(installed.querySelectorAll('[data-words="Plugin name"]').length).toBe(2)
    })

    test('the early read covers what the pages ask for, so they do not read it again', async () => {
        answers = { '/pull-request-settings': {} }
        const client = newClient()
        act(() => prefetchSettings(client))
        await waitFor(() => expect(paths.length).toBeGreaterThan(12))
        // names only: no path that reads the value of a secret
        expect(paths.some((path) => /secrets\/.+/.test(path))).toBe(false)
        const before = [...paths]
        show(
            <>
                <ProfileBillingSettings profile={{ name: 'a', email: 'a@example.com' }} />
                <PluginsTab />
            </>,
            client
        )
        expect(paths.slice(before.length)).toEqual([])
    })
})
