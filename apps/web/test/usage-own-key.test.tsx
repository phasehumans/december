import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'
import { MemoryRouter } from 'react-router-dom'

import { billingAPI } from '../src/features/billing/api/billing'
import { profileAPI } from '../src/features/profile/api/profile'
import { ProfileUsageSettings } from '../src/features/profile/components/ProfileUsageSettings'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, waitFor } = await import('@testing-library/react')

/** one session row of the list (group=session) */
const event = (id: string, billingSource: 'CREDITS' | 'OWN_KEY', costInCents: number) => ({
    key: `s:${id}`,
    sessionId: `session-${id}`,
    title: `run ${id}`,
    type: null,
    source: 'session',
    day: '2026-03-11',
    lastAt: new Date().toISOString(),
    model: 'gpt-4o',
    modelLabel: null,
    otherModels: 0,
    totalTokens: 150,
    // the cost on credits: an own-key row has none
    costInCents: billingSource === 'OWN_KEY' ? 0 : costInCents,
    ownKeyOnly: billingSource === 'OWN_KEY',
    calls: 1,
    dailyCalls: null,
    parts: [
        {
            kind: 'agent',
            model: 'gpt-4o',
            billingSource,
            totalTokens: 150,
            costInCents: costInCents,
            calls: 1,
            subagents: 0,
        },
    ],
})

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

const original = {
    getProfile: profileAPI.getProfile,
    getOverview: billingAPI.getOverview,
    getCreditsHistory: billingAPI.getCreditsHistory,
}

afterEach(() => {
    cleanup()
    // the other test files get the real api client back
    profileAPI.getProfile = original.getProfile
    billingAPI.getOverview = original.getOverview
    billingAPI.getCreditsHistory = original.getCreditsHistory
})

describe('usage page and own-key runs', () => {
    test('own-key runs show "Your key" and are left out of the December total', async () => {
        profileAPI.getProfile = (async () => ({ id: 'user-1' })) as any
        billingAPI.getOverview = (async () => ({ creditBalance: 0 })) as any
        // The server leaves the own-key estimate out of the cost and keeps its tokens. The
        // page shows that total: it does not add the costs of the rows
        billingAPI.getCreditsHistory = (async () => ({
            groups: [event('a', 'OWN_KEY', 42), event('b', 'CREDITS', 0)],
            total: 2,
            limit: 10,
            offset: 0,
            periods: [{ periodStart: '', periodEnd: '', costInCents: 0 }],
            totals: { costInCents: 0, totalTokens: 300, sessions: 2 },
            days: [],
        })) as any

        const { container } = renderUsage()
        await waitFor(() => expect(container.textContent).toContain('run a'))

        expect(container.textContent).toContain('Your key')
        expect(container.textContent).not.toContain('$0.42')
        // the sum is the "Spent" number. the page has no second "Total spent" line
        expect(container.textContent).toContain('Spent$0.00')
        expect(container.textContent).not.toContain('Total spent')
    })
})
