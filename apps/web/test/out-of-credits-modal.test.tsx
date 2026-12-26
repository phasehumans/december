import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test, describe, afterEach } from 'bun:test'
import React from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')

import creditsOutWebp from '../assets/credits-out.webp'
import { OutOfCreditsModal } from '../src/features/billing/components/OutOfCreditsModal'
import { billingQueryKeys } from '../src/features/billing/hooks/useBillingData'
import { useModelSelection } from '../src/features/home/model-selection'
import { byokQueryKey } from '../src/features/profile/hooks/useByokData'
import { useAddKeyDialog } from '../src/features/profile/lib/addKeyDialog'

/** a client with the answers seeded, so nothing goes to the network */
const makeClient = (data: { freeRequest?: unknown; credentials?: unknown[] } = {}) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    client.setQueryData(billingQueryKeys.freeCredits, data.freeRequest ?? null)
    client.setQueryData(byokQueryKey, { providers: [], credentials: data.credentials ?? [] })
    client.setQueryData(billingQueryKeys.overview, { freeCreditsInCents: 500 })
    return client
}

const Where = () => <span data-testid="where">{useLocation().pathname}</span>

describe('OutOfCreditsModal', () => {
    afterEach(() => {
        cleanup()
    })

    test('renders default banner image, the coin that falls apart', () => {
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => {}} />
                </MemoryRouter>
            </QueryClientProvider>
        )

        const img = screen.getByAltText('Out of credits') as HTMLImageElement
        expect(img).toBeDefined()
        expect(img.src).toContain(creditsOutWebp)
    })

    test('renders default banner with eager loading', () => {
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => {}} />
                </MemoryRouter>
            </QueryClientProvider>
        )

        const img = screen.getByAltText('Out of credits') as HTMLImageElement
        expect(img.getAttribute('loading')).toBe('eager')
        expect(img.getAttribute('fetchpriority')).toBe('high')
        expect(img.getAttribute('decoding')).toBe('sync')
    })

    test('renders custom bannerImage when provided', () => {
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <OutOfCreditsModal
                        isOpen={true}
                        onClose={() => {}}
                        bannerImage="https://example.com/custom-banner.png"
                    />
                </MemoryRouter>
            </QueryClientProvider>
        )

        const img = screen.getByAltText('Out of credits') as HTMLImageElement
        expect(img).toBeDefined()
        expect(img.src).toBe('https://example.com/custom-banner.png')
    })

    test('M1-C: Add credits, Use your own key, and Request $5 free for a user who never asked', () => {
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => {}} />
                </MemoryRouter>
            </QueryClientProvider>
        )
        expect(screen.getByText('Add credits')).toBeDefined()
        expect(screen.getByText('Use your own key')).toBeDefined()
        expect(screen.getByText('Request $5 free')).toBeDefined()
    })

    test('F1-A: Add credits opens its dialog over the page, and the page stays', async () => {
        const Host = () => {
            const [open, setOpen] = React.useState(true)
            return <OutOfCreditsModal isOpen={open} onClose={() => setOpen(false)} />
        }
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={['/sessions/s1']}>
                    <Host />
                    <Where />
                </MemoryRouter>
            </QueryClientProvider>
        )
        fireEvent.click(screen.getByText('Add credits'))
        expect(await screen.findByLabelText('Amount in US dollars')).toBeDefined()
        expect(screen.queryByText('Use your own key')).toBeNull()
        expect(screen.getByTestId('where').textContent).toBe('/sessions/s1')
    })

    test('a request once made hides the $5 link', () => {
        render(
            <QueryClientProvider
                client={makeClient({
                    freeRequest: { status: 'PENDING', createdAt: '', amountInCents: 500 },
                })}
            >
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => {}} />
                </MemoryRouter>
            </QueryClientProvider>
        )
        expect(screen.queryByText('Request $5 free')).toBeNull()
    })

    test('Use your own key moves the box to the saved key used last and closes the card', () => {
        let closed = false
        render(
            <QueryClientProvider
                client={makeClient({
                    credentials: [
                        {
                            provider: 'openai',
                            keyHint: '1111',
                            models: ['gpt-a'],
                            defaultModel: 'gpt-a',
                            verifiedAt: '',
                            lastUsedAt: '2026-12-01T00:00:00Z',
                        },
                        {
                            provider: 'groq',
                            keyHint: '2222',
                            models: ['llama-b'],
                            defaultModel: 'llama-b',
                            verifiedAt: '',
                            lastUsedAt: '2026-12-20T00:00:00Z',
                        },
                    ],
                })}
            >
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => (closed = true)} />
                </MemoryRouter>
            </QueryClientProvider>
        )
        fireEvent.click(screen.getByText('Use your own key'))
        const state = useModelSelection.getState()
        expect(state.source).toBe('OWN_KEY')
        expect(state.provider).toBe('groq')
        expect(state.model).toBe('llama-b')
        expect(closed).toBe(true)
    })

    test('with no saved key, Use your own key opens Add key', () => {
        useAddKeyDialog.getState().close()
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <OutOfCreditsModal isOpen={true} onClose={() => {}} />
                </MemoryRouter>
            </QueryClientProvider>
        )
        fireEvent.click(screen.getByText('Use your own key'))
        expect(useAddKeyDialog.getState().open).toBe(true)
        expect(useAddKeyDialog.getState().switchOnSave).toBe(true)
    })
})
