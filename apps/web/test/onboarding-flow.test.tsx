import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, test, describe, afterEach, beforeEach } from 'bun:test'
import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { takeHomePrefill } from '../src/features/home/prefill'
import { onboardingAPI } from '../src/features/onboarding/api/onboarding'
import { CONNECTED_MS, OnboardingPage } from '../src/features/onboarding/components/OnboardingPage'
import { getOnboardingRedirect } from '../src/features/onboarding/gate'

import type { OnboardingState } from '../src/features/onboarding/api/onboarding'
import type { GithubRepo } from '../src/features/profile/api/profile'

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
    steps: { github: false },
    github: null,
    ...overrides,
})

const renderOnboarding = (
    state: OnboardingState,
    entry = '/onboarding',
    gitlab = { available: false, connected: false, username: null as string | null },
    repos: Partial<GithubRepo>[] = []
) => {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity },
            mutations: { retry: false },
        },
    })
    queryClient.setQueryData(['onboarding'], state)
    queryClient.setQueryData(['github-repos'], { repos, unavailable: [], truncated: false })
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
        // U8: the name of step 2, and one Skip only: under the button (O-A, 29 Dec 2026)
        expect(getByText('Connect GitHub')).not.toBeNull()
        expect(queryByText('Continue with GitHub')).toBeNull()
        expect(queryByText('Skip for now')).toBeNull()
        expect(
            getByText('Connect GitHub').compareDocumentPosition(getByText('Skip')) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
        expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
        expect(queryByText('Continue with GitLab')).toBeNull()
    })

    test('resumes at the saved step', () => {
        const { getByText, queryByText } = renderOnboarding(newUserState({ step: 'start' }))

        expect(getByText('Where do you want to start?')).not.toBeNull()
        expect(getByText('December CLI')).not.toBeNull()
        expect(getByText('npm install -g @trydecember/cli')).not.toBeNull()
        expect(getByText('Continue with web')).not.toBeNull()
        expect(queryByText('Continue with GitLab')).toBeNull()
    })

    test('step 2 is the CLI and the web only, and the last step: Finish in place of Skip', () => {
        const { getByText, getByRole, queryByText } = renderOnboarding(
            newUserState({ step: 'start' })
        )

        expect(queryByText('December on GitHub')).toBeNull()
        expect(queryByText('Connect GitHub')).toBeNull()
        expect(queryByText('Skip')).toBeNull()
        expect(getByText('Finish')).not.toBeNull()
        expect(getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2')
        expect(getByRole('progressbar').getAttribute('aria-valuemax')).toBe('2')
    })

    test('a user who stopped on the removed models step opens the last step', () => {
        const { getByText } = renderOnboarding(newUserState({ step: 'models' }))

        expect(getByText('Where do you want to start?')).not.toBeNull()
    })

    describe('after GitHub', () => {
        const back = newUserState({
            step: 'github',
            steps: { github: true },
            github: { accountLogin: 'octo-org' },
            githubApp: true,
        })

        test('M4.1: the account shows for a moment, then step 2 opens by itself', async () => {
            const view = renderOnboarding(back)

            expect(view.getByText('octo-org')).not.toBeNull()
            expect(view.getByLabelText('Connected')).not.toBeNull()
            expect(view.queryByText('Continue')).toBeNull()
            expect(
                await view.findByText('Where do you want to start?', {}, { timeout: 3000 })
            ).not.toBeNull()
        })

        test('M4.3: Back shows the account with Add, and stays there', async () => {
            const view = renderOnboarding({ ...back, step: 'start' })
            fireEvent.click(view.getByText('Back'))

            expect(view.getByText('octo-org')).not.toBeNull()
            expect(view.getByText('Add').getAttribute('target')).toBe('_blank')
            await new Promise((resolve) => setTimeout(resolve, CONNECTED_MS + 100))
            expect(view.getByText('Continue')).not.toBeNull()
        })

        test('M4.2: a user who comes back without connecting stays on step 1 and reads why', () => {
            const view = renderOnboarding(
                newUserState({ step: 'github' }),
                '/onboarding?github=not_owner'
            )

            expect(view.getByText('Connect GitHub')).not.toBeNull()
            expect(view.getByRole('alert').textContent).toContain('Only an owner')
        })

        test('M4.2: waiting for an owner is a note, not an error', () => {
            const view = renderOnboarding(
                newUserState({ step: 'github' }),
                '/onboarding?github=requested'
            )

            expect(view.queryByRole('alert')).toBeNull()
            expect(view.getByRole('status').textContent).toContain('organization owner')
        })

        test('no reason in the address: step 1 has no message', () => {
            const view = renderOnboarding(newUserState({ step: 'github' }))

            expect(view.getByText('Connect GitHub')).not.toBeNull()
            expect(view.queryByRole('alert')).toBeNull()
        })
    })

    describe('finish', () => {
        const repo = (name: string, updatedAt: string): Partial<GithubRepo> => ({
            id: name.length,
            name,
            fullName: `octo-org/${name}`,
            updatedAt,
        })
        const connected = newUserState({
            step: 'start',
            steps: { github: true },
            github: { accountLogin: 'octo-org' },
            githubApp: true,
        })
        const repos = [
            repo('old', '2026-01-01T00:00:00.000Z'),
            repo('newest', '2026-12-01T00:00:00.000Z'),
        ]
        const originalComplete = onboardingAPI.complete

        beforeEach(() => {
            takeHomePrefill()
            // the mutation reads the function when the page renders
            onboardingAPI.complete = async () => ({
                ...connected,
                completedAt: '2026-12-27T10:00:00.000Z',
            })
        })
        afterEach(() => {
            onboardingAPI.complete = originalComplete
        })

        test('Continue with web opens Home with the repository updated last', async () => {
            const view = renderOnboarding(connected, '/onboarding', undefined, repos)
            fireEvent.click(view.getByText('Continue with web'))

            expect(await view.findByText('HOME')).not.toBeNull()
            await waitFor(() => expect(takeHomePrefill()?.repo?.name).toBe('newest'))
        })

        test('Finish, or another page to open, picks no repository', async () => {
            const cli = renderOnboarding(connected, '/onboarding', undefined, repos)
            fireEvent.click(cli.getByText('Finish'))
            expect(await cli.findByText('HOME')).not.toBeNull()
            expect(takeHomePrefill()).toBeNull()
            cleanup()

            const target = `/onboarding?redirect=${encodeURIComponent('/sessions/abc')}`
            const web = renderOnboarding(connected, target, undefined, repos)
            fireEvent.click(web.getByText('Continue with web'))
            expect(await web.findByText('SESSION')).not.toBeNull()
            expect(takeHomePrefill()).toBeNull()
        })
    })

    test('shows a connected GitHub account as done', () => {
        const { getByText } = renderOnboarding(
            newUserState({
                steps: { github: true },
                github: { accountLogin: 'octo-org' },
            })
        )

        expect(getByText('octo-org')).not.toBeNull()
        expect(getByText('Continue')).not.toBeNull()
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
