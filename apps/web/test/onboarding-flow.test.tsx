import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, afterEach } from 'bun:test'
import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { OnboardingPage } from '../src/features/onboarding/components/OnboardingPage'
import { getOnboardingRedirect } from '../src/features/onboarding/gate'

import type { OnboardingState } from '../src/features/onboarding/api/onboarding'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, cleanup, fireEvent, waitFor } = await import('@testing-library/react')

afterEach(() => {
    cleanup()
})

const newUserState = (overrides: Partial<OnboardingState> = {}): OnboardingState => ({
    completedAt: null,
    step: null,
    steps: { models: false, github: false },
    github: null,
    wallet: { balanceInCents: 0 },
    ownKey: null,
    ...overrides,
})

const renderOnboarding = (
    state: OnboardingState,
    entry = '/onboarding',
    gitlab = { available: false, connected: false, username: null as string | null }
) => {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity },
            mutations: { retry: false },
        },
    })
    queryClient.setQueryData(['onboarding'], state)
    queryClient.setQueryData(['billing-overview'], { creditBalance: 0, usdToInrRate: 90 })
    queryClient.setQueryData(['byok'], {
        providers: [
            { id: 'openai', name: 'OpenAI', keyUrl: '' },
            {
                id: 'anthropic',
                name: 'Anthropic',
                keyUrl: 'https://platform.claude.com/settings/keys',
            },
            { id: 'groq', name: 'Groq', keyUrl: '' },
        ],
        credentials: [
            {
                provider: 'anthropic',
                keyHint: 'a9F2',
                models: ['claude-sonnet', 'claude-haiku'],
                defaultModel: 'claude-sonnet',
                verifiedAt: '2026-11-22T10:00:00.000Z',
                lastUsedAt: null,
            },
        ],
    })
    queryClient.setQueryData(['profile'], { id: 'u1', name: 'Test', email: 't@example.com' })
    queryClient.setQueryData(['integrations', 'gitlab'], gitlab)

    return render(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[entry]}>
                <Routes>
                    <Route path="/onboarding" element={<OnboardingPage />} />
                    <Route path="/" element={<div>HOME</div>} />
                    <Route path="/sessions/:id" element={<div>SESSION</div>} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    )
}

describe('onboarding gate', () => {
    const base = { isAuthenticated: true, pathname: '/', search: '' }

    test('sends a signed-in user who has not finished to /onboarding, keeping the target', () => {
        expect(
            getOnboardingRedirect({
                ...base,
                pathname: '/sessions/abc',
                search: '?tab=preview',
                profile: { onboardingCompletedAt: null },
            })
        ).toBe(`/onboarding?redirect=${encodeURIComponent('/sessions/abc?tab=preview')}`)
    })

    test('treats a profile without the field as not finished', () => {
        expect(getOnboardingRedirect({ ...base, profile: {} })).toBe(
            `/onboarding?redirect=${encodeURIComponent('/')}`
        )
    })

    test('does nothing for a finished user', () => {
        expect(
            getOnboardingRedirect({
                ...base,
                profile: { onboardingCompletedAt: '2026-11-22T10:00:00.000Z' },
            })
        ).toBeNull()
    })

    test('does nothing while signed out, while the profile loads, or on /onboarding', () => {
        expect(
            getOnboardingRedirect({
                ...base,
                isAuthenticated: false,
                profile: { onboardingCompletedAt: null },
            })
        ).toBeNull()
        expect(getOnboardingRedirect({ ...base, profile: undefined })).toBeNull()
        expect(
            getOnboardingRedirect({
                ...base,
                pathname: '/onboarding',
                profile: { onboardingCompletedAt: null },
            })
        ).toBeNull()
    })
})

describe('OnboardingPage', () => {
    test('a new user starts on step 1 with GitHub only, even with the GitLab app on the server', () => {
        const { getByText, getByRole, queryByText } = renderOnboarding(
            newUserState(),
            '/onboarding',
            { available: true, connected: false, username: null }
        )

        expect(getByText('Connect your Git provider')).not.toBeNull()
        // U8: the name of step 2, and one Skip only (the top bar)
        expect(getByText('Connect GitHub')).not.toBeNull()
        expect(queryByText('Continue with GitHub')).toBeNull()
        expect(queryByText('Skip for now')).toBeNull()
        expect(getByText('Skip')).not.toBeNull()
        expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
        expect(queryByText('Continue with GitLab')).toBeNull()
    })

    test('resumes at the saved step', () => {
        const { getByText, queryByText } = renderOnboarding(newUserState({ step: 'start' }))

        expect(getByText('Where do you want to start?')).not.toBeNull()
        expect(getByText('December CLI')).not.toBeNull()
        expect(getByText('curl -fsSL https://trydecember.com/install.sh | bash')).not.toBeNull()
        expect(getByText('Continue with web')).not.toBeNull()
        expect(queryByText('Continue with GitLab')).toBeNull()
    })

    test('step 2 offers GitHub: Connect GitHub until the GitHub App is installed', () => {
        const { getByText, queryByText } = renderOnboarding(newUserState({ step: 'start' }))

        expect(getByText('December on GitHub')).not.toBeNull()
        expect(getByText('Connect GitHub')).not.toBeNull()
        expect(queryByText('@trydecember fix the failing test')).toBeNull()
    })

    test('step 2 shows a GitHub sign-in without the app as not connected', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                step: 'start',
                steps: { models: false, github: true },
                github: { accountLogin: 'octo-org' },
                githubApp: false,
            })
        )

        expect(getByText('Connect GitHub')).not.toBeNull()
    })

    test('step 2 shows an example comment to copy once the GitHub App is installed', () => {
        const { getByText, getByLabelText, queryByText } = renderOnboarding(
            newUserState({
                step: 'start',
                steps: { models: false, github: true },
                github: { accountLogin: 'octo-org' },
                githubApp: true,
            })
        )

        expect(getByText('@trydecember fix the failing test')).not.toBeNull()
        expect(getByLabelText('Copy example comment')).not.toBeNull()
        expect(queryByText('Connect GitHub')).toBeNull()
    })

    test('shows a connected GitHub account as done', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                steps: { models: false, github: true },
                github: { accountLogin: 'octo-org' },
            })
        )

        expect(getByText('octo-org')).not.toBeNull()
        expect(getByText('Continue')).not.toBeNull()
    })

    test('step 3 offers only credits and an own key, and no skip warning', () => {
        const { getByText, queryByText } = renderOnboarding(newUserState({ step: 'models' }))

        expect(getByText('Choose how to pay for models')).not.toBeNull()
        expect(getByText('Add credits to your wallet')).not.toBeNull()
        expect(getByText('Use your own API key')).not.toBeNull()
        expect(queryByText(/Request \$5/)).toBeNull()

        fireEvent.click(getByText('Add credits to your wallet'))
        // #668: the fee shows before the payment, and the button has the total with the fee
        expect(getByText('Includes a 5% fee ($0.50)')).not.toBeNull()
        expect(getByText('Pay $10.50 (about ₹945)')).not.toBeNull()
        fireEvent.click(getByText('$1'))
        expect(getByText('Includes a 5% fee ($0.05)')).not.toBeNull()
        expect(getByText('Pay $1.05 (about ₹94.50)')).not.toBeNull()
        expect(getByText('$5')).not.toBeNull()
        expect(queryByText('$25')).toBeNull()
        expect(queryByText('$50')).toBeNull()
    })

    test('Custom asks for a whole dollar amount from $1 to $50', () => {
        const { getByText, getByLabelText, queryByLabelText } = renderOnboarding(
            newUserState({ step: 'models' })
        )

        fireEvent.click(getByText('Add credits to your wallet'))
        expect(queryByLabelText('Custom amount in USD')).toBeNull()

        fireEvent.click(getByText('Custom'))
        expect(getByLabelText('Custom amount in USD')).not.toBeNull()

        // nothing typed yet: the button waits for an amount
        const payButton = getByText('Add credits').closest('button') as HTMLButtonElement
        expect(payButton.disabled).toBe(true)
        // no amount yet: the fee line has no amount
        expect(getByText('Includes a 5% fee')).not.toBeNull()
    })

    test('the own key form picks Anthropic first and another provider can be chosen', () => {
        const { getByText, getByLabelText, getAllByRole, queryByText } = renderOnboarding(
            newUserState({ step: 'models' })
        )

        fireEvent.click(getByText('Use your own API key'))
        expect(getByText('Anthropic')).not.toBeNull()

        fireEvent.click(getByText('Anthropic'))
        expect(getAllByRole('option')).toHaveLength(3)

        // typing in the search box is checked in a real browser: happy-dom does not
        // deliver input events to this field
        expect(getByLabelText('Search providers')).not.toBeNull()

        fireEvent.click(getByText('Groq'))
        expect(queryByText('OpenAI')).toBeNull()
        expect(getByText('Groq')).not.toBeNull()
        expect(getByText('Save key')).not.toBeNull()
    })

    test('the provider list works with the keyboard and offers a key link', () => {
        const { getByText, getByLabelText, getAllByRole, queryAllByRole } = renderOnboarding(
            newUserState({ step: 'models' })
        )

        fireEvent.click(getByText('Use your own API key'))
        expect(getByText('Get key').closest('a')?.getAttribute('target')).toBe('_blank')

        fireEvent.click(getByText('Anthropic'))
        // popular providers first: Anthropic, OpenAI, then the rest
        expect(getAllByRole('option').map((option) => option.textContent)).toEqual([
            'Anthropic',
            'OpenAI',
            'Groq',
        ])

        const search = getByLabelText('Search providers')
        fireEvent.keyDown(search, { key: 'ArrowDown' })
        fireEvent.keyDown(search, { key: 'ArrowDown' })
        fireEvent.keyDown(search, { key: 'ArrowUp' })
        fireEvent.keyDown(search, { key: 'Enter' })

        expect(getByText('OpenAI')).not.toBeNull()
        expect(queryAllByRole('option')).toHaveLength(0)
    })

    test('a saved key shows its models and can be changed', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                step: 'models',
                steps: { models: true, github: false },
                ownKey: { provider: 'anthropic', keyHint: 'a9F2' },
            })
        )

        expect(getByText(/····a9F2 · 2 models/)).not.toBeNull()
        fireEvent.click(getByText('Change'))
        expect(getByText('Save key')).not.toBeNull()

        fireEvent.click(getByText('Keep current key'))
        expect(getByText('Start building')).not.toBeNull()
    })

    test('a user who already pays sees the done state and Start building', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                step: 'models',
                steps: { models: true, github: false },
                wallet: { balanceInCents: 1240 },
            })
        )

        expect(getByText('$12.40 in your wallet')).not.toBeNull()
        expect(getByText('Start building')).not.toBeNull()
    })

    test('U8: whole dollars in the wallet have no cents, as on the amount buttons', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                step: 'models',
                steps: { models: true, github: false },
                wallet: { balanceInCents: 500 },
            })
        )

        expect(getByText('$5 in your wallet')).not.toBeNull()
    })

    test('U8, U9: step 3 has one Skip, and the API key field takes the cursor', () => {
        const { getByText, getByLabelText, queryByText } = renderOnboarding(
            newUserState({ step: 'models' })
        )

        expect(queryByText('Skip for now')).toBeNull()
        expect(getByText('Skip')).not.toBeNull()
        fireEvent.click(getByText('Use your own API key'))
        expect(document.activeElement).toBe(getByLabelText('API key'))
    })

    test('a finished user is sent on to the page they came for', async () => {
        const { findByText } = renderOnboarding(
            newUserState({ completedAt: '2026-11-22T10:00:00.000Z' }),
            `/onboarding?redirect=${encodeURIComponent('/sessions/abc')}`
        )

        expect(await findByText('SESSION')).not.toBeNull()
    })

    test('an unsafe redirect falls back to home', async () => {
        const { findByText } = renderOnboarding(
            newUserState({ completedAt: '2026-11-22T10:00:00.000Z' }),
            `/onboarding?redirect=${encodeURIComponent('//evil.example.com')}`
        )

        await waitFor(async () => {
            expect(await findByText('HOME')).not.toBeNull()
        })
    })
})
